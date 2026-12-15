"use strict";

/**
 * Amazon 商品ページ「販売元・出荷元バッジ」content script。
 *
 * `#merchantInfoFeature_feature_div` / `#fulfillerInfoFeature_feature_div` の 2 つの隠し div から
 * 販売元・出荷元の値を抽出し、商品名と著者の下の共有の 1 行（`AmazonProductBar`）に **クリック不可の
 * 情報タグ**（`<span>` ベース）を挿入する。「ランキングへ移動」リンクと同じ行に入り、並びは CSS の order で固定。
 *
 * 設計判断（AmazonRankingJump と同型）:
 *   - master トグル `amazonMerchantInfoEnabled` で制御（オプトイン・デフォルト OFF）
 *   - top frame 限定（広告 iframe で副作用を出さない）
 *   - `#merchantInfoFeature_feature_div` の存在で商品ページを自己ゲート
 *   - 純粋関数 `AmazonMerchantInfo.parseIsInternal` / `isAmazonOwnedName` / `isAmazonDirectName` / `classify` は
 *     actions.js で test/actions.test.js から境界値テスト可能化
 *   - 表示は「見出し（Amazon 直販 など）+ 販売元・出荷元」の 1 行。種別は 4 つ:
 *     Amazon 直販=緑 / マーケット出品・Amazon 出荷=薄い琥珀 / マーケット出品・出品者出荷=琥珀 / 判定不能=灰。
 *     判定は色と絵文字だけに頼らず、見出しの文字とアイコンの形で伝える
 *   - 直販判定は (1) merchant-stats script の JSON `isInternal` を最優先、(2) 取れなければ販売元名で決める
 *   - クリック不可の平らなタグ（ボタンと形を分ける）。role / aria-label は付けず、見える文字を読み上げさせる
 *   - 外部送信ゼロ・純粋 DOM 操作
 *   - MutationObserver の disconnect → render → takeRecords → observe ガード + rAF coalesce
 *     で自己 DOM 書き戻しの無限ループを防ぐ
 *   - 拡張機能リロード後の orphan content script は context invalidation guard で自停止
 */

