"use strict";

/**
 * 画像ダウンロード機能（Instagram / TikTok / X 共通）。
 *
 * 各サイトのコンテンツ画像（動画サムネ / 投稿写真 / コミュニティ投稿等）にホバー時のダウンロード
 * ボタンを overlay 表示する。クリック時は `<a download>` + Blob URL 方式で保存する（`downloads`
 * permission は追加しない）。
 *
 * 機能の有効化条件は **各サイトクリーナーの features.imageDownload が true** であること。
 * サイトクリーナー master OFF 時は機能ごと無効になる。
 *
 * 動作の不変条件:
 *   - top frame 限定（`window === window.top`）。iframe 内 image は対象外
 *   - サイズ閾値 ImageDownloader.MIN_SIZE_PX 未満の画像（avatar / アイコン）は除外
 *   - 非表示画像は除外。X が透明な img の代わりに表示する同一写真の背景画像は対象
 *   - `__cpaImageDownloaderRunning` で同一フレーム二重実行防止
 *   - fetch 先は ImageDownloader.ALLOWED_HOSTS の CDN のみ（任意オリジンへの代理 fetch 防止）
 *   - fetch は `credentials: "omit"` + `redirect: "manual"` + `referrerPolicy: "no-referrer"` で
 *     クロスオリジン認証情報送信を回避する
 */
