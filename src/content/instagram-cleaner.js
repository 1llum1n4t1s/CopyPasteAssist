"use strict";

/**
 * Instagram クリーナー content script（独自実装）。
 *
 * 設定は `chrome.storage.local` の `instagramCleanerEnabled` (master) と
 * `instagramCleanerFeatures` (オブジェクト) の 2 キーで管理する。
 *
 * 役割:
 *   - master + features に応じて document.documentElement にクラスを付け外しし、CSS 側の表示制御を駆動
 *   - Reels / Explore / Stories の URL を有効時にホームへリダイレクト
 *   - 投稿内 <video> をブロックする際、親 <article> にマーカークラスを付ける
 *   - 投稿内の数値表示ボタン（いいね数等）に hide マーカークラスを付ける
 *
 * 設計方針:
 *   - 隠蔽セレクタは aria-label / href / role / data-pagelet / SVG path data など
 *     Instagram の DOM が公開している意味論的属性のみで構成（難読化 class への依存を排除）
 *   - master OFF 時は observer / interval / 装飾クラスをすべて停止
 *   - 寄付ボタン注入・多言語ローカライズ・フォント変更・グレースケール / 正方形化等は実装しない
 *     （クリーンアップ目的に絞る）
 */

(() => {
  if (window.__cpaInstagramCleanerRunning) return;
  window.__cpaInstagramCleanerRunning = true;
  // Instagram の埋め込み iframe では機能しないので top frame のみ
  if (window !== window.top) return;

  /** @type {boolean} master トグル */
  let active = false;
  /** @type {Record<string, boolean>} 個別機能フラグ（定数定義からマージ済み） */
  let features = InstagramCleaner.mergeFeatures({});

  /** @type {number|null} dirty sweep の debounce タイマー */
  let domSweepTimer = null;
  /** @type {number|null} SPA 取りこぼし防止用の低頻度 fallback タイマー */
  let domSweepFallbackTimer = null;
  /** @type {MutationObserver|null} React DOM 変更を dirty 化する単一 observer */
  let domSweepObserver = null;
  let domSweepDirty = false;
  /** @type {number|null} URL リダイレクト用ポーリングタイマー */
  let urlGuardTimer = null;
  /** blockVideos ON 中だけ登録する再生抑止 listener の状態 */
  let blockVideoPlayListenerActive = false;
  // 入力欄のない公開詳細ページで推定した領域は、DOM 再利用時も毎回再評価する。
  const publicCommentContainers = new Set();

  // i18n / セレクタ崩壊の watch dog (#10): href + aria-label の全バリアントが同時に DOM に
  // 見当たらないとき、Instagram の DOM 構造が根本変化した可能性を開発者コンソールに 1 度だけ警告。
  // CSS と同じ union 配列で照合し、1 つでもマッチしたら黙る（false positive 抑制）。
  // 即時チェックは React 遅延 hydrate 前に吠えるため、settings 適用から 1.5s 待ってから 1 度だけ実行。
  // ユーザーへの直接通知は出さず、本番ユーザーが DevTools を開いたときの診断補助に留める。
  /** @type {Set<string>} 警告済み機能キー */
  const i18nWarned = new Set();
  const I18N_WATCHDOG_SELECTORS = Object.freeze({
    reels: 'a[href="/reels/"], a[href^="/reels/"], [aria-label="Reels"], [aria-label="リール"]',
    explore: 'a[href="/explore/"], a[href^="/explore/"], [aria-label="Explore"], [aria-label="発見"]',
    threads: 'a[href*="threads.net"], a[href*="threads.com"], [aria-label="Threads"], [aria-label="スレッド"]',
  });

  // ---------- 外部状態（sessionStorage / i18n） ----------
  const NOTICE_CLASS = InstagramCleaner.REDIRECT_NOTICE_CLASS;
  const NOTICE_AUTO_CLOSE_MS = 12000;
  /** @type {HTMLElement|null} 表示中のリダイレクト通知 */
  let noticeEl = null;
  let noticeFeature = null;
  /** @type {number|null} 通知の自動クローズタイマー */
  let noticeTimer = null;

  function readSession(key) {
    try { return window.sessionStorage.getItem(key); } catch { return null; }
  }
  function writeSession(key, value) {
    try { window.sessionStorage.setItem(key, value); } catch {}
  }
  function removeSession(key) {
    try { window.sessionStorage.removeItem(key); } catch {}
  }
  /** i18n 文言の取得。取得できない（context 失効・キー未定義）ときは英語の fallback を使う。 */
  function msg(key, fallback, substitution) {
    try {
      return chrome.i18n?.getMessage(key, substitution) || fallback;
    } catch {
      return fallback;
    }
  }
  /** @type {number|null} React 遅延 hydrate を待つ 1.5s 遅延チェック用タイマー */
  let i18nWatchdogTimer = null;

  // ---------- 機能アクセサ ----------
  // master が false ならすべて false 扱い。
  const f = (key) => active && features[key] === true;

  // ---------- 状態購読 ----------
  // 設定購読 3 経路 (初期 get / onMessage / onChanged 部分更新) は CleanerCore に集約。
  // active / features の保持と applyBodyClasses / DOM スイープ等の固有ロジックは本 cs に残す。
  CleanerCore.subscribe({
    masterKey: StorageKeys.INSTAGRAM_CLEANER_ENABLED,
    featuresKey: StorageKeys.INSTAGRAM_CLEANER_FEATURES,
    applyAction: Actions.APPLY_INSTAGRAM_CLEANER_CS,
    mergeFeatures: (raw) => InstagramCleaner.mergeFeatures(raw),
    onUpdate: (patch) => {
      if ("active" in patch) active = patch.active;
      if ("features" in patch) features = patch.features;
      onSettingsChanged();
    },
  });

  // ---------- 設定変更ディスパッチャ ----------
  function onSettingsChanged() {
    applyBodyClasses();
    if (!f("comments")) clearPublicCommentContainers();
    syncBlockVideoPlaybackGuard();
    if (!f("blockVideos")) clearBlockedVideoUi();
    syncRedirectNotice();
    if (active) {
      if (hasSweepFeature()) startDomSweep();
      else stopDomSweep();
      startUrlGuard();
    } else {
      stopDomSweep();
      stopUrlGuard();
      cleanupMarkers();
    }
  }

  /** 各機能フラグに応じて document(.documentElement) にクラスを付け外し。 */
  function applyBodyClasses() {
    const root = document.documentElement;
    if (!root) return;
    for (const [key, className] of Object.entries(InstagramCleaner.BODY_CLASS)) {
      root.classList.toggle(className, f(key));
    }
    // 既存の保留タイマーをキャンセル（連続トグル時の重複起動防止 + active=false 切替時の停止）。
    if (i18nWatchdogTimer !== null) {
      clearTimeout(i18nWatchdogTimer);
      i18nWatchdogTimer = null;
    }
    if (!active) return;
    // SPA 遷移 / 初回ロード直後は React で sidebar が遅延 hydrate される。
    // 即時チェックすると hydration 前で false positive を吠えるため 1.5s 待ってから 1 度だけ実行。
    i18nWatchdogTimer = setTimeout(() => {
      i18nWatchdogTimer = null;
      if (active && chrome.runtime?.id) checkI18nWatchdog();
    }, 1500);
  }

  /**
   * 機能 ON なのに対応セレクタが DOM に見当たらない場合、Instagram 側の UI 変更で機能が
   * silent failure している可能性を開発者コンソールに 1 度だけ警告する (#10)。
   * 警告は機能キーごとに 1 回限りで、本番ユーザーへの直接通知は出さない。
   */
  function checkI18nWatchdog() {
    if (!active) return;
    if (!document.body || document.body.children.length === 0) return;
    for (const [key, selector] of Object.entries(I18N_WATCHDOG_SELECTORS)) {
      if (i18nWarned.has(key)) continue;
      if (!features[key]) continue;
      if (document.querySelector(selector)) continue;
      i18nWarned.add(key);
      console.warn(
        `[WebViewingAssist] Instagram クリーナー: 機能 "${key}" のセレクタ "${selector}" が DOM にマッチしません。Instagram の UI 変更でセレクタが古くなっている可能性があります。`
      );
    }
  }

  // ---------- DOM 監視（block_videos / vanity） ----------
  // React の大量 mutation は単一 observer で dirty フラグへ集約し、300ms debounce 後に1回だけ走査する。
  // DOM 静止中の SPA 取りこぼしは5秒 fallbackで補完するが、dirty 時だけ実走査する。
  const DOM_SWEEP_DEBOUNCE_MS = 300;
  const DOM_SWEEP_FALLBACK_MS = 5000;

  function hasSweepFeature() {
    return f("blockVideos") || f("vanity") || f("comments") || f("msgCounters");
  }

  function markDomSweepDirty() {
    if (!active || !hasSweepFeature()) return;
    domSweepDirty = true;
    if (document.hidden || domSweepTimer !== null) return;
    domSweepTimer = setTimeout(() => {
      domSweepTimer = null;
      if (!domSweepDirty || document.hidden || !active || !hasSweepFeature()) return;
      domSweepDirty = false;
      sweepOnce();
    }, DOM_SWEEP_DEBOUNCE_MS);
  }

  function startDomSweep() {
    if (!domSweepObserver && document.documentElement) {
      domSweepObserver = new MutationObserver(markDomSweepDirty);
      domSweepObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }
    if (domSweepFallbackTimer === null) {
      domSweepFallbackTimer = setInterval(markDomSweepDirty, DOM_SWEEP_FALLBACK_MS);
    }
    markDomSweepDirty();
  }

  function stopDomSweep() {
    if (domSweepObserver) {
      domSweepObserver.disconnect();
      domSweepObserver = null;
    }
    if (domSweepTimer !== null) {
      clearTimeout(domSweepTimer);
      domSweepTimer = null;
    }
    if (domSweepFallbackTimer !== null) {
      clearInterval(domSweepFallbackTimer);
      domSweepFallbackTimer = null;
    }
    domSweepDirty = false;
  }

  function sweepOnce() {
    // 拡張機能 reload 後のゾンビ状態検知 (#10): chrome.runtime.id にアクセスできなくなったら
    // extension context が失効 (= 拡張機能が更新／無効化された)。沈黙したリスナーが残ると
    // body クラスが付いたまま剥がせなくなるため、検知時点で全マーカーを掃除して
    // タイマーも止める（次回ページリロードで新しい content script が再注入されるまで休眠）。
    if (!chrome.runtime?.id) {
      deactivateOrphan();
      return;
    }
    // タブが非表示のときは DOM スイープをスキップして CPU を節約。
    // dirty は維持し、visibility 復帰時に debounce して処理する。
    if (document.hidden) return;
    // 全 sweep 機能 OFF なら document-wide querySelectorAll をすべてスキップする。
    // Instagram フィードは記事 50 件 × 各 ~2000 ノードにもなるため、機能OFF時は走査しない。
    if (!hasSweepFeature()) return;
    if (f("blockVideos")) markArticlesContainingVideo();
    if (f("vanity")) markCounterButtons();
    if (f("comments")) markCommentElements();
    if (f("msgCounters")) markMessageBadges();
  }

  /**
   * `<article>` 内の `<video>` を停止し、親 `<article>` にマーカークラスを付与する。
   * 動画自体の隠蔽は CSS 側の `video { display: none }` に任せ、動画の枠には置き換え表示
   * （ラベルと「この動画を再生」ボタン）を挿入する。解除済み（ALLOW クラス付き）の記事は触らない。
   */
  function markArticlesContainingVideo() {
    try {
      document
        .querySelectorAll("article video")
        .forEach((video) => {
          const article = video.closest("article");
          if (article) article.classList.add(InstagramCleaner.ARTICLE_VIDEO_CLASS);
          if (isArticleAllowed(video)) return;
          pauseBlockedVideo(video);
          if (article) ensureBlockedNote(video, article);
        });
    } catch {
      // 一部 SubFrame で querySelector が例外を投げるケースをサイレントスキップ
    }
  }

  /** 利用者が「この動画を再生」で解除した記事の動画か。 */
  function isArticleAllowed(video) {
    return video.closest("article")?.classList.contains(InstagramCleaner.ARTICLE_ALLOW_CLASS) === true;
  }

  /** 動画の隣（再生領域のコンテナ内）へ置き換え表示を 1 つだけ挿入する。 */
  function ensureBlockedNote(video, article) {
    if (!video.parentElement) return;
    if (video.nextElementSibling?.classList.contains(InstagramCleaner.BLOCKED_NOTE_CLASS)) return;
    const note = document.createElement("div");
    note.className = InstagramCleaner.BLOCKED_NOTE_CLASS;
    const label = document.createElement("span");
    label.className = InstagramCleaner.BLOCKED_NOTE_CLASS + "-label";
    label.textContent = msg("instagramBlockedLabel", "Video blocked by Vuora");
    const play = document.createElement("button");
    play.setAttribute("type", "button");
    play.className = InstagramCleaner.BLOCKED_NOTE_CLASS + "-btn";
    play.textContent = msg("instagramBlockedPlay", "Play this video");
    play.addEventListener("click", (event) => {
      // Instagram 側の再生トグルへ伝えない。
      event.preventDefault?.();
      event.stopPropagation?.();
      allowArticleVideo(article, video);
    });
    note.append(label, play);
    // 枠の高さが aspect-ratio などで決まる投稿では、枠いっぱいに広げて下側へ枠の背景を見せない。
    try {
      const frameHeight = video.parentElement.getBoundingClientRect?.().height;
      if (Number.isFinite(frameHeight) && frameHeight > 200) {
        note.style.minHeight = Math.round(Math.min(frameHeight, 1200)) + "px";
      }
    } catch {
      // 高さが取れなければ CSS の既定（200px）のままにする
    }
    video.insertAdjacentElement("afterend", note);
  }

  /** その記事だけ動画ブロックを解除し、置き換え表示を外して再生を試みる。 */
  function allowArticleVideo(article, video) {
    article.classList.add(InstagramCleaner.ARTICLE_ALLOW_CLASS);
    article.querySelectorAll("." + InstagramCleaner.BLOCKED_NOTE_CLASS).forEach((note) => note.remove());
    try {
      const played = video.play();
      if (played && typeof played.catch === "function") played.catch(() => {});
    } catch {}
  }

  /** blockVideos が無効になったとき、置き換え表示・解除印・記事マーカーをすべて撤去する。 */
  function clearBlockedVideoUi() {
    try {
      const cls = InstagramCleaner;
      document
        .querySelectorAll(`:is(.${cls.BLOCKED_NOTE_CLASS}, .${cls.ARTICLE_ALLOW_CLASS}, .${cls.ARTICLE_VIDEO_CLASS})`)
        .forEach((el) => {
          if (el.classList.contains(cls.BLOCKED_NOTE_CLASS)) {
            el.remove();
            return;
          }
          el.classList.remove(cls.ARTICLE_ALLOW_CLASS);
          el.classList.remove(cls.ARTICLE_VIDEO_CLASS);
        });
    } catch {}
  }

  /**
   * DM 入口リンク内の未読数バッジ（数字だけのテキスト）にマーカーを付ける。
   * aria-label の言語に依存しない構造判定。アイコン（svg）を含む親までは広げない。
   */
  function markMessageBadges() {
    try {
      document
        .querySelectorAll('a[href="/direct/inbox/"] *:not(.' + InstagramCleaner.MSG_BADGE_CLASS + ")")
        .forEach((el) => {
          if (el.children.length > 0 || !InstagramCleaner.isMessageBadgeText(el.textContent)) return;
          const link = el.closest("a");
          let target = el;
          const text = el.textContent.trim();
          while (
            target.parentElement && target.parentElement !== link &&
            target.parentElement.textContent.trim() === text && !target.parentElement.querySelector("svg")
          ) target = target.parentElement;
          target.classList.add(InstagramCleaner.MSG_BADGE_CLASS);
        });
    } catch {}
  }

  /** CSS で隠した動画がバックグラウンド再生を続けないよう、blockVideos ON 中は即座に停止する。 */
  function pauseBlockedVideo(video) {
    try {
      video.pause();
    } catch {}
  }

  function onBlockedVideoPlay(event) {
    const video = event.target;
    if (!f("blockVideos") || video?.localName !== "video" || !video.closest("article")) return;
    if (isArticleAllowed(video)) return;
    pauseBlockedVideo(video);
  }

  function syncBlockVideoPlaybackGuard() {
    if (f("blockVideos")) {
      if (!blockVideoPlayListenerActive) {
        document.addEventListener("play", onBlockedVideoPlay, true);
        blockVideoPlayListenerActive = true;
      }
      // 設定を ON にした時点ですでに再生中の動画も、次の sweep を待たず停止する。
      markArticlesContainingVideo();
      return;
    }
    if (blockVideoPlayListenerActive) {
      document.removeEventListener("play", onBlockedVideoPlay, true);
      blockVideoPlayListenerActive = false;
    }
  }

  /** 投稿本文の時刻を除外し、コメント permalink 内の時刻だけを持つ項目か判定する。 */
  function isConfirmedCommentItem(element) {
    const permalink = element.querySelector('a[href*="/c/"]')?.getAttribute("href") ?? "";
    if (!/^\/(?:p|reels?|tv)\/[^/?#]+\/c\/[^/?#]+/i.test(permalink)) return false;
    const allTimes = element.querySelectorAll("time");
    if (allTimes.length === 0) return false;
    return element.querySelectorAll('a[href*="/c/"] time').length === allTimes.length;
  }

  function getPublicCommentId(element, shortcode) {
    if (!isConfirmedCommentItem(element)) return null;
    const links = element.querySelectorAll('a[href*="/c/"]');
    let commentId = null;
    for (const link of links) {
      const match = (link.getAttribute("href") ?? "").match(/^\/(?:p|reels?|tv)\/([^/?#]+)\/c\/([^/?#]+)\/?(?:[?#].*)?$/i);
      if (match?.[1] !== shortcode || (commentId !== null && commentId !== match[2])) return null;
      commentId = match[2];
    }
    return commentId;
  }

  function isEmptyCommentLoader(element) {
    if (element.textContent.trim() ||
      element.querySelector("a, time, input, textarea, button, img, picture, video, audio, [contenteditable]")) return false;
    // 公開ページの spinner は複数の DIV に包まれる。兄弟要素や SVG の混在した wrapper は認めない。
    let loader = element;
    while (loader.localName === "div") {
      if (loader.getAttribute("data-visualcompletion") === "loading-state" &&
        loader.getAttribute("role") === "progressbar") return true;
      if (loader.children.length !== 1) return false;
      loader = loader.children[0];
    }
    return false;
  }

  function clearPublicCommentContainers() {
    for (const container of publicCommentContainers) {
      container.classList.remove(InstagramCleaner.COMMENT_LIST_CLASS);
    }
    publicCommentContainers.clear();
  }

  /**
   * コメント関連要素を JS で識別し、安全な範囲で隠蔽用マーカークラスを付ける。
   *
   * 対象 (4 種):
   *   1. **コメント入力フォーム** — `<textarea>` の aria-label/placeholder に "comment"/"コメント" を含む
   *      要素の親 `<form>`。他要素を巻き込むリスクが低いため form スコープで安全。
   *   2. **「View all N comments」/「N 件のコメントを見る」リンク** — `article` 内の `<a>` で
   *      テキストが英語/日本語の view-all パターンにマッチ。子要素 4+ のコンテナはスキップ。
   *   3. **コメントリスト `<ul>`（ホームフィード用）** — `article` 内の `<ul>` で以下を全て満たす:
   *      - `<li>` の数が 1〜15（それ以上は別種の UL の可能性が高い）
   *      - 80% 以上の `<li>` がユーザープロフィールリンク (`/<username>/`) を含む
   *      - 全 `<li>` がコメント固有の `/p/<shortcode>/c/<comment-id>/` permalink を含む
   *   4. **コメントリストコンテナ（投稿詳細ページ + モーダル — UL/DIV 両対応）** —
   *      `<article>` 不在の `/p/`, `/reel/`, `/tv/` 直接アクセス、およびフィード/プロフィールから
   *      クリックで開く `[role="dialog"]` モーダル表示の両方をカバー。コメントは
   *      `<ul class="_a9z6">`（直系 `<div>`）または `<div>` 直下に並ぶ。コメント入力 textarea
   *      が存在 + モーダル、または投稿詳細 URL の `main[role="main"]` 配下で、子 2〜50 個 /
   *      全子の全 `<time>` がコメント permalink 内にある / 70%+ が `/<username>/` を持つ /
   *      異なる username が 2 種類以上（入力欄のない公開詳細では直系コメントごとに異なる ID）
   *      — を全部満たす最内 container をマーク。
   *
   * 安全策（前回の「投稿本体を巻き込む」事故を防ぐ）:
   *   - 4 はモーダルを優先し、モーダル外では投稿詳細 URL の main だけを走査する
   *   - 入力欄のない公開詳細ページは URL の投稿 shortcode と全コメントの一致を追加確認する。
   *     空の loading 専用子だけを例外にし、プロフィール / DM / 検索結果は走査しない。
   *   - 3 / 4 はコメント permalink を肯定条件にし、投稿本文を含む `_a9z6` は明示除外する
   *   - 4 は **全時刻がコメント permalink 内 + 2 username または公開詳細の一意なコメント ID**を要件にし、
   *     投稿本文 / タグ付けユーザーパネル / liked_by 行 / 単一ユーザー繰り返し UI を除外する
   *   - 4 は article ガードを敢えて持たない（モーダル投稿は `<dialog>` 内の `<article>` で wrap
   *     されるため）。3. と重複マーク発生時は同 class の冪等 add で CSS 効果は同一。
   *   - 既処理は `:not()` で除外して 300ms ごとの再走査コストを削減
   */
  function markCommentElements() {
    try {
      // 前回の公開領域をいったん戻し、本文への差し替え・URL 変更・切断後は保持しない。
      clearPublicCommentContainers();
      // 1. コメント入力フォーム
      document.querySelectorAll("textarea[aria-label], textarea[placeholder]").forEach((textarea) => {
        const label =
          ((textarea.getAttribute("aria-label") ?? "") + " " +
           (textarea.getAttribute("placeholder") ?? "")).toLowerCase();
        if (!/comment|コメント/.test(label)) return;
        const form = textarea.closest("form");
        if (form && !form.classList.contains(InstagramCleaner.COMMENT_INPUT_CLASS)) {
          form.classList.add(InstagramCleaner.COMMENT_INPUT_CLASS);
        }
      });

      // 2. 「View all N comments」 系リンク（article スコープ）
      document
        .querySelectorAll("article a:not(." + InstagramCleaner.COMMENT_VIEW_CLASS + ")")
        .forEach((a) => {
          // コメント一覧ページへのリンクは言語に依存せず href で判定できる（アイコンだけのリンクも含む）。
          if (/^\/(?:[\w.]{1,30}\/)?(?:p|reels?|tv)\/[^/?#]+\/comments\/?$/i.test(a.getAttribute("href") ?? "")) {
            a.classList.add(InstagramCleaner.COMMENT_VIEW_CLASS);
            return;
          }
          // 画像/動画ラッパなど子要素が多い <a> は除外（leaf-text な link のみ）
          if (a.children.length > 3) return;
          const text = (a.textContent ?? "").trim();
          if (text.length === 0 || text.length > 60) return;
          if (
            /view\s+(all\s+)?\d+\s+(comment|repl)/i.test(text) ||
            /^\d+\s+comments?$/i.test(text) ||
            /^see\s+(all|more)\s+comments?/i.test(text) ||
            /^view\s+previous\s+comments?/i.test(text) ||
            /コメント.{0,8}件.{0,8}(見る|表示)/.test(text) ||
            /^返信(を表示|を見る|\d+件)/.test(text) ||
            /^(\d+)件のコメント/.test(text)
          ) {
            a.classList.add(InstagramCleaner.COMMENT_VIEW_CLASS);
          }
        });

      // 3. コメントリスト UL（article スコープ・厳格条件 / ホームフィード用）
      document
        .querySelectorAll("article ul:not(." + InstagramCleaner.COMMENT_LIST_CLASS + ")")
        .forEach((ul) => {
          // 1-C1 最適化: `:scope > li` で直接 LI を取得し、Array.from + filter の中間配列を省略する。
          // 300ms ポーリングで毎回走るホットパスのため、配列アロケーション削減が GC プレッシャに効く。
          const items = ul.querySelectorAll(":scope > li");
          // li 数 1〜15 の範囲のみ受け付け（範囲外は別種の UL）
          if (items.length === 0 || items.length > 15) return;
          // 各 li 内にユーザープロフィールリンク（`/<username>/` 形式）があるかカウント
          let userLinkCount = 0;
          let allConfirmedComments = true;
          for (const li of items) {
            // 全項目がコメント固有 permalink を持つことが採用条件なので、満たさない項目が
            // 見つかった時点で結果（不採用）は確定する。残りの項目は走査しない。
            if (!isConfirmedCommentItem(li)) {
              allConfirmedComments = false;
              break;
            }
            const link = li.querySelector("a[href^='/']");
            const href = link?.getAttribute("href") ?? "";
            // `/<username>/` または `/<username>` の短い英数記号パスのみマッチ
            if (/^\/[\w.]{1,30}\/?($|\?)/.test(href)) {
              userLinkCount++;
            }
          }
          // 全項目にコメント固有 permalink があり、80% 以上が user link を持つ UL だけを扱う。
          // caption とコメントが同居する `_a9z6` は caption に permalink が無いため通らない。
          if (
            !ul.classList.contains("_a9z6") &&
            allConfirmedComments &&
            userLinkCount / items.length >= 0.8
          ) {
            ul.classList.add(InstagramCleaner.COMMENT_LIST_CLASS);
          }
        });

      // 4. コメントリストコンテナ（投稿詳細ページ /p/, /reel/, /tv/ + モーダル表示 — UL/DIV 両対応）
      //    `<article>` が無い投稿詳細ページに加え、フィード/プロフィールから投稿クリックで
      //    開く `[role="dialog"]` モーダル表示も対象。コメントは `<ul class="_a9z6">` (子は <div>) や
      //    `<div>` 直下に並ぶ（投稿によって異なるレイアウト）。安全策として下記ガードで誤マッチを防ぐ:
      //      - 同じ root にコメント入力 textarea が存在、または投稿 URL と全コメントが一致する公開詳細
      //      - スコープをモーダル、または投稿詳細 URL の `main[role="main"]` に限定
      //    （`closest("article")` ガードは入れない — モーダル投稿は `<dialog>` 内の `<article>` で
      //     wrap されており、article ガードを入れると modal も skip されてしまうため。3. の UL
      //     ロジックと重複マーク発生時は同じ class を 2 回 add するだけで CSS 効果は同じ。）
      //    判定条件（複合 structural gate）:
      //      - 直系子が 2〜50 個
      //      - 全ての子の全 `<time>` がコメント固有 permalink 内にある
      //      - 70% 以上の子が `/<username>/` 形式のリンクを含む
      //      - **異なる username が 2 種類以上**（公開詳細では各項目のコメント ID が全て異なる）
      const commentInputSelector =
        'textarea[aria-label*="comment" i], textarea[aria-label*="コメント"], textarea[placeholder*="comment" i], textarea[placeholder*="コメント"]';
      const firstDialog = document.querySelector('[role="dialog"]');
      // 先頭が登録案内でも、後続の投稿モーダルにコメント入力があればそちらを優先する。
      const dialog = firstDialog?.querySelector(commentInputSelector) ? firstDialog :
        Array.from(document.querySelectorAll('[role="dialog"]')).find((candidate) => candidate.querySelector(commentInputSelector));
      const dialogCommentInput = dialog?.querySelector(commentInputSelector);
      const detailPath = location.pathname.match(/^\/(?:[\w.]{1,30}\/)?(?:p|reels?|tv)\/([\w-]+)\/?$/i);
      const isDetailPath = detailPath || /^\/(?:p|reels?|tv)\/[^/]+(?:\/|$)/i.test(location.pathname);
      // 登録促進など投稿と無関係の dialog は、背後にある公開詳細の検出を遮らない。
      const detectionRoot = dialogCommentInput ? dialog : (isDetailPath ? document.querySelector('main[role="main"]') : null);
      const hasCommentInput = dialogCommentInput || detectionRoot?.querySelector(commentInputSelector);
      const publicShortcode = !dialogCommentInput && !hasCommentInput ? detailPath?.[1] : null;
      if (detectionRoot && (hasCommentInput || publicShortcode)) {
        const candidateSelector =
          "ul:not(." + InstagramCleaner.COMMENT_LIST_CLASS + "), div:not(." + InstagramCleaner.COMMENT_LIST_CLASS + ")";
        const matches = [];
        detectionRoot.querySelectorAll(candidateSelector).forEach((container) => {
          const children = container.children;
          const len = children.length;
          if (len < 2 || len > 50) return;
          // `_a9z6` は caption とコメントの混在リスト。その祖先と article を内包する wrapper も対象外。
          if (container.classList.contains("_a9z6")) return;
          let userLinkCount = 0;
          let confirmedCommentCount = 0;
          let loaderCount = 0;
          let allChildrenAccounted = true;
          const handles = new Set();
          const publicCommentIds = new Set();
          for (const child of children) {
            if (publicShortcode && isEmptyCommentLoader(child)) {
              loaderCount++;
              continue;
            }
            const link = child.querySelector("a[href^='/']");
            const href = link?.getAttribute("href") ?? "";
            const m = href.match(/^\/([\w.]{1,30})\/?($|\?)/);
            if (m) {
              userLinkCount++;
              handles.add(m[1]);
            }
            let confirmed = false;
            if (publicShortcode) {
              const commentId = getPublicCommentId(child, publicShortcode);
              if (commentId !== null) {
                confirmed = true;
                publicCommentIds.add(commentId);
              }
            } else {
              confirmed = isConfirmedCommentItem(child);
            }
            if (!confirmed) {
              // 採用条件は「全ての子がコメント（公開詳細では空の loading 専用子を含む）」なので、
              // そうでない子が見つかった時点で不採用が確定する。残りの子と、部分木全体を探す
              // 下の除外判定は省く（候補 div は大量にあり、大半は最初の子で落ちる）。
              allChildrenAccounted = false;
              break;
            }
            confirmedCommentCount++;
          }
          if (!allChildrenAccounted) return;
          // 公開詳細では空の loading 専用子だけを除外し、コメント自体は最低 2 件必要。
          // 全コメントが comment permalink time + 70% 以上 user link。
          // 公開詳細は各直系項目を別コメント ID で裏付け、他の経路は handle 2 種類以上を維持する。
          // （誤マッチ防止: タグ付けユーザーパネル / liked_by 行 / 単一ユーザー繰り返し UI を除外）
          if (
            confirmedCommentCount >= 2 &&
            confirmedCommentCount + loaderCount === len &&
            userLinkCount / (len - loaderCount) >= 0.7 &&
            (publicShortcode ? publicCommentIds.size === confirmedCommentCount : handles.size >= 2)
          ) {
            // 投稿本文を含む `_a9z6`・article・既にマーク済みのコメントリストを内包する wrapper は対象外。
            // 部分木の検索は高価なので、子の条件を全て満たした候補にだけ行う。
            if (
              container.querySelector("._a9z6") ||
              container.querySelector("article") ||
              container.querySelector("." + InstagramCleaner.COMMENT_LIST_CLASS)
            ) return;
            matches.push(container);
          }
        });
        // 外側 wrapper と内側コメントリストが共に条件を満たす場合、caption 等を巻き込まない最内だけを隠す。
        for (const container of matches) {
          if (matches.some((other) => other !== container && container.contains(other))) continue;
          container.classList.add(InstagramCleaner.COMMENT_LIST_CLASS);
          if (publicShortcode) publicCommentContainers.add(container);
        }
      }
    } catch {
      // 一部 SubFrame で querySelector が例外を投げるケースをサイレントスキップ
    }
  }

  // 数値ボタンごとに「最後に判定した textContent」を持つ。DOM に印を増やさず、ボタンが破棄されれば
  // 自動的に解放されるよう WeakMap にする。
  const counterButtonText = new WeakMap();

  /**
   * 「数値表示」要素にマーカークラス `__cpa-ig-hide-counter` を付ける（CSS 側で `display:none`）。
   *
   * 対象 (2 系統):
   *   1. **フィード `<article>` 内の `<button>`** — いいね数 / 再生回数等。
   *      `^\d` 先頭の純粋な数値テキスト（カンマ・小数点・空白 + 末尾単位 k/M/万/億/千）のみ対象。
   *      「$5」「いいね 1234」等の記号 / ラベル混在ボタンは対象外。
   *   2. **プロフィールヘッダの `<a>` / `<span>`** — 「投稿XXX件」「フォロワーXXX人」「フォロー中XXX人」
   *      および英語版 "N posts" / "N followers" / "N following"。
   *      Instagram が `<a>` の href を空にしたため CSS attribute セレクタが効かず、
   *      テキストパターン + `<header>` スコープで識別する。
   *
   * 安全策:
   *   - スコープを `<article>` または `<header>` 配下に限定して誤マッチを抑制
   *   - `<span>` は直系子 ≤1 に限定して wrapper span を除外
   *   - テキスト長 ≤30 文字に限定
   *   - (1) は文字列が変わっていない確認済みボタンの再判定を省き、(2) は処理済みを `:not()` で除外して
   *     300ms 再走査コストを抑える
   */
  function markCounterButtons() {
    try {
      // (1) フィード `<article>` 内の数値ボタン（いいね数 / 再生回数等）
      // 数値は hydration や更新で後から入る・変わるため、最初に確認した文字列で判定を固定しない。
      // 確認済みの印（VANITY_CHECKED_CLASS）と、確認時の文字列（WeakMap）が両方一致するボタンだけ
      // 再判定を省く。印はマーカー撤去（cleanupMarkers）で外れるので、ON し直せば再判定される。
      // 判定結果は現在の文字列に追従させ、数値でなくなったボタンは隠さない状態へ戻す。
      document
        .querySelectorAll("article button")
        .forEach((btn) => {
          const raw = btn.textContent ?? "";
          if (counterButtonText.get(btn) === raw &&
              btn.classList.contains(InstagramCleaner.VANITY_CHECKED_CLASS)) return;
          counterButtonText.set(btn, raw);
          btn.classList.add(InstagramCleaner.VANITY_CHECKED_CLASS);
          const text = raw.trim();
          // 純粋な数値表現（カンマ・小数点・空白 + 末尾の単位）にマッチするか
          // 例: "1,234" / "567" / "1.2k" / "10万" / "5 億"
          const isCounter = !!text && text.length <= 30 &&
            /^\d[\d,.\s]*(?:k|m|b|億|万|千|t)?$/i.test(text);
          if (isCounter) btn.classList.add(InstagramCleaner.VANITY_HIDE_CLASS);
          else btn.classList.remove(InstagramCleaner.VANITY_HIDE_CLASS);
        });

      // (2) プロフィールヘッダの「投稿XXX件」「フォロワーXXX人」「フォロー中XXX人」
      // Instagram は最近 `<a>` の href 属性を空にしたため CSS の attribute セレクタが効かず、
      // テキストパターンで識別する必要がある。`<header>` スコープ限定で誤マッチを避ける。
      // 例: "フォロワー7億人" / "フォロー中175人" / "1.2M followers" / "175 following" / "投稿8425件" / "8,425 posts"
      const headerEl = document.querySelector("header");
      if (headerEl) {
        const prefixRe = /^(?:フォロワー|フォロー中|フォロー|投稿|followers?|following|posts?)[\s・]*[\d,.]/i;
        const suffixRe = /^[\d,.\s]+(?:k|m|b|億|万|千)?\s*(?:件|人|followers?|following|posts?)$/i;
        const isCounterText = (t) => prefixRe.test(t) || suffixRe.test(t);

        // <a>: フォロワー / フォロー中ナビゲーションリンク（href 空）
        headerEl
          .querySelectorAll("a:not(." + InstagramCleaner.VANITY_HIDE_CLASS + ")")
          .forEach((a) => {
            const text = (a.textContent ?? "").trim();
            if (!text || text.length > 30) return;
            if (isCounterText(text)) {
              a.classList.add(InstagramCleaner.VANITY_HIDE_CLASS);
            }
          });

        // <span>: 投稿件数のような静的テキスト。
        // 直系子要素 ≤1 に限定して wrapper span を除外（textContent はネストしても拾えるため）。
        headerEl
          .querySelectorAll("span:not(." + InstagramCleaner.VANITY_HIDE_CLASS + ")")
          .forEach((s) => {
            if (s.children.length > 1) return;
            const text = (s.textContent ?? "").trim();
            if (!text || text.length > 30) return;
            if (isCounterText(text)) {
              s.classList.add(InstagramCleaner.VANITY_HIDE_CLASS);
            }
          });
      }
    } catch {}
  }


  // ---------- URL リダイレクト ----------
  // SPA の history pushState を毎度フックすると壊れやすいため、シンプルに 300ms ポーリング。
  function startUrlGuard() {
    if (urlGuardTimer !== null) return;
    checkUrlRedirect();
    if (!active) return;
    urlGuardTimer = setInterval(checkUrlRedirect, 300);
  }

  function stopUrlGuard() {
    if (urlGuardTimer === null) return;
    clearInterval(urlGuardTimer);
    urlGuardTimer = null;
  }

  function checkUrlRedirect() {
    // zombie guard (/rere レビュー B1-D3 / D-4 横展開 PATTERN SYNC):
    // 通常は dirty sweep / fallback が zombie 検知して stopUrlGuard を呼ぶが、
    // urlGuardTimer 単独経路で発火する race を塞ぐ保険として独立ガードを置く。
    if (!chrome.runtime?.id) {
      deactivateOrphan();
      return;
    }
    if (!active) return;
    // P2-#18: タブが非表示のときはリダイレクトをスキップ。Battery Saver / Background Throttling で
    // setInterval 間隔が伸びる環境でもバックグラウンドの不要な location.assign を抑える。
    // visibility 復帰時は visibilitychange リスナーで即時再評価する。
    if (document.hidden) return;
    const path = location.pathname;
    // ⚠️ MUST SYNC with `src/content/instagram-early.js` の REELS_RE / EXPLORE_RE / STORIES_RE:
    // document_start と document_idle の両経路で同じ URL 判定（InstagramCleaner.redirectFeatureForPath）をする。
    const feature = InstagramCleaner.redirectFeatureForPath(path);
    if (!feature || !f(feature)) return;
    // 「今回だけ開く」で許可された間は、その機能のリダイレクトを行わない（ループ防止）。
    if (InstagramCleaner.isRedirectAllowed(readSession(InstagramCleaner.REDIRECT_ALLOW_KEY), feature, Date.now())) return;
    // 着地後に理由を通知するため、飛ばす直前に機能名と元のパスだけを保存する。
    writeSession(
      InstagramCleaner.REDIRECT_FLAG_KEY,
      InstagramCleaner.buildRedirectFlag(feature, path, Date.now())
    );
    // instagram-early.js (document_start redirect) と同じく `replace` を使う。
    // `assign` だと history に残り、ユーザーが「戻る」ボタンで Reels に戻った瞬間に
    // Instagram の重い React bundle が再 freeze する経路がある (/rere レビュー B1-D2 指摘)。
    try {
      window.location.replace("/");
    } catch {
      window.location.href = "/";
    }
  }

  // ---------- リダイレクト通知 ----------
  /** 通知を撤去しタイマーを止める（挿入 DOM を残さない）。 */
  function removeRedirectNotice() {
    if (noticeTimer !== null) {
      clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    if (noticeEl) {
      try { noticeEl.remove(); } catch {}
      noticeEl = null;
    }
    noticeFeature = null;
  }

  function restartNoticeTimer() {
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(removeRedirectNotice, NOTICE_AUTO_CLOSE_MS);
  }

  /** 設定変更のたびに呼ぶ。無効なら撤去し、有効で未表示ならホーム着地後の通知を 1 回だけ出す。 */
  function syncRedirectNotice() {
    if (!active || !chrome.runtime?.id || (noticeFeature && !f(noticeFeature))) {
      removeRedirectNotice();
      return;
    }
    if (noticeEl || !document.body) return;
    // リダイレクト対象のページ自体（許可中など）には出さない。
    if (InstagramCleaner.redirectFeatureForPath(location.pathname)) return;
    const flag = InstagramCleaner.parseRedirectFlag(readSession(InstagramCleaner.REDIRECT_FLAG_KEY), Date.now());
    if (!flag || !f(flag.feature)) return;
    removeSession(InstagramCleaner.REDIRECT_FLAG_KEY);
    showRedirectNotice(flag.feature, flag.path);
  }

  function showRedirectNotice(feature, path) {
    const names = {
      reels: msg("instagramRedirectNameReels", "Reels"),
      explore: msg("instagramRedirectNameExplore", "Explore"),
      storiesAll: msg("instagramRedirectNameStories", "Stories"),
    };
    const name = names[feature];
    const root = document.createElement("div");
    root.className = NOTICE_CLASS;
    const status = document.createElement("div");
    status.setAttribute("role", "status");
    status.className = NOTICE_CLASS + "-text";
    status.textContent = msg("instagramRedirectNotice", `Vuora kept ${name} from opening`, name);
    const open = document.createElement("button");
    open.setAttribute("type", "button");
    open.className = NOTICE_CLASS + "-btn";
    open.textContent = msg("instagramRedirectOpenOnce", "Open this time");
    open.addEventListener("click", () => {
      writeSession(
        InstagramCleaner.REDIRECT_ALLOW_KEY,
        InstagramCleaner.addRedirectAllow(readSession(InstagramCleaner.REDIRECT_ALLOW_KEY), feature, Date.now())
      );
      removeRedirectNotice();
      try { window.location.assign(path); } catch {}
    });
    const close = document.createElement("button");
    close.setAttribute("type", "button");
    close.className = NOTICE_CLASS + "-btn";
    close.textContent = msg("instagramRedirectDismiss", "Close");
    close.addEventListener("click", removeRedirectNotice);
    // ホバー・フォーカス中は自動で閉じない。
    root.addEventListener("mouseenter", () => { if (noticeTimer !== null) { clearTimeout(noticeTimer); noticeTimer = null; } });
    root.addEventListener("focusin", () => { if (noticeTimer !== null) { clearTimeout(noticeTimer); noticeTimer = null; } });
    root.addEventListener("mouseleave", restartNoticeTimer);
    root.addEventListener("focusout", restartNoticeTimer);
    root.append(status, open, close);
    // ホストの React が再描画で消さないよう body 直下に置く。
    document.body.append(root);
    noticeEl = root;
    noticeFeature = feature;
    restartNoticeTimer();
  }

  window.addEventListener("pagehide", removeRedirectNotice);

  // 非表示タブから復帰したら URL と dirty DOM を即時再評価する。
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && active) {
      checkUrlRedirect();
      markDomSweepDirty();
    }
  });

  // ---------- 機能 OFF 時の cleanup ----------
  function deactivateOrphan() {
    active = false;
    features = InstagramCleaner.mergeFeatures({});
    onSettingsChanged();
  }

  function cleanupMarkers() {
    try {
      const markerClasses = [
        InstagramCleaner.ARTICLE_VIDEO_CLASS,
        InstagramCleaner.VANITY_HIDE_CLASS,
        InstagramCleaner.VANITY_CHECKED_CLASS,
        InstagramCleaner.COMMENT_INPUT_CLASS,
        InstagramCleaner.COMMENT_VIEW_CLASS,
        InstagramCleaner.COMMENT_LIST_CLASS,
        InstagramCleaner.MSG_BADGE_CLASS,
      ];
      // P3-#25: 5 回の document.querySelectorAll を `:is(...)` で 1 回に統合。
      // 1 要素が複数マーカーを持つ可能性は低いが、念のため for ループで全クラスを試行する。
      const selector = ":is(" + markerClasses.map((c) => "." + c).join(",") + ")";
      document.querySelectorAll(selector).forEach((el) => {
        for (const cls of markerClasses) {
          el.classList.remove(cls);
        }
      });
    } catch {}
    // body class は applyBodyClasses で外し済み（active=false で全 false 扱い）
  }
})();