(() => {
  if (window.__cpaAmazonMerchantInfoRunning) return;
  window.__cpaAmazonMerchantInfoRunning = true;
  if (window !== window.top) return;

  /** 注入したバッジ要素（差分更新で再利用） */
  let panelEl = null;

  const ROOT = AmazonMerchantInfo.ROOT_CLASS;

  // /rere B1-007/B2-I002/D-002 修正: rAF coalesce + observer guard + context invalidation guard を
  // ScanRunner (src/lib/scan-runner.js) に集約。本ファイルは render / cleanup のみ残す。
  const runner = ScanRunner.create({
    render: scanAndRender,
    cleanup: removePanel,
  });

  // ---------- 状態購読 ----------
  CleanerCore.subscribeBoolean({
    masterKey: StorageKeys.AMAZON_MERCHANT_INFO_ENABLED,
    applyAction: Actions.APPLY_AMAZON_MERCHANT_INFO_CS,
    onUpdate: apply,
  });

  function apply(enabled) {
    if (enabled) runner.start();
    else runner.stop();
  }

  // ---------- 検出 ----------

  /**
   * 隠し div から「先頭の値テキスト」を取り出す。
   *   - Amazon は同じ値を 2 つの span に書く設計（compact 表示用と popover 用）が多い
   *   - 最初の `span.offer-display-feature-text-message` の textContent を採用
   *   - 取れない場合は textContent 全体から後段で抽出（fallback 経路は使わず null）
   */
  function readValue(divId) {
    const div = document.getElementById(divId);
    if (!div) return null;
    const span = div.querySelector(AmazonMerchantInfo.VALUE_SELECTOR);
    if (!span) return null;
    const v = (span.textContent || "").trim();
    return v.length > 0 ? v : null;
  }

  /**
   * `IS_INTERNAL_CONTAINER_SELECTORS` の各コンテナを順に走査し、
   * `parseIsInternal` で boolean が取れた最初の値を返す。
   *
   * Amazon の旧 layout は `#merchantInfoFeature_feature_div` 内に script が直接埋まっていたが、
   * 新 layout (B0FXKSZRDM 等の Private Brand / 新カード UI) では availability 系コンテナ配下に
   * 移動している (実機確認 2026-06-07)。同一ページ内に複数の merchant-stats script が
   * 別 widget 用に重複していても、ASIN が同じなので isInternal 値も同一 (実機検証で
   * 5 個全部同 ASIN 確認済) → 先頭一致で main product の値を取り違える心配はない。
   *
   * @returns {boolean|null}
   */
  function readIsInternal() {
    for (const sel of AmazonMerchantInfo.IS_INTERNAL_CONTAINER_SELECTORS) {
      const container = document.querySelector(sel);
      if (!container) continue;
      const scripts = container.querySelectorAll("script");
      for (const s of scripts) {
        const v = AmazonMerchantInfo.parseIsInternal(s.textContent || "");
        if (typeof v === "boolean") return v;
      }
    }
    return null;
  }

  function scanAndRender() {
    const seller = readValue(AmazonMerchantInfo.MERCHANT_DIV_ID);
    if (!seller) {
      if (panelEl) removePanel();
      return;
    }
    // 出荷元は fulfillerInfoFeature にあるが、Amazon 直販では省略されることが多い。
    // 取れないときに販売元と同じだと推定して事実のように見せず、出荷元は表示しない（null）。
    const shipper = readValue(AmazonMerchantInfo.FULFILLER_DIV_ID);

    // 種別の判定は純粋関数に集約（isInternal フラグ最優先 → 取れなければ販売元名。判定の根拠は actions.js 側）。
    const variant = AmazonMerchantInfo.classify({ internal: readIsInternal(), seller, shipper });
    upsertPanel(seller, shipper, variant);
  }

  // ---------- レンダリング ----------

  /** 種別ごとの見出し（目に見える文字）。色や絵文字だけに頼らず、判定を文字で伝える。 */
  function verdictText(variant) {
    if (variant === "amazon") return ScanRunner.safeMsg("amazonMerchantInfoAriaAmazon", "Sold by Amazon");
    if (variant === "fba") return ScanRunner.safeMsg("amazonMerchantInfoFba", "Marketplace seller, shipped by Amazon");
    if (variant === "marketplace") return ScanRunner.safeMsg("amazonMerchantInfoAriaMarketplace", "Marketplace seller");
    return ScanRunner.safeMsg("amazonMerchantInfoAriaUnknown", "Can't confirm Amazon sells this");
  }

  /** 販売元・出荷元の説明。同じ名前なら 1 つにまとめ、出荷元が取れないときは販売元だけを書く。 */
  function detailText(seller, shipper) {
    const soldBy = ScanRunner.safeMsg("amazonMerchantInfoSoldBy", "Sold by");
    if (!shipper) return `${soldBy} ${seller}`;
    if (shipper.trim().toLowerCase() === seller.trim().toLowerCase()) {
      return `${ScanRunner.safeMsg("amazonMerchantInfoSoldShipsBy", "Sold and shipped by")} ${seller}`;
    }
    return `${soldBy} ${seller} / ${ScanRunner.safeMsg("amazonMerchantInfoShipsFrom", "Ships from")} ${shipper}`;
  }

  function upsertPanel(seller, shipper, variant) {
    if (!panelEl) panelEl = buildPanel();
    if (!panelEl.isConnected) placePanel(panelEl);

    // variant 切替（CSS の data-variant attribute selector で色変更）
    // amazon=緑(確実な直販) / fba=薄い琥珀(Amazon 出荷のマーケット) / marketplace=琥珀(出品者出荷) / unknown=灰(判定不能)
    if (panelEl.getAttribute("data-variant") !== variant) {
      panelEl.setAttribute("data-variant", variant);
    }

    const verdict = verdictText(variant);
    const verdictEl = panelEl.querySelector(`.${ROOT}__verdict`);
    if (verdictEl && verdictEl.textContent !== verdict) verdictEl.textContent = verdict;

    const detail = detailText(seller, shipper);
    const detailEl = panelEl.querySelector(`.${ROOT}__detail`);
    if (detailEl && detailEl.textContent !== detail) detailEl.textContent = detail;

    // 省略表示になる長い販売元名のため、全文を title に持たせる。読み上げは見える文字をそのまま使う。
    const full = `${verdict}: ${detail}`;
    if (panelEl.getAttribute("title") !== full) panelEl.setAttribute("title", full);
  }

  function buildPanel() {
    // クリックできない情報タグ。ボタンと形を分ける（平らな淡色面・角丸 4px・枠線なし）。
    const root = document.createElement("span");
    root.className = ROOT;
    root.setAttribute("data-variant", "unknown"); // 初期は仮設定（upsertPanel で上書き）

    const icon = document.createElement("span");
    icon.className = `${ROOT}__icon`;
    icon.setAttribute("aria-hidden", "true");

    const verdict = document.createElement("span");
    verdict.className = `${ROOT}__verdict`;

    const detail = document.createElement("span");
    detail.className = `${ROOT}__detail`;

    root.append(icon, verdict, detail);
    return root;
  }

  /** バッジを、ランキングボタンと共有する 1 行（商品名と著者の下）へ入れる。並び順は CSS の order で固定。 */
  function placePanel(panel) {
    AmazonProductBar.ensure(document).append(panel);
  }

  function removePanel() {
    if (panelEl) {
      try { panelEl.remove(); } catch {}
      panelEl = null;
    }
    document.querySelectorAll(`.${ROOT}`).forEach((el) => el.remove());
    AmazonProductBar.prune(document);
  }
})();