(function () {
  if (window.__cpaImageDownloaderRunning === true) return;
  window.__cpaImageDownloaderRunning = true;
  if (window !== window.top) return;

  const host = ImageDownloader.detectHost(location);
  if (!host) return;

  /** @readonly host → master / features の storage key 解決テーブル */
  const HOST_CONFIG = {
    instagram: {
      master: StorageKeys.INSTAGRAM_CLEANER_ENABLED,
      features: StorageKeys.INSTAGRAM_CLEANER_FEATURES,
      applyMsg: Actions.APPLY_INSTAGRAM_CLEANER_CS,
    },
    tiktok: {
      master: StorageKeys.TIKTOK_CLEANER_ENABLED,
      features: StorageKeys.TIKTOK_CLEANER_FEATURES,
      applyMsg: Actions.APPLY_TIKTOK_CLEANER_CS,
    },
    x: {
      master: StorageKeys.X_CLEANER_ENABLED,
      features: StorageKeys.X_CLEANER_FEATURES,
      applyMsg: Actions.APPLY_X_CLEANER_CS,
    },
  };
  const cfg = HOST_CONFIG[host];
  if (!cfg) return;

  /** scheduleScan の debounce 時間。SPA で大量 DOM 変更が走るので 200ms に集約。 */
  const SCAN_DEBOUNCE_MS = 200;
  const OBSERVER_OPTIONS = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["src", "srcset", ...(host === ImageDownloader.HOSTS.X ? ["href", "inert", "data-testid", "role", "style", "class"] : [])],
  };
  /** triggerBlobDownload で `<a>` を DOM から外す前の delay。Chrome がダウンロードを内部キューに
   *  載せるまでの猶予を確保し、`URL.revokeObjectURL` が早すぎて Blob が破棄される race を防ぐ。
   *  低スペック環境や高負荷時の DL 失敗対策。 */
  const BLOB_CLEANUP_DELAY_MS = 200;
  /** 個別 fetch のタイムアウト。CDN 遅延 / ネットワーク不通時にボタンが永久 BUSY になるのを防ぐ。
   *  `AbortSignal.timeout` で打ち切る。画像取得は軽い確認用リクエストより重いので 10 秒を採用。AbortSignal.any は Chrome 116+ サポート、minimum_chrome_version 140 で問題なし。 */
  const FETCH_TIMEOUT_MS = 10_000;

  /** 同一画像への click 多重押下防止用の WeakSet（busy class とは独立） */
  const inFlightDownloads = new WeakSet();

  let active = false;
  let mutationObserver = null;
  let scanScheduled = false;
  /** fetch 群と画像 load 購読を一括解除する AbortController（OFF 時に abort） */
  let abortController = null;
  /** 拡張機能リロード後の orphan content script 検出フラグ。一度 true になったら以後の処理は全て早期 return。 */
  let contextInvalidated = false;

  /**
   * 拡張機能がリロードされた直後、古い content script は DOM 上に残り続けるが
   * `chrome.runtime.id` が undefined になる。この状態で `chrome.i18n.getMessage`
   * 等を呼ぶと "Extension context invalidated" で throw する。
   *
   * MutationObserver から `buildButton` → `chrome.i18n.getMessage` が呼ばれる経路で
   * 過去にこのエラーを実機 (TikTok) で確認したため、scheduleScan / scanAllImages の
   * 入口でガードする。判定 true 時は 1 度だけ cleanup を行い、以後の MO callback を
   * no-op 化する。`removeAllOverlays` は chrome API 非依存なので invalidation 後も
   * 安全に呼べる。
   */
  function checkContextInvalidated() {
    if (contextInvalidated) return true;
    try {
      if (!chrome.runtime || !chrome.runtime.id) {
        contextInvalidated = true;
      }
    } catch {
      contextInvalidated = true;
    }
    if (contextInvalidated) {
      if (mutationObserver) {
        try { mutationObserver.disconnect(); } catch {}
        mutationObserver = null;
      }
      if (abortController) {
        try { abortController.abort(); } catch {}
        abortController = null;
      }
      active = false;
      try { removeAllOverlays(); } catch {}
    }
    return contextInvalidated;
  }

  // === Site adapters: コンテンツ画像判定 + 最大解像度 URL 候補列挙 ===

  /**
   * 各 adapter の責務:
   *   - isContentImage(img): コンテンツ画像（動画サムネ / 投稿写真 / コミュニティ投稿）なら true
   *   - resolveMaxResUrl(img): 最大解像度 URL → フォールバック URL の配列を返す（先頭から fetch
   *     して 200 OK を返したもので決定）
   *
   * 共通の前提: src 取得 / data: URI 排除 / サイズ閾値判定は decorateImage 側で済んでいる。
   * adapter は「サイト固有の DOM 構造判定」と「最大解像度 URL 解決」のみ担当する。
   */
  function findXPhotoHost(img) {
    const safeHost = node => {
      const control = node.closest('a, button, [role="button"], [role="link"]');
      const candidate = control ? control.parentElement : node;
      return candidate && !["BODY", "HTML", "MAIN", "ARTICLE"].includes(candidate.tagName)
        && !candidate.closest('a, button, [role="button"], [role="link"], [inert]') ? candidate : null;
    };
    for (let node = img.parentElement, depth = 0; node && depth < 5; node = node.parentElement, depth++) {
      if (["BODY", "HTML", "MAIN", "ARTICLE"].includes(node.tagName)) break;
      if (node.closest("[inert]")) continue;
      if (node.matches('[data-testid="tweetPhoto"], a[href*="/status/"][href*="/photo/"]')
        || node.querySelector(':scope > a[href*="/status/"][href*="/photo/"]')) return safeHost(node);
    }
    if (!img.closest('[data-testid="swipe-to-dismiss"], [role="dialog"]') || img.closest("[inert]")) return null;
    let parent = img.parentElement;
    while (parent && ["A", "SPAN", "PICTURE"].includes(parent.tagName)) parent = parent.parentElement;
    return parent ? safeHost(parent) : null;
  }

  const adapters = {
    instagram: {
      isContentImage(img) {
        // header / プロフィール画像 / アバター除外
        if (img.closest('header, [role="banner"]')) return false;
        // ストーリーアバターは Instagram の DOM で同じ親要素内に <canvas>（リング）+ <img>（プロフィール
        // 画像）として並ぶ。前兄弟が canvas の場合をストーリーアバター扱いで除外する。
        if (img.previousElementSibling?.tagName === "CANVAS") return false;
        // role=button 配下のストーリーボタン（aria-label 内のロケール非依存判定）
        if (img.closest('[role="button"][aria-label*="story" i], [data-testid*="story" i]')) return false;
        // ナビ・ボタン系除外
        if (img.closest("nav, button")) return false;

        // 投稿配下のみ通す:
        //   - <article> 配下: フィード / 単独投稿ページ (/p/{shortcode}/)
        //   - a[href*="/p/"] / a[href*="/reel/"] 配下: プロフィール grid のサムネリンク
        //   - [role="dialog"] 配下: プロフィール grid からサムネクリックで開く投稿モーダル
        //     (Instagram は SPA で URL を /p/{shortcode}/ に書き換えるが DOM 上は dialog で
        //      <article> や <a> でラップされていないため、明示的に dialog 配下を通す必要あり)
        const inArticle = img.closest("article");
        const inPostLink = img.closest('a[href*="/p/"], a[href*="/reel/"]');
        const inDialog = img.closest('[role="dialog"]');
        return Boolean(inArticle || inPostLink || inDialog);
      },
      resolveMaxResUrl(img) {
        return collectSrcsetCandidates(img);
      },
    },

    tiktok: {
      isContentImage(img) {
        // avatar / プロフィール画像除外
        if (img.closest('[data-e2e*="avatar" i], [class*="DivAvatar"], [class*="Avatar"]')) return false;
        // ボタン / アイコン除外
        if (img.closest("button, [class*='IconWrapper']")) return false;

        // 対象: (1) modal viewer (Browser Mode で開いた photo / video)、
        //       (2) ユーザーページ / For You フィードの post item、
        //       (3) photo / video の直接 URL アクセス時の link wrap、
        //       (4) photo / video の直接 URL アクセス時のメインコンテナ
        //           (`<section data-e2e="feed-video">` 内、swiper カルーセルの ImgPhotoSlide)。
        // ⚠️ 重要: `<a href="/photo/">` / `<a href="/video/">` は CSS Grid + aspect-ratio
        // レイアウトを担う wrapper のため、ここに `__cpa-img-dl-host` を当てると width:0 で潰れる
        // （実機検証で確定）。これを回避するため findHostEl の TikTok 経路で <a> と
        // <picture>/<span> wrapper を skip し、外側の block container を host にする。
        // <a> には一切触らないので Grid sizing は無傷。
        const inModal = img.closest(
          '[class*="DivBrowserModeContainer"], [class*="DivVideoContainer"], [class*="DivPhotoVideoContainer"]'
        );
        const inFeedItem = img.closest('[data-e2e*="feed-item" i], [data-e2e*="user-post-item" i]');
        const inPostLink = img.closest('a[href*="/photo/"], a[href*="/video/"]');
        const inFeedVideo = img.closest('[data-e2e="feed-video"]');
        return Boolean(inModal || inFeedItem || inPostLink || inFeedVideo);
      },
      resolveMaxResUrl(img) {
        return collectSrcsetCandidates(img);
      },
    },
  };

  adapters.x = {
    isContentImage(img) {
      if (!ImageDownloader.xOriginalUrl(img.currentSrc || img.src)) return false;
      return Boolean(findXPhotoHost(img));
    },
    resolveMaxResUrl(img) {
      const url = ImageDownloader.xOriginalUrl(img.currentSrc || img.src);
      if (!url) return [];
      const candidates = [url];
      for (const format of ["jpg", "png"]) {
        const variant = new URL(url); variant.searchParams.set("format", format);
        if (!candidates.includes(variant.href)) candidates.push(variant.href);
      }
      return candidates;
    },
  };
  const adapter = adapters[host];

  // === 共通ヘルパ ===

  /** 表示サイズ or 自然サイズが閾値を超えるか（width / height のいずれかで判定） */
  function passesSizeThreshold(img) {
    const w = Math.max(img.naturalWidth || 0, img.width || 0, img.clientWidth || 0);
    const h = Math.max(img.naturalHeight || 0, img.height || 0, img.clientHeight || 0);
    return w >= ImageDownloader.MIN_SIZE_PX || h >= ImageDownloader.MIN_SIZE_PX;
  }

  /**
   * `<img srcset>` を解析して最大幅の URL を先頭にした候補配列を返す。
   * srcset 解析失敗時は currentSrc / src を単独で返す。
   */
  function collectSrcsetCandidates(img) {
    const fallback = img.currentSrc || img.src || "";
    const srcset = img.srcset || "";
    if (!srcset) return fallback ? [fallback] : [];

    const parsed = [];
    for (const part of srcset.split(",")) {
      const m = part.trim().match(/^(\S+)\s+(\d+(?:\.\d+)?)(w|x)$/);
      if (!m) continue;
      parsed.push({ url: m[1], rank: parseFloat(m[2]) });
    }
    if (!parsed.length) return fallback ? [fallback] : [];
    parsed.sort((a, b) => b.rank - a.rank);

    const urls = parsed.map((p) => p.url);
    if (fallback && !urls.includes(fallback)) urls.push(fallback);
    return urls;
  }

  /**
   * 要素が画面上で実質可視か。computed style の display/visibility/opacity と offsetParent の
   * 両方で判定（display:none の祖先を持つ場合は offsetParent === null になる）。
   */
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    // /rere C1-002 修正: 旧実装は L212/L213 で同 elem に getComputedStyle を 2 回呼んでおり、
    // SPA で画像が頻繁に差し替わる Instagram フィードでは無視できない CPU を消費していた。
    // 1 回呼んだ結果を使い回す。
    const cs = getComputedStyle(el);
    if (el.offsetParent === null && cs.position !== "fixed") return false;
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    if (parseFloat(cs.opacity) === 0) return false;
    return true;
  }

  /** X は表示用の背景画像に透明な img を重ねる。背景も同一写真で可視の場合だけ対象にする。 */
  function hasVisibleXPhotoBackground(img) {
    if (host !== ImageDownloader.HOSTS.X || parseFloat(getComputedStyle(img).opacity) !== 0) return false;
    const photo = img.closest('[data-testid="tweetPhoto"]');
    const source = ImageDownloader.xOriginalUrl(img.currentSrc || img.src);
    if (!photo || !source) return false;
    // 非表示の投稿やカルーセルの画像を、背景画像の存在だけで復活させない。
    for (let node = img; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden"
        || (node !== img && parseFloat(style.opacity) === 0)) return false;
    }
    return [...photo.children].some(node => {
      if (node === img || !isVisible(node)) return false;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const background = getComputedStyle(node).backgroundImage.match(/^url\(["']?(.*?)["']?\)$/);
      return background && ImageDownloader.xOriginalUrl(background[1]) === source;
    });
  }

  /**
   * `<img>` の overlay host となる祖先を返す。
   *
   * 深さ上限 4 は YouTube の典型構造 `<a#thumbnail> > <yt-image> > <div> > <img>` をカバーする
   * ために設定している。Instagram / TikTok でも投稿画像は概ね 2-3 階層内に `<a>` / `<figure>`
   * / コンテナ DOM があり、この上限で十分。深く辿りすぎると親の親まで巻き込んで他 UI への副作用
   * 範囲が広がるため意図的に浅く制限している。
   *
   * fallback パス（`<a>` / `<figure>` が見つからない場合）では、`hasOverlayingSibling()` で
   * 「兄弟に画像と完全重複する absolute/fixed overlay が居るか」を検査し、いれば host を 1 階層
   * 上げる。これは Instagram のモーダル投稿ビューが
   *   `_aagu > _aagv (img を含む) + DIV (透明クリック overlay, sibling)`
   * という構造を取っており、`_aagv` を host にすると (1) overlay の `:hover` が host に届かず
   * button が opacity:0 のまま、(2) overlay が source order で後の sibling のため z-index 競合で
   * button が裏に隠れる、の二重問題が発生するため。1 階層上げて `_aagu` を host にすれば
   * overlay と button が同じ stacking context の兄弟になり、button の z-index と overlay 内の
   * 子孫 hover の両方が解決する。
   */
  function findHostEl(img) {
    const el = findHostElBase(img);
    // Instagram は <a> の中に <button> を入れない（入れ子の操作要素は支援技術・キー操作で不正）。
    // <a> 配下に決まった host は <a> の親へ上げ、ボタンは <a> の兄弟として挿入する。
    return host === ImageDownloader.HOSTS.INSTAGRAM ? liftOutOfAnchor(el) : el;
  }

  /** host が <a> の中（または <a> 自身）なら、その <a> の親を返す。安全な親が無ければ null。 */
  function liftOutOfAnchor(el) {
    if (!el) return null;
    const anchor = el.closest("a");
    if (!anchor) return el;
    const parent = anchor.parentElement;
    if (!parent || parent.tagName === "BODY" || parent.tagName === "HTML") return null;
    return parent;
  }

  function findHostElBase(img) {
    if (host === ImageDownloader.HOSTS.X) {
      return findXPhotoHost(img);
    }
    // TikTok 専用: <a href="/photo/"> / <a href="/video/"> はフィードカード全体を wrap して
    // CSS Grid + aspect-ratio sizing を担うため、host class (`position: relative !important`)
    // を当てると width:0 で潰れる（実機検証で確定）。
    //
    // TikTok の image lazy loader は <picture> > <img> 構造で、その親に
    // `<span style="position:absolute; inset:0">` がある場合がある。span は inline 要素のため
    // absolute にしても containing block としての挙動が不安定で button 配置がカード外に飛び出る
    // 実機問題があった。さらに 1 階層上の <div> (TikTok だと StyledCover ee46mhe0) を host に
    // すれば確実な block-level container として button の絶対配置基準になる。
    // modal viewer / feed grid いずれでも同じ <picture>/<span>/<div> 構造で動作する想定。
    if (host === ImageDownloader.HOSTS.TIKTOK) {
      let el = img.parentElement;
      // レイアウトを担う <a> と、overlay host に不向きな <picture>/<span> を連続して skip する。
      // DOM が簡略化されて安全な祖先が body/html しかない場合は、広範囲へ position を付けず
      // この画像へのボタン挿入自体を見送る。
      while (el && (el.tagName === "A" || el.tagName === "PICTURE" || el.tagName === "SPAN")) {
        el = el.parentElement;
      }
      if (!el || el.tagName === "BODY" || el.tagName === "HTML") return null;
      return el;
    }

    let el = img.parentElement;
    let depth = 0;
    while (el && depth < 4) {
      const tag = el.tagName;
      if (tag === "A" || tag === "FIGURE") return el;
      el = el.parentElement;
      depth++;
    }
    const direct = img.parentElement;
    // sibling overlay 検出は Instagram モーダル特化の hack のため、Instagram でのみ実行する。
    // YouTube / TikTok の DOM 変更で誤判定して host が想定外に祖先に上がるリスクを避ける（rere レビュー D-2）。
    if (host === ImageDownloader.HOSTS.INSTAGRAM && direct && hasOverlayingSibling(direct)) {
      const grandParent = direct.parentElement;
      if (grandParent) return grandParent;
    }
    return direct;
  }

  /**
   * img → host 要素の cache 付き解決。findHostEl の Instagram 分岐は強制レイアウト /
   * スタイル再計算（hasOverlayingSibling の getBoundingClientRect + 全 sibling getComputedStyle）
   * を伴うため、200ms 周期スイープの「src 未変更」高速パスで毎回再実行しない。
   * cache は「host がまだ document に接続され img を内包している」ときだけ有効とし、
   * DOM 再構築で構造が変わったら自動的に findHostEl 再計算へフォールバックする
   * （contains / isConnected はレイアウト誘発なしの安価な判定）。
   */
  const hostElCache = new WeakMap();
  /** 同じ host に複数画像がある場合も、button の click 対象と表示位置を画像ごとに一致させる。 */
  let overlayByImage = new WeakMap();
  /** DOM から切断された画像の所有 button を次回 scan で撤去するための走査対象。 */
  const decoratedImages = new Set();
  function resolveHostEl(img) {
    if (host === ImageDownloader.HOSTS.X) return findHostEl(img);
    const cached = hostElCache.get(img);
    if (cached && cached.isConnected && cached.contains(img)) return cached;
    const el = findHostEl(img);
    if (el) hostElCache.set(img, el);
    else hostElCache.delete(img);
    return el;
  }

  /**
   * 指定要素に「ほぼ同サイズで重なる absolute/fixed positioned な兄弟」が存在するか判定。
   * Instagram のモーダル投稿ビューが透明クリック overlay を sibling として配置する構造の検出用。
   * 80% 以上の重複面積を「重なっている」と見なす（小さなツールチップ等は誤検出しない）。
   * 呼び出しは findHostEl の `host === "instagram"` 経路に閉じ込めて他サイトへの誤動作を防ぐ。
   */
  function hasOverlayingSibling(el) {
    const parent = el.parentElement;
    if (!parent) return false;
    const elRect = el.getBoundingClientRect();
    if (elRect.width <= 0 || elRect.height <= 0) return false;
    for (const sibling of parent.children) {
      if (sibling === el) continue;
      const cs = getComputedStyle(sibling);
      if (cs.position !== "absolute" && cs.position !== "fixed") continue;
      const sRect = sibling.getBoundingClientRect();
      const overlapW = Math.min(sRect.right, elRect.right) - Math.max(sRect.left, elRect.left);
      const overlapH = Math.min(sRect.bottom, elRect.bottom) - Math.max(sRect.top, elRect.top);
      if (overlapW <= 0 || overlapH <= 0) continue;
      if (overlapW * overlapH >= elRect.width * elRect.height * 0.8) return true;
    }
    return false;
  }

  /**
   * host 要素が既に positioned (relative/absolute/fixed/sticky) かを判定。
   * static のときだけ `__cpa-img-dl-host` クラス (`position: relative`) を付け、それ以外は
   * 既存 position を尊重して `__cpa-img-dl-host-positioned` を当てる（CSS 側で position は
   * 触らず、子の overlay button の絶対配置のみ機能する）。
   *
   * これにより TikTok modal viewer (`DivBrowserModeContainer` 配下の `position: absolute`)
   * のレイアウトを壊さずに button を配置できる。
   */
  function applyHostPositionClass(hostEl) {
    if (
      hostEl.classList.contains(ImageDownloader.HOST_CLASS) ||
      hostEl.classList.contains(ImageDownloader.HOST_POSITIONED_CLASS)
    ) {
      return;
    }
    const pos = getComputedStyle(hostEl).position;
    if (pos === "static" || pos === "" /* IE 互換だが念のため */) {
      hostEl.classList.add(ImageDownloader.HOST_CLASS);
    } else {
      hostEl.classList.add(ImageDownloader.HOST_POSITIONED_CLASS);
    }
  }

  // === ボタン UI 構築 ===

  /** ボタンの見た目の状態に対応するクラス（失敗 / 完了）。busy は ImageDownloader.BUSY_CLASS。 */
  const FAILED_CLASS = "__cpa-img-dl-failed";
  const DONE_CLASS = "__cpa-img-dl-done";
  /** <a> の兄弟として挿入したボタンの印。表示条件を <a> の hover / focus に結び付ける（CSS 側）。 */
  const SIBLING_CLASS = "__cpa-img-dl-button-sibling";
  /** 失敗・完了を支援技術へ通知する、視覚的に隠した role=status の領域。 */
  const LIVE_CLASS = "__cpa-img-dl-live";
  /** 失敗 / 完了の見た目を元に戻すまでの時間 */
  const FAILED_RESET_MS = 3000;
  const DONE_RESET_MS = 1500;
  /** alt をラベルへ入れるときの最大文字数 */
  const ALT_LABEL_MAX = 60;

  /** アイコン名 → path 定義。すべて単色（currentColor）。 */
  const ICONS = {
    // 下向き矢印 + 下線
    download: { d: "M12 3a1 1 0 0 1 1 1v9.59l3.3-3.3a1 1 0 1 1 1.4 1.42l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 0 1 1.4-1.42L11 13.59V4a1 1 0 0 1 1-1Zm-7 16a1 1 0 1 1 0 2h14a1 1 0 1 1 0-2H5Z" },
    // 処理中: 欠けた輪（回転は CSS。reduced-motion では静止した輪のまま）
    busy: { d: "M12 3a9 9 0 1 0 9 9h-2.4A6.6 6.6 0 1 1 12 5.4V3Z" },
    // 失敗: 警告の三角形（内側の ! は evenodd で抜く）
    failed: { d: "M12 3 22 20.5H2L12 3Zm-1 6.5v5h2v-5h-2Zm0 6.5v2h2v-2h-2Z", evenodd: true },
    // 完了: チェック
    done: { d: "M9.2 16.6 5.4 12.8a1 1 0 0 0-1.4 1.4l4.5 4.5a1 1 0 0 0 1.4 0L20 7.2a1 1 0 1 0-1.4-1.4L9.2 16.6Z" },
  };

  function buildIcon(kind = "download") {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("width", "18");
    svg.setAttribute("height", "18");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", ICONS[kind].d);
    path.setAttribute("fill", "currentColor");
    if (ICONS[kind].evenodd) path.setAttribute("fill-rule", "evenodd");
    svg.appendChild(path);
    return svg;
  }

  function buildDownloadIcon() {
    return buildIcon("download");
  }

  /** ボタン内のアイコンを差し替える */
  function setButtonIcon(btn, kind) {
    const current = btn.children[0];
    if (current) current.remove();
    btn.appendChild(buildIcon(kind));
  }

  /** 失敗・完了の見た目を戻すタイマー（ボタンごとに 1 本だけ持つ） */
  const resetTimers = new WeakMap();

  /** 視覚的に隠した通知領域（無ければ作る）。読み上げのため、文言の差し込みより前に DOM へ置く。 */
  function ensureLiveRegion() {
    let region = document.querySelector(`.${LIVE_CLASS}`);
    if (region) return region;
    region = document.createElement("div");
    region.className = LIVE_CLASS;
    region.setAttribute("role", "status");
    region.setAttribute("aria-live", "polite");
    region.setAttribute("aria-atomic", "true");
    (document.body || document.documentElement).appendChild(region);
    return region;
  }

  /** 失敗 / 完了を数秒だけボタンに表示し、失敗は支援技術へも通知してから自動で元に戻す。 */
  function showResult(btn, kind) {
    const previous = resetTimers.get(btn);
    if (previous !== undefined) clearTimeout(previous);
    btn.classList.remove(FAILED_CLASS, DONE_CLASS);
    btn.classList.add(kind === "failed" ? FAILED_CLASS : DONE_CLASS);
    setButtonIcon(btn, kind);
    if (kind === "failed") {
      ensureLiveRegion().textContent = chrome.i18n.getMessage("imageDownloadFailed") || "Couldn't save the image";
    }
    const timer = setTimeout(() => {
      resetTimers.delete(btn);
      btn.classList.remove(FAILED_CLASS, DONE_CLASS);
      if (btn.isConnected && !btn.classList.contains(ImageDownloader.BUSY_CLASS)) setButtonIcon(btn, "download");
      if (kind === "failed") {
        const region = document.querySelector(`.${LIVE_CLASS}`);
        if (region) region.textContent = "";
      }
    }, kind === "failed" ? FAILED_RESET_MS : DONE_RESET_MS);
    resetTimers.set(btn, timer);
  }

  /** alt があれば「画像をダウンロード: alt」、無ければ従来の固定ラベル。 */
  function buildLabel(img) {
    const base = chrome.i18n.getMessage("imageDownloadButtonLabel") || "Download image";
    let alt = String((img.getAttribute && img.getAttribute("alt")) || "").replace(/\s+/g, " ").trim();
    if (!alt) return base;
    if (alt.length > ALT_LABEL_MAX) alt = alt.slice(0, ALT_LABEL_MAX).trimEnd() + "…";
    return chrome.i18n.getMessage("imageDownloadButtonNamed", [alt]) || `Download image: ${alt}`;
  }

  /**
   * button の位置を img の `getBoundingClientRect()` に揃える。host (button の親) のサイズが
   * img より大きいケース (TikTok の StyledCover が card 全体サイズで img が中央配置 等) に対応。
   * top / left を「host の左上から img の左上までの offset + INNER_PADDING_PX」で設定する。
   * CSS デフォルト (top:16px; left:16px) を上書きするので transform (hover アニメ) はそのまま機能する。
   *
   * TikTok のフィードカードは右上に photo icon、下部に like count overlay、サムネ全体が SPA の
   * クリックターゲットになっており、UI 要素が画像枠の近くに密集している。Instagram (16px) より
   * 大きめの 24px 余白にして UI 群との干渉を避ける。
   */
  function syncButtonPosition(button, img) {
    const hostEl = button.parentElement;
    if (!hostEl || !hostEl.isConnected) return;
    const hostRect = hostEl.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    if (imgRect.width <= 0 || imgRect.height <= 0) return;

    const padding = host === ImageDownloader.HOSTS.TIKTOK ? 24 : 16;
    const top = imgRect.top - hostRect.top + padding;
    const left = imgRect.left - hostRect.left + padding;
    button.style.top = top + "px";
    button.style.left = left + "px";
    button.style.right = "auto";
  }

  function buildButton(img) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = ImageDownloader.BUTTON_CLASS;
    const dlLabel = chrome.i18n.getMessage("imageDownloadButtonLabel") || "Download image";
    btn.setAttribute("aria-label", buildLabel(img));
    btn.title = dlLabel;
    btn.appendChild(buildDownloadIcon());
    // 失敗通知用の領域は、最初の通知より前に DOM へ置いておく（後から追加した領域は読み上げられないため）
    ensureLiveRegion();
    // capture phase で stop して、下層要素の click（YouTube サムネクリック → 動画再生等）に伝播させない
    btn.addEventListener(
      "click",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        onDownloadClick(btn, img);
      },
      true
    );
    // mousedown も capture して、サイト側のドラッグ・click 処理が先に走らないようにする
    btn.addEventListener(
      "mousedown",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
      },
      true
    );
    return btn;
  }

  // === ダウンロード処理 ===

  async function onDownloadClick(btn, img) {
    if (inFlightDownloads.has(img)) return;
    if (!active) return;
    inFlightDownloads.add(img);
    // disabled にするとフォーカス中のボタンからフォーカスが外れるため、aria-disabled で表す。
    // 多重押下は inFlightDownloads が防ぐ。
    const previousTimer = resetTimers.get(btn);
    if (previousTimer !== undefined) { clearTimeout(previousTimer); resetTimers.delete(btn); }
    btn.classList.remove(FAILED_CLASS, DONE_CLASS);
    btn.classList.add(ImageDownloader.BUSY_CLASS);
    btn.setAttribute("aria-disabled", "true");
    btn.setAttribute("aria-busy", "true");
    setButtonIcon(btn, "busy");
    let outcome = null;
    const signal = abortController ? abortController.signal : null;
    try {
      const candidates = adapter.resolveMaxResUrl(img);
      if (!candidates.length) throw new Error("no source URL");
      let result = null;
      if (host === ImageDownloader.HOSTS.X) {
        // プレビューと原本の形式が違う場合だけ、別形式の orig を順に試す。
        for (const candidate of candidates) {
          result = await fetchFirstAvailable([candidate], signal);
          if (result || !active || signal?.aborted) break;
        }
      } else result = await fetchFirstAvailable(candidates, signal);
      if (!result) throw new Error("all candidates failed");
      if (host === ImageDownloader.HOSTS.X && !/^image\/(jpeg|png|webp)$/i.test(result.blob.type)) throw new Error("not an X image");
      // OFF 切替後の進行中 fetch は戻ってきても downloadトリガしない
      if (!active || (signal && signal.aborted)) return;
      const filename = ImageDownloader.buildFilename(host, result.blob.type);
      triggerBlobDownload(result.blob, filename);
      outcome = "done";
    } catch (err) {
      if (err && err.name === "AbortError") return;
      console.warn("[WebViewingAssist] image download failed:", err);
      outcome = "failed";
    } finally {
      btn.classList.remove(ImageDownloader.BUSY_CLASS);
      btn.removeAttribute("aria-disabled");
      btn.removeAttribute("aria-busy");
      inFlightDownloads.delete(img);
      if (outcome && active) showResult(btn, outcome);
      else setButtonIcon(btn, "download");
    }
  }

  /**
   * 候補 URL を順に fetch し、最初に 200 OK を返したもので決定する。
   *
   * セキュリティ要件:
   *   - `credentials: "omit"` でクロスオリジン Cookie 送信を回避（YouTube/Instagram/TikTok の
   *     公開 CDN は認証不要、ブラウザが既に `<img>` をロードできているなら同条件で fetch 可能）
   *   - `redirect: "manual"` で 302 経由の第三者ドメインへの認証情報送信経路を遮断。
   *     opaqueredirect レスポンスは ok が常に false 扱い → 次候補へスキップ
   *   - `referrerPolicy: "no-referrer"` でリファラ送信ゼロ
   *   - hostname を ImageDownloader.ALLOWED_HOSTS で検証 → 各サイトの正規 CDN 以外は弾く
   *     （攻撃者注入 `<img>` 経由の代理 fetch 防止）
   *
   * 優先順位付き並列化 (/rere レビュー C-#4 / C2-001):
   *   - 旧実装は for 逐次 fetch で最悪 N × RTT 直列。srcset が 3〜5 解像度のとき体感 1〜3 秒遅延。
   *   - 全候補を同時発射するが、成功候補より高優先の成否が確定した時点で勝者を返し、
   *     それより低優先の fetch/blob は個別 AbortController で中止する。
   *   - **「最大解像度優先」セマンティクスは維持**: 高優先候補が pending の間は低優先候補が
   *     先に成功しても確定しない。`Promise.any` のような最速応答優先にはしない。
   */
  async function fetchFirstAvailable(urls, signal) {
    const allowed = urls.filter((u) => u && ImageDownloader.isAllowedFetchUrl(host, u));
    if (!allowed.length) return null;
    const controllers = allowed.map(() => new AbortController());
    const states = allowed.map(() => ({ status: "pending", value: null }));

    return new Promise((resolve, reject) => {
      let settled = false;
      const makeAbortError = () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        return err;
      };
      const finish = (value, error = null) => {
        if (settled) return;
        settled = true;
        if (signal) signal.removeEventListener("abort", onExternalAbort);
        if (error) reject(error);
        else resolve(value);
      };
      const onExternalAbort = () => {
        controllers.forEach((controller) => controller.abort());
        finish(null, makeAbortError());
      };
      const evaluate = () => {
        if (settled) return;
        if (signal?.aborted) {
          onExternalAbort();
          return;
        }

        const firstPossible = states.findIndex((state) => state.status !== "rejected");
        if (firstPossible === -1) {
          finish(null);
          return;
        }

        // 先頭から見て最初の成功候補より後ろは、以後どの結果でも勝者にならない。
        const firstFulfilled = states.findIndex((state) => state.status === "fulfilled");
        if (firstFulfilled !== -1) {
          for (let i = firstFulfilled + 1; i < controllers.length; i++) controllers[i].abort();
        }
        // 先行候補が全て失敗済みなら最大解像度の勝者が確定。
        if (states[firstPossible].status === "fulfilled") {
          finish(states[firstPossible].value);
        }
      };

      if (signal?.aborted) {
        onExternalAbort();
        return;
      }
      if (signal) signal.addEventListener("abort", onExternalAbort, { once: true });

      allowed.forEach((url, index) => {
        const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
        const combinedSignals = [controllers[index].signal, timeoutSignal];
        if (signal) combinedSignals.push(signal);
        fetch(url, {
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "manual",
          signal: AbortSignal.any(combinedSignals),
        })
          .then(async (res) => {
            if (res.type === "opaqueredirect") throw new Error("opaqueredirect");
            if (!res.ok) throw new Error("not ok: " + res.status);
            const blob = await res.blob();
            if (!blob || blob.size === 0) throw new Error("empty blob");
            states[index] = { status: "fulfilled", value: { blob } };
          })
          .catch(() => {
            states[index] = { status: "rejected", value: null };
          })
          .finally(evaluate);
      });
    });
  }

  function triggerBlobDownload(blob, filename) {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    // Chrome がダウンロードを内部キューへ載せる猶予を持たせて Blob を解放する。
    // 0ms だと低スペック環境で revoke が click より先に効いて DL 失敗する race がある。
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(blobUrl);
    }, BLOB_CLEANUP_DELAY_MS);
  }

  // === DOM スキャン ===

  /**
   * decorateImage の冒頭で行う共通ガード。
   * 戻り値が文字列なら src（評価成功 = 続行可能 / 古いボタンの撤去判定にも使う）、
   * null なら「処理対象外」（接続切断・data: URI・サイズ未満・非可視）。
   */
  function readImageSrcOrNull(img) {
    if (!img || !img.isConnected) return null;
    const src = img.currentSrc || img.src;
    if (!src || src.startsWith("data:")) return null;
    // 安価なサイズ判定 (naturalWidth/clientWidth は既存 layout 値の読み出しのみで
    // リフロー誘発なし) を `isVisible` (getComputedStyle) より先に置く。Instagram
    // フィードで <img> 50〜100 枚に対するスタイル計算コストを削減する (/rere C 3-F)。
    if (!passesSizeThreshold(img)) return null;
    if (!isVisible(img) && !hasVisibleXPhotoBackground(img)) return null;
    return src;
  }

  function decorateImage(img) {
    const currentSrc = readImageSrcOrNull(img);
    if (!currentSrc) {
      // carousel の非表示 slide や DOM 切断後も、共有 host に古い button を残さない。
      detachOverlayForImage(img);
      return;
    }

    // 同じ src・host でも、サイト側の DOM 再利用で非対象になる場合は装飾を外す。
    if (!adapter.isContentImage(img)) {
      detachOverlayForImage(img);
      return;
    }

    const overlay = overlayByImage.get(img);
    // サイトの再描画で dataset が消えても、所有情報を失ってボタンを重複追加しない。
    const lastSrc = overlay?.src ?? img.dataset[ImageDownloader.SCANNED_SRC_DATASET_KEY];

    // 対象画像の src が変わっていなければ button 位置だけ再 sync する。
    // host や img のサイズが SPA navigation / lazy load / window resize で変わっているケースに対応。
    if (lastSrc === currentSrc) {
      const hostElCached = resolveHostEl(img);
      if (
        hostElCached &&
        overlay &&
        overlay.hostEl === hostElCached &&
        overlay.button.parentElement === hostElCached
      ) {
        applyHostPositionClass(hostElCached);
        syncButtonPosition(overlay.button, img);
        return;
      }
      // サイト側の再描画で button または host が差し替わった場合は、古い所有物だけ外して再構築する。
    }

    // src が変わったケース → 古い装飾を撤去して再評価
    if (overlay || lastSrc) {
      detachOverlayForImage(img);
    }

    const hostEl = resolveHostEl(img);
    if (!hostEl) return;

    applyHostPositionClass(hostEl);
    const button = buildButton(img);
    // Instagram で <a> 配下の画像は、ボタンを <a> の兄弟として <a> の直後へ置く（入れ子の操作要素を避ける）。
    const anchor = host === ImageDownloader.HOSTS.INSTAGRAM ? img.closest("a") : null;
    if (anchor && anchor.parentElement === hostEl) {
      button.classList.add(SIBLING_CLASS);
      anchor.after(button);
    } else {
      hostEl.appendChild(button);
    }
    const nextOverlay = { hostEl, button, src: currentSrc, loadHandler: null };
    overlayByImage.set(img, nextOverlay);
    decoratedImages.add(img);
    // host サイズが img より大きいケース対策: JS で button 位置を img の rect に同期。
    // 初回 sync + img の load (lazy load 等で後からサイズ確定する場合) で再同期。
    syncButtonPosition(button, img);
    if (!img.complete) {
      nextOverlay.loadHandler = () => {
        img.removeEventListener("load", nextOverlay.loadHandler);
        nextOverlay.loadHandler = null;
        if (overlayByImage.get(img) !== nextOverlay || !active || checkContextInvalidated()) return;
        syncButtonPosition(button, img);
      };
      img.addEventListener("load", nextOverlay.loadHandler, { once: true });
    }
    img.dataset[ImageDownloader.SCANNED_SRC_DATASET_KEY] = currentSrc;
  }

  /**
   * 1 つの img に紐づく overlay (host class + button) を撤去する。
   * 同じ hostEl に複数 img があるケースを考慮し、画像ごとの所有 button だけを外す。
   * host class は同じ host に別の所有 button が無いことを確認してから外す。
   */
  function detachOverlayForImage(img) {
    // resolveHostEl の現在値ではなく、挿入時に記録した所有先を使う。DOM 再構築後も別画像の
    // button を誤って消さず、この img に閉じた button だけを撤去できる。
    const overlay = overlayByImage.get(img);
    decoratedImages.delete(img);
    if (img.dataset[ImageDownloader.SCANNED_SRC_DATASET_KEY] !== undefined) {
      delete img.dataset[ImageDownloader.SCANNED_SRC_DATASET_KEY];
    }
    if (!overlay) return;
    overlayByImage.delete(img);
    if (overlay.loadHandler) {
      img.removeEventListener("load", overlay.loadHandler);
      overlay.loadHandler = null;
    }
    overlay.button.remove();
    const hostEl = overlay.hostEl;
    // 同じ host の別画像が所有する button が残っている間は配置クラスを維持する。
    const hasAnotherButton = hostEl.querySelector(`:scope > .${ImageDownloader.BUTTON_CLASS}`);
    if (!hasAnotherButton) {
      hostEl.classList.remove(ImageDownloader.HOST_CLASS);
      hostEl.classList.remove(ImageDownloader.HOST_POSITIONED_CLASS);
    }
  }

  function scanAllImages() {
    if (!active) return;
    if (checkContextInvalidated()) return;
    const observer = mutationObserver;
    // 自身のボタン追加・撤去で次の全画像走査を予約しない。
    observer?.disconnect();
    try {
      for (const img of decoratedImages) {
        if (!img.isConnected) detachOverlayForImage(img);
      }
      const imgs = document.querySelectorAll("img");
      for (const img of imgs) {
        decorateImage(img);
      }
    } finally {
      if (active && observer && mutationObserver === observer && !checkContextInvalidated()) {
        observer.observe(document.documentElement, OBSERVER_OPTIONS);
      }
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    if (checkContextInvalidated()) return;
    scanScheduled = true;
    setTimeout(() => {
      scanScheduled = false;
      scanAllImages();
    }, SCAN_DEBOUNCE_MS);
  }

  function removeAllOverlays() {
    // DOM から切断済みの画像も含め、装飾が所有する遅延 load 購読を先に解除する。
    for (const img of decoratedImages) {
      const overlay = overlayByImage.get(img);
      if (overlay?.loadHandler) {
        img.removeEventListener("load", overlay.loadHandler);
        overlay.loadHandler = null;
      }
    }
    // /opop PF-4: 4 連 document.querySelectorAll を `:is()` 統合で 1 回スキャンに圧縮。
    // 関心事 (button.remove / host class / scanned dataset) は要素ごとに分岐する。
    const sel =
      `.${ImageDownloader.BUTTON_CLASS},.${ImageDownloader.HOST_CLASS},` +
      `.${ImageDownloader.HOST_POSITIONED_CLASS},${ImageDownloader.SCANNED_SRC_ATTR_SELECTOR},.${LIVE_CLASS}`;
    document.querySelectorAll(`:is(${sel})`).forEach((el) => {
      if (el.classList.contains(ImageDownloader.BUTTON_CLASS) || el.classList.contains(LIVE_CLASS)) {
        el.remove();
        return;
      }
      el.classList.remove(ImageDownloader.HOST_CLASS, ImageDownloader.HOST_POSITIONED_CLASS);
      if (el.dataset[ImageDownloader.SCANNED_SRC_DATASET_KEY] !== undefined) {
        delete el.dataset[ImageDownloader.SCANNED_SRC_DATASET_KEY];
      }
    });
    overlayByImage = new WeakMap();
    decoratedImages.clear();
  }

  function startObserver() {
    if (mutationObserver) return;
    abortController = new AbortController();
    // サイズ未確定で初回走査を通過しなかった画像も、読み込み完了後に評価する。
    // load は bubble しないため capture し、装飾済み画像の位置同期は既存 listener に任せる。
    document.addEventListener("load", (event) => {
      const img = event.target;
      if (img?.tagName === "IMG" && !overlayByImage.has(img)) scheduleScan();
    }, { capture: true, signal: abortController.signal });
    mutationObserver = new MutationObserver(() => scheduleScan());
    mutationObserver.observe(document.documentElement, OBSERVER_OPTIONS);
    scheduleScan();
  }

  function stopObserver() {
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
    if (abortController) {
      abortController.abort();
      abortController = null;
    }
    removeAllOverlays();
  }

  function computeActive(stored) {
    if (stored[cfg.master] !== true) return false;
    const features = stored[cfg.features];
    if (!features || typeof features !== "object") return false;
    return features.imageDownload === true;
  }

  function applyState(stored) {
    if (checkContextInvalidated()) return;
    const next = computeActive(stored);
    if (next === active) {
      // 同 ON のときは DOM 更新だけトリガ（features の他キー変更で呼ばれた場合の保険）
      if (active) scheduleScan();
      return;
    }
    active = next;
    if (active) startObserver();
    else stopObserver();
  }

  // === 初期化 + storage / message 同期 ===

  let settingsGeneration = 0;
  let currentSettings = {};

  function readSettings(patch = {}) {
    if (checkContextInvalidated()) return;
    const generation = ++settingsGeneration;
    chrome.storage.local.get([cfg.master, cfg.features], (stored) => {
      const error = chrome.runtime.lastError;
      if (generation !== settingsGeneration || checkContextInvalidated() || error) return;
      // 部分通知に含まれない初期値も取得し、通知の明示値（削除を含む）を優先する。
      currentSettings = { ...stored, ...patch };
      applyState(currentSettings);
    });
  }

  // 選んだ表示言語の読み込みを待ってから初期設定を適用し、最初のボタンから同じ言語で表示する。
  Promise.resolve(globalThis.Localizer?.ready).catch(() => {}).then(() => readSettings());

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (!(cfg.master in changes) && !(cfg.features in changes)) return;
    const masterChange = changes[cfg.master];
    const featuresChange = changes[cfg.features];
    const patch = {};
    if (masterChange) patch[cfg.master] = masterChange.newValue;
    if (featuresChange) patch[cfg.features] = featuresChange.newValue;
    currentSettings = { ...currentSettings, ...patch };
    applyState(currentSettings);
    if (masterChange && featuresChange) {
      ++settingsGeneration;
      return;
    }
    readSettings(patch);
  });

  chrome.runtime.onMessage.addListener((msg, sender, _sendResponse) => {
    if (!SenderCheck.isFromBackground(sender)) return false;
    // background.js の notifyContentScripts は `{ action, data }` 形式で送信するため、
    // 他の content script (search-fixer.js / instagram-cleaner.js / tiktok-cleaner.js) と
    // 揃えて msg.action を読む（旧コードの msg.type は dead code バグだった）。
    const action = msg && msg.action;
    if (action !== cfg.applyMsg) return false;
    readSettings();
    return false;
  });

  // ページ破棄時の後始末（bfcache 凍結 persisted=true は温存）。orphan guard は
  // MutationObserver 発火依存のため、DOM 静止ページで破棄されるケースの保険として
  // pagehide でも stopObserver（disconnect + abort + removeAllOverlays）する。/rere C2-3 PATTERN SYNC。
  window.addEventListener("pagehide", (e) => {
    if (e.persisted) return;
    stopObserver();
  });
})();
