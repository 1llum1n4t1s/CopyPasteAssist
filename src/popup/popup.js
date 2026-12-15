"use strict";

/**
 * Popup ロジック。
 *
 * 責務:
 *   - chrome.storage.local から現在の設定を復元し、UI 要素にバインド
 *   - 各 input の変更を都度 background に APPLY_SETTINGS で送信
 *   - SearchFixer / InstagramCleaner / TikTokCleaner / XCleaner の機能トグルと select は
 *     actions.js の FEATURES 配列から動的生成
 *     （個別機能数は actions.js を単一情報源とし、ここでは数値をハードコードしない）
 *   - 音量ブースターはマスタートグル付き。マスター OFF / マスター ON かつスライダー 100% かつ
 *     全サブトグル OFF かつミュート OFF のとき AudioContext を解放、
 *     それ以外の状態で増幅処理を起動する
 *   - カラーピッカータブは EyeDropper API で画面色を採取し、履歴 / format chips / コピー先制御を提供。
 *     HEX / RGB / HSL の 3 欄は編集可能で、外から拾ってきたカラーコードを貼り付けると
 *     即プレビュー（storage には書かない）、Enter で履歴へ保存する。
 *     「色を調整」（鮮やかさ×明るさの 2D エリア + 色あいスライダー）で貼り付けた色を
 *     そのまま微調整でき、こちらも保存は明示ボタン（この色を履歴に保存）でのみ行う
 *
 * ローカライズ:
 *   - 全 UI 文字列は `_locales/<9 言語>/messages.json` から `chrome.i18n.getMessage` 経由で取得する
 *     （ヘッダーの言語選択で切り替えた場合は `Localizer` が選んだ言語の文言を優先する）
 *   - 静的テキストは popup.html の `data-i18n` / `data-i18n-attr` 属性で指定し、
 *     Localizer.localizeDocument() が DOMContentLoaded で一括適用する
 *   - 動的テキスト（status / picker note / pill 等）は i18n() ヘルパー経由
 *   - ブラウザ UI 言語に合う言語、無ければ英語にフォールバック
 *     （manifest.json の `default_locale: "en"` で実現）
 */

/**
 * /rere F-001 silent failure 可視化ヘルパー (Category A / B):
 *   - `logStorageError(context)`: `chrome.storage.local.set/.remove` の reject 時に console.warn
 *     で診断情報を出す。silent skip だと quota exceeded / browser policy で書き込み拒否時に
 *     ユーザー設定が永久損失するので、最低限の可視化を提供する。
 *   - `logVolumeError(context)`: `pushVolumeNow` reject 時に console.warn。SW dead / offscreen 失敗
 *     / EME ホスト判定ミス等で「音量が変わらない」現象が完全 silent になるのを防ぐ。
 * どちらも呼び出し側が context (どのトグル / どのスライダー由来か) を渡すので原因追跡可能。
 * `console.debug` ではなく `console.warn` を使う理由: ユーザーが devtools で開いたとき
 * 必ず見える優先度にしておく (storage 書き込み失敗は実害が大きいため)。
 * 例外オブジェクトに message 属性が無い (string で throw 等) ケースでも安全に出力できるよう
 * 三項分岐で表示する。
 */
function createErrorLogger(failure) {
  return (context) => (err) => {
    const msg = err && err.message ? err.message : String(err);
    console.warn(`[WebViewingAssist popup] ${failure} (${context}): ${msg}`);
  };
}

const logStorageError = createErrorLogger("storage write failed");
const logVolumeError = createErrorLogger("volume apply failed");

/**
 * `chrome.i18n.getMessage(key, substitutions)` の薄いラッパ。
 * - test 環境（Node）等で chrome global が無いケースでも throw しない
 * - キーが messages.json に無いと空文字を返すので、呼び出し側で fallback を持っても良い
 */
function i18n(key, ...substitutions) {
  if (!key) return "";
  if (typeof chrome === "undefined" || !chrome.i18n || !chrome.i18n.getMessage) return "";
  if (substitutions.length === 0) return chrome.i18n.getMessage(key) || "";
  return chrome.i18n.getMessage(key, substitutions) || "";
}

/**
 * popup.html のアイコンスプライト（`<symbol id="ic-*">`）を参照する `<svg>` を組み立てる。
 *
 * 絵文字を使わないのは、OS ごとに絵柄・彩度・線の太さが変わり、金と葡萄酒の配色に対して
 * 質感が揃わないため。線画は currentColor を継ぐので、テーマ切替にもそのまま追従する。
 * SVG 要素は namespace 付きで作る必要があるため createElementNS を使う（createElement だと
 * HTML 要素として作られて描画されない）。
 *
 * @param {string} iconId スプライトの symbol id から `ic-` を除いた部分（例 "compass"）
 * @param {string} className 付与するクラス（"ic" は呼び出し側で含めること）
 */
function createIcon(iconId, className) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `#ic-${iconId}`);
  svg.appendChild(use);
  return svg;
}

/**
 * カテゴリ id（例 "video_filter"）を category メッセージキー（例 "categoryVideoFilter"）に変換する。
 * actions.js の CATEGORIES の id と messages.json のキー命名規則を機械的に対応付ける。
 */
function categoryMessageKey(categoryId) {
  if (typeof categoryId !== "string" || !categoryId) return "";
  const camel = categoryId
    .split("_")
    .filter(Boolean)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join("");
  return `category${camel}`;
}

// tabCapture → offscreen 経路 (Chrome) が使えるかの判定。Chrome では chrome.offscreen /
// chrome.tabCapture が存在し、Firefox MV3 では両方とも未定義 (2026 時点)。
// /rere B1-001 修正: background.js L12 と非対称だった (popup は chrome.offscreen のみ判定)。
// 将来 Firefox が offscreen だけ実装し tabCapture を未実装で出した場合の不整合を避けるため
// 両者の判定を揃えて tabCapture も検査する。
const HAS_VOLUME_BOOSTER =
  typeof chrome !== "undefined" &&
  typeof chrome.offscreen !== "undefined" &&
  typeof chrome.tabCapture !== "undefined";

// Gecko (Firefox) 判定: 拡張機能 URL スキームで判定する (moz-extension:// = Gecko)。
// typeof browser 判定は Chrome 137+ が extension context に browser namespace を露出するため
// 判別子にならない。chrome スタブ環境など getURL が無い場合も
// catch → false になり、Firefox 専用注記が Chrome ストア素材に写り込まない。
const IS_GECKO_EXTENSION = (() => {
  try {
    return chrome.runtime.getURL("").startsWith("moz-extension://");
  } catch {
    return false;
  }
})();

// Firefox (tabCapture / offscreen 未対応) では MES (MediaElementSource) 経路で音量ブースターを
// 提供する。popup は音量関連キーの storage 書き込みだけを行い、全タブに注入された
// volume-booster-mes.js (manifest.firefox.json 専用 content script) が storage.onChanged で
// 自動適用する。VOLUME_BOOSTER_SET_GAIN メッセージ送信・active tab 判定は不要。
const VOLUME_BOOSTER_VIA_MES = IS_GECKO_EXTENSION && !HAS_VOLUME_BOOSTER;

/**
 * <html lang> を UI 言語に追従させる（フォントフォールバック・スクリーンリーダー・問い合わせ部品用）。
 *
 * 問い合わせ・評価の部品（kagayoi-support-footer.js）は module script で、DOMContentLoaded より
 * 前に最寄りの `[lang]` から表示言語を決めて描画する。DOMContentLoaded 内で lang を切り替えると
 * 英語環境でも部品が日本語のまま表示されるため、classic script の読込時（module より前）に実行する。
 */
// 共通モジュールが localStorage の控え（cpaUiLanguage）→ getUILanguage の順で <html lang> を同期的に合わせる。
Localizer.applyDocumentLang();

document.addEventListener("DOMContentLoaded", async () => {
  // Firefox 版 (MES 経路): オーディオセクションは表示したまま、MES 経路の制約
  // (DRM 保護動画では動作しない) を注記する。Chrome では注記を隠したまま (hidden 属性)。
  if (VOLUME_BOOSTER_VIA_MES) {
    const $mesNote = document.getElementById("volumeMesNote");
    if ($mesNote) $mesNote.hidden = false;
  }

  // ----- ローカライズ: 静的テキストを最初に置換し、英語環境での FOUT を最小化 -----
  // <html lang> は classic script の読込時（DOMContentLoaded 登録の直前の即時関数）に
  // 設定済み。ここでは静的テキストの置換だけを行う。
  // 選択した表示言語（storage）の読み込みを待ってから、文言を置き換える。
  try { await Localizer.ready; } catch { /* 標準の言語で続ける */ }
  // 更新後に辞書が古い版のままなら、ここで作り直してから描画する（選んだ言語と標準の言語を混ぜない）。
  await Localizer.ensureFresh();
  Localizer.localizeDocument();
  // 言語選択はヘッダーの <select id="uiLanguage">。選んだ言語を storage に保存し、ポップアップを再読み込みして反映する。
  Localizer.mountLanguageSelect(document.getElementById("uiLanguage"));

  // ----- 観測性: 拡張バージョンを footer に表示 (I-7) -----
  // サポート対応時の「バージョンを教えてください」コストを削るため、popup を開けば常時見える形で提示。
  // chrome.runtime.getManifest() は同期 API なので非同期処理を待たずに即時反映できる。
  try {
    const $extVersion = document.getElementById("extVersion");
    if ($extVersion) {
      const manifest = chrome.runtime.getManifest();
      $extVersion.textContent = `v${manifest.version}`;
    }
  } catch {
    // manifest 読み取り失敗時はサイレント（version 表示は観測性向上で機能要件ではない）。
  }

  // ----- 要素参照 -----
  const $searchFixerToggle = document.getElementById("searchFixerToggle");
  const $amazonDeliveryToggle = document.getElementById("amazonDeliveryToggle");
  const $amazonRankingJumpToggle = document.getElementById("amazonRankingJumpToggle");
  const $amazonMerchantInfoToggle = document.getElementById("amazonMerchantInfoToggle");
  const $volumeBoosterToggle = document.getElementById("volumeBoosterToggle");
  const $volumeRow = document.getElementById("volumeRow");
  const $volumeOffNote = document.getElementById("volumeOffNote");
  const $volumeSlider = document.getElementById("volumeSlider");
  const $volumeValue = document.getElementById("volumeValue");
  const $volumeResetBtn = document.getElementById("volumeResetBtn");
  const $volumeHint = document.getElementById("volumeHint");
  const $volumeAntiClipToggle = document.getElementById("volumeAntiClipToggle");
  const $volumeNightModeToggle = document.getElementById("volumeNightModeToggle");
  const $volumeBassCutToggle = document.getElementById("volumeBassCutToggle");
  const $volumeEqToggle = document.getElementById("volumeEqToggle");
  const $volumeEqPreset = document.getElementById("volumeEqPreset");
  const $volumeEqSliders = document.getElementById("volumeEqSliders");
  const $volumeEqPanel = document.getElementById("volumeEqPanel");
  // イコライザの状態（復元時に stored から代入、buildEqUi で UI を生成）
  let eqGains = VolumeBooster.clampEqGains([]);
  let eqPreamp = VolumeBooster.EQ_PREAMP_DEFAULT;
  let eqPreset = VolumeBooster.EQ_PRESET_DEFAULT;
  const eqBandSliders = [];
  /** EQ スライダー → 数値表示 output の対応。 */
  const eqValueOutputs = new Map();
  let eqPreampSlider = null;
  const $volumeDownBtn = document.getElementById("volumeDownBtn");
  const $volumeUpBtn = document.getElementById("volumeUpBtn");
  const $volumeMuteBtn = document.getElementById("volumeMuteBtn");
  const $volumeMuteIcon = $volumeMuteBtn?.querySelector(".volume-mute-icon");
  const $featureCategories = document.getElementById("featureCategories");
  const $searchFixerPill = document.getElementById("searchFixerPill");
  // $gridItemsSelect は buildFeatureCategories で menu_ui カテゴリ先頭に動的挿入されるため、
  // ここでは取得せず、buildFeatureCategories の後で参照する。
  const $videoGammaToggle = document.getElementById("videoGammaToggle");
  const $videoGammaRow = document.getElementById("videoGammaRow");
  const $videoGammaSlider = document.getElementById("videoGammaSlider");
  const $videoGammaValueLabel = document.getElementById("videoGammaValueLabel");
  const $videoGammaResetBtn = document.getElementById("videoGammaResetBtn");
  const $videoRotateRow = document.getElementById("videoRotateRow");
  const $videoFillToggle = document.getElementById("videoFillToggle");
  const $videoFillRow = document.getElementById("videoFillRow");
  const $videoFillModeSegment = document.getElementById("videoFillModeSegment");
  const $videoFillTargetSelect = document.getElementById("videoFillTargetSelect");
  const $videoCropToggle = document.getElementById("videoCropToggle");
  const $videoToolsToggle = document.getElementById("videoToolsToggle");
  const $loupeToggle = document.getElementById("loupeToggle");
  const $loupeRow = document.getElementById("loupeRow");
  const $loupeZoomSegment = document.getElementById("loupeZoomSegment");
  const $loupeZoomValue = document.getElementById("loupeZoomValue");
  const $loupeSizeSlider = document.getElementById("loupeSizeSlider");
  const $loupeSizeValue = document.getElementById("loupeSizeValue");
  const $instagramCleanerToggle = document.getElementById("instagramCleanerToggle");
  const $igFeatureCategories = document.getElementById("igFeatureCategories");
  const $instagramCleanerPill = document.getElementById("instagramCleanerPill");
  const $tiktokCleanerToggle = document.getElementById("tiktokCleanerToggle");
  const $ttFeatureCategories = document.getElementById("ttFeatureCategories");
  const $tiktokCleanerPill = document.getElementById("tiktokCleanerPill");
  const $xCleanerToggle = document.getElementById("xCleanerToggle");
  const $xFeatureCategories = document.getElementById("xFeatureCategories");
  const $xCleanerPill = document.getElementById("xCleanerPill");
  const $amazonPill = document.getElementById("amazonPill");
  const $status = document.getElementById("statusMsg");

  // ----- ローカル状態 -----
  let statusTimer = null;
  let applySeq = 0;
  let applyErrorSeq = 0;
  const settingOperations = new Map();
  const pendingSettingsOperations = new Set();
  const settingNotifications = new Map();
  const wikipediaAppearanceSetters = new Map();
  /** @type {Map<string, HTMLInputElement>} */
  const featureInputs = new Map();
  /** @type {Map<string, HTMLInputElement>} Instagram クリーナーの個別機能入力 */
  const igFeatureInputs = new Map();
  /** @type {Map<string, HTMLInputElement>} TikTok クリーナーの個別機能入力 */
  const ttFeatureInputs = new Map();
  /** @type {Map<string, HTMLInputElement>} X クリーナーの個別機能入力 */
  const xFeatureInputs = new Map();
  /**
   * 親が ON のとき、実装上その効果に含まれる子機能。親の CSS（x-cleaner.css）が右ペイン全体を消すので、
   * トレンド・おすすめユーザーだけを消す設定は何も変えない。載せるのは実装で包含を確かめたものだけ
   * （プレミアム勧誘は左ナビの項目も消すので親に含まれず、載せない）。
   */
  const X_FEATURE_DEPENDENCIES = Object.freeze([
    Object.freeze({ parent: "hideRightPane", children: Object.freeze(["hideTrends", "hideWhoToFollow"]) }),
  ]);
  /** @type {Map<string, HTMLElement>} 子機能 key → 「親に含まれる」旨の 1 行 */
  const xDependencyNotes = new Map();
  /**
   * Instagram: 「ストーリーを開こうとするとホームへ戻す」(storiesAll) の CSS がホームのストーリー並び (stories) も隠すので、
   * storiesAll が ON の間 stories は何も変えない。TikTok のコメント欄 / おすすめのアカウントは互いに右パネルを
   * まとめて隠す相互の包含で、子を無効にすると両方 ON のとき両方が操作不能になるため、依存注記は付けず説明文で示す。
   */
  const IG_FEATURE_DEPENDENCIES = Object.freeze([
    Object.freeze({ parent: "storiesAll", children: Object.freeze(["stories"]) }),
  ]);
  /** @type {Map<string, HTMLElement>} Instagram の子機能 key → 「親に含まれる」旨の 1 行 */
  const igDependencyNotes = new Map();
  /** 動画黒帯除去の表示モード（"zoom" | "stretch"）。モードセグメントのクリックで更新。 */
  let videoFillMode = VideoFill.DEFAULT_MODE;
  /** @type {Array<{key: string, name: string}>} 検索結果チャンネルブロックリスト（channelBlocklist 管理 UI 用）。
   *  background の保存キュー経由（APPLY_SETTINGS 非経由）。登録は検索結果ページの 🚫 ボタン、
   *  popup では一覧表示 + 個別解除のみ提供する。 */
  let blockedChannels = [];
  let blockedChannelsRevision = 0;
  let blockedChannelsRequestSequence = 0;
  let blockedChannelsAppliedSequence = 0;
  /** NG ワードの保存済みの値と、入力欄を最後に保存値と揃えたときの本文（未編集の判定に使う）。 */
  let savedNgWords = [];
  let ngWordsBaseText = "";
  let ngWordsRevision = 0;
  let ngWordsSaving = false;
  /** @type {Map<string, (subId: string) => void>} 親タブ id → 保存済みサブタブ id を選び直す関数。
   *  サブタブ DOM の構築は storage 取得より先に走るため、復元は storage 読み込み後に
   *  このレジストリ経由で行う（見つからない id は無視して先頭のままにする）。 */
  const subTabSelectors = new Map();
  /** @type {Record<string, string>} 最後に開いていたサブタブ（親タブ id → サブタブ id）。
   *  POPUP_LAST_TAB と同じ background の保存キュー経由（APPLY_SETTINGS 非経由）。 */
  let lastSubTabs = {};
  /** YouTube の開閉できるカテゴリ見出しに出す「ON 数 / 全数」を更新する関数（build 後に設定される）。 */
  let refreshYoutubeCategoryCounts = null;
  let refreshInstagramCategoryCounts = null;
  // カテゴリ一覧の稼働表示は、タブ表（TAB_REGISTRY）が作られるまで更新しない。
  let categoryStatusReady = false;

  buildFeatureCategories();
  // menu_ui カテゴリ先頭に挿入された gridItemsSelect を以降の処理で参照する。
  // _buildAccordionCategories が cat.id === "menu_ui" のとき _buildGridItemsRow で生成する。
  const $gridItemsSelect = document.getElementById("gridItemsSelect");
  buildGridSelect();
  buildVideoFillTargetSelect();
  buildInstagramFeatureCategories();
  buildTikTokFeatureCategories();
  buildXFeatureCategories();

  // ----- 現在状態を復元 -----
  // 3-C4 最適化: アシスト系 + カラーピッカー系の storage key を 1 回の get で並列取得し、
  // popup 起動時の直列 RTT (旧: 2 回 await) を 1 回に削減する。
  // P0-#3: INSTALL_SENTINEL も同じ get に乗せて storage 破損 / リセットを検知する。
  // 開いているタブの問い合わせは storage 取得と並行して 1 回だけ行い、
  // 音量の自動 push に使う。
  const activeTabPromise = getActiveHttpTab();
  const stored = await chrome.storage.local.get([
    StorageKeys.SETTINGS_SYNC_APPLIED,
    StorageKeys.SEARCH_FIXER_ENABLED,
    StorageKeys.SEARCH_FIXER_FEATURES,
    StorageKeys.YOUTUBE_PLAYER_SETTINGS,
    StorageKeys.SEARCH_FIXER_GRID_ITEMS,
    StorageKeys.SEARCH_FIXER_BLOCKED_CHANNELS,
    StorageKeys.SEARCH_FIXER_NG_WORDS,
    StorageKeys.AMAZON_DELIVERY_TOTAL_ENABLED,
    StorageKeys.AMAZON_RANKING_JUMP_ENABLED,
    StorageKeys.AMAZON_MERCHANT_INFO_ENABLED,
    StorageKeys.INSTAGRAM_CLEANER_ENABLED,
    StorageKeys.INSTAGRAM_CLEANER_FEATURES,
    StorageKeys.TIKTOK_CLEANER_ENABLED,
    StorageKeys.TIKTOK_CLEANER_FEATURES,
    StorageKeys.WIKIPEDIA_ENABLED,
    StorageKeys.WIKIPEDIA_FEATURES,
    StorageKeys.WIKIPEDIA_APPEARANCE,
    StorageKeys.X_CLEANER_ENABLED,
    StorageKeys.X_CLEANER_FEATURES,
    StorageKeys.VOLUME_BOOSTER_ENABLED,
    StorageKeys.VOLUME_BOOSTER_LAST_GAIN,
    StorageKeys.VOLUME_BOOSTER_ANTI_CLIP_ENABLED,
    StorageKeys.VOLUME_BOOSTER_NIGHT_MODE_ENABLED,
    StorageKeys.VOLUME_BOOSTER_BASS_CUT_ENABLED,
    StorageKeys.VOLUME_BOOSTER_MUTED_ENABLED,
    StorageKeys.VOLUME_BOOSTER_EQ_ENABLED,
    StorageKeys.VOLUME_BOOSTER_EQ_GAINS,
    StorageKeys.VOLUME_BOOSTER_EQ_PREAMP,
    StorageKeys.VOLUME_BOOSTER_EQ_PRESET,
    StorageKeys.VIDEO_GAMMA_ENABLED,
    StorageKeys.VIDEO_GAMMA_VALUE,
    StorageKeys.VIDEO_FILL_ENABLED,
    StorageKeys.VIDEO_FILL_MODE,
    StorageKeys.VIDEO_FILL_TARGET,
    StorageKeys.VIDEO_CROP_ENABLED,
    StorageKeys.VIDEO_TOOLS_ENABLED,
    StorageKeys.LOUPE_ENABLED,
    StorageKeys.LOUPE_ZOOM,
    StorageKeys.LOUPE_SIZE,
    StorageKeys.COLOR_PICKER_HISTORY,
    StorageKeys.COLOR_PICKER_DEFAULT_FORMAT,
    StorageKeys.COLOR_PICKER_HEX_HASH,
    StorageKeys.POPUP_LAST_TAB,
    StorageKeys.POPUP_LAST_SUBTAB,
    StorageKeys.INSTALL_SENTINEL,
  ]);

  buildPlayerSettings(stored);

  // P0-#3 storage 破損検知: onInstalled で必ず書き込まれる sentinel が消えていれば、
  // chrome.storage.local がリセット・破損した可能性。本番ユーザーへ telemetry 送信は行わず
  // 開発者コンソールに警告のみ出して、自動的にセンチネルを再書き込みする（次回以降は警告なし）。
  if (stored[StorageKeys.INSTALL_SENTINEL] !== 1) {
    console.warn(
      "[WebViewingAssist] storage センチネルが見つかりません。chrome.storage.local が" +
        "リセットまたは破損された可能性があります。設定が初期状態（全マスタートグル OFF）に" +
        "戻っている場合は再度トグルを有効化してください。"
    );
    chrome.storage.local
      .set({ [StorageKeys.INSTALL_SENTINEL]: 1 })
      .catch(logStorageError("install-sentinel"));
  }

  $searchFixerToggle.checked = stored[StorageKeys.SEARCH_FIXER_ENABLED] === true;
  $amazonDeliveryToggle.checked = stored[StorageKeys.AMAZON_DELIVERY_TOTAL_ENABLED] === true;
  $amazonRankingJumpToggle.checked = stored[StorageKeys.AMAZON_RANKING_JUMP_ENABLED] === true;
  $amazonMerchantInfoToggle.checked = stored[StorageKeys.AMAZON_MERCHANT_INFO_ENABLED] === true;
  $instagramCleanerToggle.checked = stored[StorageKeys.INSTAGRAM_CLEANER_ENABLED] === true;
  $tiktokCleanerToggle.checked = stored[StorageKeys.TIKTOK_CLEANER_ENABLED] === true;
  $xCleanerToggle.checked = stored[StorageKeys.X_CLEANER_ENABLED] === true;
  $volumeBoosterToggle.checked = stored[StorageKeys.VOLUME_BOOSTER_ENABLED] === true;
  $volumeAntiClipToggle.checked = stored[StorageKeys.VOLUME_BOOSTER_ANTI_CLIP_ENABLED] === true;
  $volumeNightModeToggle.checked = stored[StorageKeys.VOLUME_BOOSTER_NIGHT_MODE_ENABLED] === true;
  $volumeBassCutToggle.checked = stored[StorageKeys.VOLUME_BOOSTER_BASS_CUT_ENABLED] === true;
  // イコライザの復元 + UI 構築 + イベントバインド（buildEqUi/bindEqEvents/syncEqUi/updateEqPanelState は function 宣言で hoist 済み）。
  // 旧実装の防御ラッパー (DOM 存在 if + try/catch) は撤去: $volumeEq* は popup.html 同梱の静的要素で
  // 常時存在し、TDZ 起因の ReferenceError は EQ_PRESET_I18N_KEYS を音量定義と共有することで根治済み（現在の正本は actions-volume.js）。
  $volumeEqToggle.checked = stored[StorageKeys.VOLUME_BOOSTER_EQ_ENABLED] === true;
  eqGains = VolumeBooster.clampEqGains(stored[StorageKeys.VOLUME_BOOSTER_EQ_GAINS]);
  eqPreamp = VolumeBooster.clampEqPreamp(stored[StorageKeys.VOLUME_BOOSTER_EQ_PREAMP]);
  eqPreset = VolumeBooster.normalizeEqPreset(stored[StorageKeys.VOLUME_BOOSTER_EQ_PRESET]);
  buildEqUi();
  bindEqEvents();
  syncEqUi();
  updateEqPanelState();
  // ミュート状態の復元 + ボタン視覚状態の同期。
  // ミュート ON でもスライダー値は last gain 位置のまま表示する（pushVolumeNow 側で muted=true を渡すと
  // background → offscreen が gainNode を 0 にランプし、ユーザーが意図したスライダー値は state.lastSetPercent に保持される）。
  let volumeMuted = stored[StorageKeys.VOLUME_BOOSTER_MUTED_ENABLED] === true;
  updateMuteBtnVisual();

  // 動画ガンマ補正の初期値設定
  $videoGammaToggle.checked = stored[StorageKeys.VIDEO_GAMMA_ENABLED] === true;
  $videoGammaSlider.min = String(VideoGamma.SLIDER_MIN);
  $videoGammaSlider.max = String(VideoGamma.SLIDER_MAX);
  $videoGammaSlider.step = String(VideoGamma.SLIDER_STEP);
  const storedGamma = VideoGamma.clampValue(stored[StorageKeys.VIDEO_GAMMA_VALUE]);
  $videoGammaSlider.value = String(VideoGamma.valueToSlider(storedGamma));
  updateVideoGammaLabel(storedGamma);
  updateVideoGammaRowVisibility();

  $videoFillToggle.checked = stored[StorageKeys.VIDEO_FILL_ENABLED] === true;
  videoFillMode = VideoFill.normalizeMode(stored[StorageKeys.VIDEO_FILL_MODE]);
  updateVideoFillModeSegment(videoFillMode);
  $videoFillTargetSelect.value = VideoFill.normalizeTarget(stored[StorageKeys.VIDEO_FILL_TARGET]);
  updateVideoFillRowVisibility();

  $videoCropToggle.checked = stored[StorageKeys.VIDEO_CROP_ENABLED] === true;
  $videoToolsToggle.checked = stored[StorageKeys.VIDEO_TOOLS_ENABLED] === true;

  // ルーペの初期値設定
  $loupeToggle.checked = stored[StorageKeys.LOUPE_ENABLED] === true;
  $loupeSizeSlider.min = String(Loupe.SIZE_MIN);
  $loupeSizeSlider.max = String(Loupe.SIZE_MAX);
  $loupeSizeSlider.step = String(Loupe.SIZE_STEP);
  const storedLoupeZoom = Loupe.validateZoom(stored[StorageKeys.LOUPE_ZOOM]);
  const storedLoupeSize = Loupe.clampSize(stored[StorageKeys.LOUPE_SIZE]);
  $loupeSizeSlider.value = String(storedLoupeSize);
  updateLoupeZoomSegment(storedLoupeZoom);
  updateLoupeSizeLabel(storedLoupeSize);
  updateLoupeRowVisibility();

  // 音量スライダー: 保存済み gain があればそれを復元、なければ DEFAULT
  $volumeSlider.min = String(VolumeBooster.SLIDER_MIN);
  $volumeSlider.max = String(VolumeBooster.SLIDER_MAX);
  $volumeSlider.step = String(VolumeBooster.STEP);
  // 現在値の隣に上限を出す（スライダーの右端 = VolumeBooster.MAX）
  const $volumeMaxValue = document.getElementById("volumeMaxValue");
  if ($volumeMaxValue) $volumeMaxValue.textContent = `/ ${VolumeBooster.MAX}%`;
  const savedGain = Number.isFinite(stored[StorageKeys.VOLUME_BOOSTER_LAST_GAIN])
    ? VolumeBooster.clampValue(stored[StorageKeys.VOLUME_BOOSTER_LAST_GAIN])
    : VolumeBooster.DEFAULT;
  $volumeSlider.value = String(VolumeBooster.percentToSliderPosition(savedGain));
  updateVolumeLabel(savedGain);
  updateVolumeStepButtons(savedGain);
  updateVolumeBoosterDimState();
  // popup open (= user gesture) での条件付き自動 push (2026-07-23 復活、ゆろさん承認)。
  // 旧・無条件 push は active tab が未 boost (例: Amazon 買い物ページ) でも問答無用で
  // tabCapture を呼び、再生と無関係なタブで「このタブのコンテンツは共有されています」の
  // 誤バナーが出るため 2026-06-07 に撤去した経緯がある。今回は以下 3 条件の AND を満たす
  // ときだけ push し、誤バナーを構造的に再発させない:
  //   (1) マスター ON
  //   (2) 設定が中立でない (!isUnityRelease)。中立なら push しても background の release
  //       経路で無処理なので送らない
  //   (3) active tab が音を出している (tab.audible === true) — 動画 / 音楽を再生中のタブ
  //       だけが対象で、無音の買い物ページ等では従来どおり何も起きない。一時停止中の
  //       タブも audible=false なので、その場合は従来どおりスライダー等の能動操作が契機
  // Firefox MES 経路は storage.onChanged で全タブ自動適用されるため popup open push 不要。
  // 既 boost 中タブへの設定追従は従来どおり background の chrome.tabs.onActivated →
  // autoApplyVolumeBooster と、popup のスライダー / トグル操作時の pushVolumeNow が担う。
  if (!VOLUME_BOOSTER_VIA_MES && $volumeBoosterToggle.checked) {
    const neutral = VolumeBooster.isUnityRelease({
      gain: savedGain,
      antiClip: $volumeAntiClipToggle.checked,
      nightMode: $volumeNightModeToggle.checked,
      bassCut: $volumeBassCutToggle.checked,
      muted: volumeMuted,
      eqEnabled: $volumeEqToggle.checked,
    });
    if (!neutral) {
      activeTabPromise
        .then((tab) => {
          if (!tab || tab.audible !== true) return;
          if (!document.body?.isConnected) return;
          return pushVolumeNow(savedGain);
        })
        .catch(logVolumeError("popup-open"));
    }
  }

  restoreFeatureInputs(featureInputs, SearchFixer, stored[StorageKeys.SEARCH_FIXER_FEATURES]);
  $gridItemsSelect.value = String(SearchFixer.clampGridItems(stored[StorageKeys.SEARCH_FIXER_GRID_ITEMS]));
  blockedChannels = SearchFixer.normalizeBlockedChannels(stored[StorageKeys.SEARCH_FIXER_BLOCKED_CHANNELS]);
  renderBlockedChannels();
  applyStoredNgWords(stored[StorageKeys.SEARCH_FIXER_NG_WORDS]);

  restoreFeatureInputs(igFeatureInputs, InstagramCleaner, stored[StorageKeys.INSTAGRAM_CLEANER_FEATURES]);

  restoreFeatureInputs(ttFeatureInputs, TikTokCleaner, stored[StorageKeys.TIKTOK_CLEANER_FEATURES]);

  buildWikipediaSettings(stored);

  restoreFeatureInputs(xFeatureInputs, XCleaner, stored[StorageKeys.X_CLEANER_FEATURES]);

  updateCleanerCountBadge();
  updateCleanerDimState();
  updateIgCleanerCountBadge();
  updateIgCleanerDimState();
  updateTtCleanerCountBadge();
  updateTtCleanerDimState();
  updateXCleanerCountBadge();
  updateXCleanerDimState();

  // 調整タブを 2 セクション（オーディオ / 映像）のサブタブに分割する。
  // 各セクションのマスタートグルは復元済みなので、ここで初期 badge 件数も確定する。
  buildTuneSubTabs();

  // ============================================================
  // ===== タブナビ + カラーピッカー =====
  // ============================================================

  // ---------- DOM 参照 ----------
  // カテゴリ id と画面の対応を保持し、表示の切替と既存の保存値を共有する。
  const $tabTune = document.getElementById("tabTune");
  const $tabYoutube = document.getElementById("tabYoutube");
  const $tabInstagram = document.getElementById("tabInstagram");
  const $tabTikTok = document.getElementById("tabTikTok");
  const $tabX = document.getElementById("tabX");
  const $tabPicker = document.getElementById("tabPicker");
  const $panelTune = document.getElementById("panelTune");
  const $panelYoutube = document.getElementById("panelYoutube");
  const $panelInstagram = document.getElementById("panelInstagram");
  const $panelTikTok = document.getElementById("panelTikTok");
  const $panelX = document.getElementById("panelX");
  const $panelPicker = document.getElementById("panelPicker");

  /** タブ id → { tab, panel } の対応表。順序は UI と一致させる（矢印キー巡回用）。サイト別 → ツール → 設定の順。 */
  const TAB_REGISTRY = [
    { id: PopupTabs.YOUTUBE, tab: $tabYoutube, panel: $panelYoutube },
    { id: PopupTabs.X, tab: $tabX, panel: $panelX },
    { id: PopupTabs.INSTAGRAM, tab: $tabInstagram, panel: $panelInstagram },
    { id: PopupTabs.TIKTOK, tab: $tabTikTok, panel: $panelTikTok },
    { id: PopupTabs.WIKIPEDIA, tab: document.getElementById("tabWikipedia"), panel: document.getElementById("panelWikipedia") },
    { id: PopupTabs.AMAZON, tab: document.getElementById("tabAmazon"), panel: document.getElementById("panelAmazon") },
    { id: PopupTabs.TUNE, tab: $tabTune, panel: $panelTune },
    { id: PopupTabs.PICKER, tab: $tabPicker, panel: $panelPicker },
    { id: PopupTabs.MEMO, tab: document.getElementById("tabMemo"), panel: document.getElementById("panelMemo") },
    { id: PopupTabs.SETTINGS, tab: document.getElementById("tabSettings"), panel: document.getElementById("panelSettings") },
  ];
  const $categoryRail = document.getElementById("categoryRail");
  const $specimenCard = document.getElementById("specimenCard");
  const $specimenNo = document.getElementById("specimenNo");
  const $specimenTime = document.getElementById("specimenTime");
  const $specimenPill = document.getElementById("specimenPill");
  const $valueList = document.getElementById("valueList");
  /** HEX / RGB / HSL の値欄（<input>）。貼り付け・手入力で色を差し替えられる。 */
  const $valueInputs = Array.from(document.querySelectorAll("[data-fmt-input]"));
  const $paletteArea = document.getElementById("paletteArea");
  const $paletteThumb = document.getElementById("paletteThumb");
  const $paletteHue = document.getElementById("paletteHue");
  const $paletteSaturation = document.getElementById("paletteSaturation");
  const $paletteBrightness = document.getElementById("paletteBrightness");
  const $paletteHueValue = document.getElementById("paletteHueValue");
  const $paletteSaturationValue = document.getElementById("paletteSaturationValue");
  const $paletteBrightnessValue = document.getElementById("paletteBrightnessValue");
  const $palettePill = document.getElementById("palettePill");
  const $paletteAddBtn = document.getElementById("paletteAddBtn");
  const $paletteResetBtn = document.getElementById("paletteResetBtn");
  const $pickBtn = document.getElementById("pickBtn");
  const $pickerNote = document.getElementById("pickerNote");
  const $historyGrid = document.getElementById("historyGrid");
  const $historyCount = document.getElementById("historyCount");
  const $historyEmpty = document.getElementById("historyEmpty");
  const $clearHistoryBtn = document.getElementById("clearHistoryBtn");
  const $undoToast = document.getElementById("undoToast");
  const $undoToastText = document.getElementById("undoToastText");
  const $undoToastBtn = document.getElementById("undoToastBtn");
  const $fmtRadios = Array.from(document.querySelectorAll('input[name="defaultFormat"]'));
  const $copyBtns = Array.from(document.querySelectorAll(".copy-btn"));
  const $hexHashCheck = document.getElementById("hexHashCheck");

  // ---------- ピッカー状態 ----------
  /** @type {string|null} 現在表示中の HEX 色（"#rrggbb"）。null なら未採取 */
  let currentHex = null;
  /** @type {Array<{hex:string, ts:number}>} 採取履歴（新しい順） */
  let history = [];
  let historyWriteChain = Promise.resolve();
  /**
   * 「履歴をすべて削除」の保留（Undo 待ち）。null なら保留なし。
   * 押した瞬間に画面だけ空にし、background への削除は Undo の猶予（UNDO_WINDOW_MS）が過ぎるか、
   * 別カテゴリへ移る・色を追加する・popup が閉じるときに確定する。Undo すると削除は送らずに破棄する。
   * - snapshot: 削除前の履歴（Undo の戻り先）
   * - external: 保留中に別の popup が履歴を変えたときの最新値（Undo はこちらを優先する）
   * - hex: 削除前に表示していた色
   * @type {{snapshot: Array<{hex:string, ts:number}>, external: Array<{hex:string, ts:number}>|null, hex: string|null, timer: ReturnType<typeof setTimeout>}|null}
   */
  let pendingClear = null;
  /** 削除は確定したが、書き込みキューの順番待ちなどで background へ未送信の間 true。 */
  let clearUnsent = false;
  const UNDO_WINDOW_MS = 5000;
  function updateHistory(action, entry = {}) {
    const operation = historyWriteChain.then(async () => {
      const requestHistory = history;
      const result = await chrome.runtime.sendMessage({ action: "UPDATE_COLOR_HISTORY", operation: action, ...entry });
      if (!result?.ok) throw new Error(result?.error || "storage-failed");
      // 別 popup の更新通知後に古い保存結果が届いても一覧を戻さない。
      if (history === requestHistory) history = sanitizeHistory(result.history);
    });
    historyWriteChain = operation.catch(() => {});
    return operation;
  }
  /**
   * @type {{h:number,s:number,v:number}} 調色パレットの現在位置（色相 0..360 / 彩度・明度 0..100）。
   * currentHex から毎回逆算すると無彩色や黒で色相・彩度が失われるので、パレット側に状態を持つ。
   */
  let paletteHsv = { h: 0, s: 0, v: 0 };
  /** @type {string|null} 調色を始める前の色（「調整前に戻す」の戻り先） */
  let paletteBaseHex = null;
  /** @type {number|null} パレットをドラッグ中のポインタ ID（null なら非ドラッグ） */
  let palettePointerId = null;
  /** 既定の保存形式 */
  let defaultFormat = ColorPicker.DEFAULT_FORMAT;
  /** HEX コピー時に # を含めるか */
  let hexIncludeHash = true;

  // ---------- ストレージ復元 (3-C4: 上の stored を共有して二度目の get を省略) ----------
  const pickerStored = stored;
  defaultFormat = ColorPicker.normalizeFormat(pickerStored[StorageKeys.COLOR_PICKER_DEFAULT_FORMAT]);
  hexIncludeHash = pickerStored[StorageKeys.COLOR_PICKER_HEX_HASH] !== false;
  history = sanitizeHistory(pickerStored[StorageKeys.COLOR_PICKER_HISTORY]);
  for (const radio of $fmtRadios) {
    radio.checked = radio.value === defaultFormat;
  }
  $hexHashCheck.checked = hexIncludeHash;
  applyDefaultFormatHighlight();

  // 履歴があれば最新色を初期表示。無ければ空状態のまま。
  if (history.length > 0) {
    setCurrentColor(history[0].hex, { time: history[0].ts });
  } else {
    setEmptyState();
  }
  renderHistory();

  // EyeDropper 未対応ブラウザの早期検出（minimum_chrome_version は 140 だが念のため防御）
  if (typeof window.EyeDropper !== "function") {
    $pickBtn.disabled = true;
    $pickerNote.classList.add("is-error");
    $pickerNote.textContent = i18n("eyedropperUnsupported");
  }

  // ---------- タブ初期化 ----------
  // 旧 "assist" 値が残っていても PopupTabs.migrate で "tune" に正規化する。
  // 最初のカテゴリは「設定インポート直後 → 最後に開いたカテゴリ」の順で決める。
  // 開いているサイトには合わせない（調整などを開いて閉じたら、次も同じカテゴリで開く）。
  // 設定インポート直後の表示は保存しない（persist: false）ので、最後に開いたカテゴリの記録は上書きしない。
  const justImported = Boolean(sessionStorage.getItem("settingsImportSuccess"));
  sessionStorage.removeItem("settingsImportSuccess");
  const lastTab = justImported ? PopupTabs.SETTINGS
    : PopupTabs.migrate(pickerStored[StorageKeys.POPUP_LAST_TAB]);
  setActiveTab(lastTab, { persist: false, focus: false });
  categoryStatusReady = true;
  refreshCategoryStatus();

  // サブタブの復元。DOM 構築（build 系）は storage 取得より先に走るので、ここで選び直す。
  // 保存済み id が現存しないカテゴリ（機能の増減・撤去）なら selector が無視して先頭のまま。
  lastSubTabs = PopupTabs.normalizeSubTabs(pickerStored[StorageKeys.POPUP_LAST_SUBTAB]);
  for (const [groupKey, select] of subTabSelectors) {
    const subId = lastSubTabs[groupKey];
    if (subId) select(subId);
  }

  const selectedCategory = () => TAB_REGISTRY.find((entry) => entry.tab.classList.contains("is-active"));
  function selectCategory(entry) {
    setActiveTab(entry.id);
    refreshCategoryStatus();
  }
  for (const entry of TAB_REGISTRY) entry.tab.addEventListener("click", () => selectCategory(entry));
  // 矢印キー・Home・End でレール内を移動して切り替える（フォーカスが乗るのは選択中の 1 つだけ）。
  $categoryRail.addEventListener("keydown", (ev) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    const current = TAB_REGISTRY.findIndex((entry) => entry.tab === document.activeElement);
    if (current < 0) return;
    ev.preventDefault();
    const next = ev.key === "Home" ? 0 : ev.key === "End" ? TAB_REGISTRY.length - 1
      : (current + (ev.key === "ArrowDown" ? 1 : -1) + TAB_REGISTRY.length) % TAB_REGISTRY.length;
    selectCategory(TAB_REGISTRY[next]);
    TAB_REGISTRY[next].tab.focus();
  });

  // 数字キーでカテゴリを切り替える。文字や値を入力・調整する部品にフォーカスがあるとき（メモ・色コード欄・
  // スライダーなど）と、修飾キー付きのときは反応しない。判定は PopupTabs の純粋関数で行う。
  document.addEventListener("keydown", (ev) => {
    const index = PopupTabs.shortcutIndex(ev, TAB_REGISTRY.length);
    if (index < 0) return;
    const origin = ev.composedPath?.()[0] ?? ev.target;
    if (PopupTabs.isTypingTarget(origin) || PopupTabs.isTypingTarget(document.activeElement)) return;
    ev.preventDefault();
    selectCategory(TAB_REGISTRY[index]);
  });

  function setActiveTab(tabId, { persist = true, focus = false } = {}) {
    const target = PopupTabs.normalize(tabId);
    // 別のカテゴリへ移るときは、Undo 待ちの履歴削除を確定する。
    if (pendingClear && selectedCategory()?.id !== target) void commitPendingClear();
    let activeEntry = null;
    for (const entry of TAB_REGISTRY) {
      const isActive = entry.id === target;
      entry.tab.classList.toggle("is-active", isActive);
      if (isActive) entry.tab.setAttribute("aria-current", "true"); else entry.tab.removeAttribute("aria-current");
      entry.tab.toggleAttribute("autofocus", isActive);
      // フォーカスが乗るのは選択中の 1 つだけ（矢印キーで他へ移る）。
      entry.tab.tabIndex = isActive ? 0 : -1;
      entry.panel.classList.toggle("is-active", isActive);
      entry.panel.hidden = !isActive;
      if (isActive) activeEntry = entry;
    }
    if (focus) activeEntry?.tab.focus();
    if (persist) {
      savePopupStorage({ [StorageKeys.POPUP_LAST_TAB]: target })
        .catch(logStorageError("popup-last-tab"));
    }
  }

  /**
   * カテゴリごとの稼働状況（レールのボタンの読み上げとツールチップに出す短い文字列）。
   * マスターが OFF、または ON の機能が 0 件のときは空文字にして、「0」のような数字は出さない。
   * カラーピッカー・メモ・設定は状態を持たないので常に空文字。数は各セクションの pill と同じ入力から数える。
   */
  function categoryStatusText(id) {
    const countOn = (inputs) => inputs.filter((input) => input.checked).length;
    const withPill = (master, inputs) => {
      const on = countOn(inputs);
      return master.checked && on > 0 ? i18n("pillTemplate", String(on), String(inputs.length)) : "";
    };
    switch (id) {
      case PopupTabs.YOUTUBE: return withPill($searchFixerToggle, [...featureInputs.values()]);
      case PopupTabs.X: return withPill($xCleanerToggle, [...xFeatureInputs.values()]);
      case PopupTabs.INSTAGRAM: return withPill($instagramCleanerToggle, [...igFeatureInputs.values()]);
      case PopupTabs.TIKTOK: return withPill($tiktokCleanerToggle, [...ttFeatureInputs.values()]);
      case PopupTabs.WIKIPEDIA:
        return withPill(document.getElementById("wikipediaToggle"),
          [...document.getElementById("wikipediaOptions").querySelectorAll('input[type="checkbox"]')]);
      case PopupTabs.AMAZON: {
        const toggles = [$amazonDeliveryToggle, $amazonRankingJumpToggle, $amazonMerchantInfoToggle];
        const on = countOn(toggles);
        return on > 0 ? i18n("pillTemplate", String(on), String(toggles.length)) : "";
      }
      case PopupTabs.TUNE: {
        const parts = [];
        if ($volumeBoosterToggle.checked) parts.push(i18n("categoryStatusVolume", $volumeValue.textContent));
        const video = countOn([$videoGammaToggle, $videoFillToggle, $videoCropToggle, $videoToolsToggle, $loupeToggle]);
        if (video > 0) parts.push(i18n("categoryStatusVideo", String(video)));
        return parts.join(" · ");
      }
      default: return "";
    }
  }

  /** 全カテゴリの稼働表示を今の設定から作り直す。設定が変わる場所（操作・復元・別 popup からの変更）から呼ぶ。 */
  function refreshCategoryStatus() {
    if (!categoryStatusReady) return;
    // Amazon はマスターを持たないので、3 機能の有効数/全数をそのまま見出しのピルに出す（0 件でも示す）。
    const amazonToggles = [$amazonDeliveryToggle, $amazonRankingJumpToggle, $amazonMerchantInfoToggle];
    if ($amazonPill) $amazonPill.textContent = i18n("pillTemplate", String(amazonToggles.filter((input) => input.checked).length), String(amazonToggles.length));
    for (const entry of TAB_REGISTRY) {
      const text = categoryStatusText(entry.id);
      entry.tab.querySelector(".category-rail-status").textContent = text;
      // 名前はレールのボタンの読み上げ名とツールチップに使い、稼働中なら右上に点を出す。
      const name = entry.tab.querySelector(".category-rail-name").textContent;
      entry.tab.setAttribute("aria-label", text ? `${name} (${text})` : name);
      entry.tab.title = text ? `${name} · ${text}` : name;
      entry.tab.classList.toggle("has-status", text !== "");
    }
  }
  // トグル・スライダー・入力欄の変更はここで一括して拾う（個別のハンドラーより後に走る）。
  document.addEventListener("change", refreshCategoryStatus);
  document.addEventListener("input", refreshCategoryStatus);

  /** 初期化・インポートと競合する保存を background の共通キューへ送る。 */
  async function savePopupStorage(data) {
    const result = await chrome.runtime.sendMessage({
      action: "SAVE_POPUP_STORAGE", data,
      syncGeneration: stored[StorageKeys.SETTINGS_SYNC_APPLIED] ?? null,
    });
    if (!result?.ok) throw new Error(result?.error || "storage-failed");
  }

  /**
   * 親タブ内で最後に開いたサブタブを記憶する（親タブ id → サブタブ id）。
   *
   * 複数 popup 間の更新を失わないよう、background の保存キューで取得・マージする。
   */
  function persistSubTab(groupKey, subId) {
    lastSubTabs = { ...lastSubTabs, [groupKey]: subId };
    chrome.runtime.sendMessage({ action: "SAVE_POPUP_SUBTAB", groupKey, subId })
      .then((result) => { if (!result?.ok) throw new Error(result?.error || "storage-failed"); })
      .catch(logStorageError("popup-last-subtab"));
  }

  // ---------- ピッカーイベント ----------
  $pickBtn.addEventListener("click", onPick);
  $clearHistoryBtn.addEventListener("click", onClearHistory);
  $undoToastBtn.addEventListener("click", undoPendingClear);
  // popup を閉じるときは、保留中の削除を確定する（閉じてから Undo はできないので、削除を失わない側に倒す）。
  window.addEventListener("pagehide", flushPendingClearOnClose);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPendingClearOnClose();
  });
  for (const radio of $fmtRadios) radio.addEventListener("change", onFormatChange);
  $hexHashCheck.addEventListener("change", onHexHashChange);
  for (const btn of $copyBtns) btn.addEventListener("click", onCopyClick);
  for (const input of $valueInputs) {
    input.addEventListener("input", onValueInput);
    input.addEventListener("paste", onValuePaste);
    input.addEventListener("keydown", onValueKeydown);
    input.addEventListener("blur", onValueBlur);
  }
  $paletteArea.addEventListener("pointerdown", onPalettePointerDown);
  $paletteArea.addEventListener("pointermove", onPalettePointerMove);
  $paletteArea.addEventListener("pointerup", onPalettePointerUp);
  $paletteArea.addEventListener("pointercancel", onPalettePointerUp);
  $paletteArea.addEventListener("keydown", onPaletteKeydown);
  $paletteHue.addEventListener("input", onPaletteHueInput);
  $paletteSaturation.addEventListener("input", () => {
    applyPaletteHsv({ ...paletteHsv, s: Number($paletteSaturation.value) });
  });
  $paletteBrightness.addEventListener("input", () => {
    applyPaletteHsv({ ...paletteHsv, v: Number($paletteBrightness.value) });
  });
  $paletteAddBtn.addEventListener("click", onPaletteAdd);
  $paletteResetBtn.addEventListener("click", onPaletteReset);
  $historyGrid.addEventListener("click", onHistoryClick);

  // 別ウィンドウで履歴が変わったら反映（複数 popup 同時起動の保険）
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [key, change] of Object.entries(changes)) settingNotifications.set(key, change);
    if (changes[StorageKeys.COLOR_PICKER_HISTORY]) {
      const latest = sanitizeHistory(changes[StorageKeys.COLOR_PICKER_HISTORY].newValue);
      if (pendingClear) {
        // 削除の保留中は、空にした画面を保つ。Undo したときに最新の履歴へ戻せるよう控えるだけにする。
        pendingClear.external = latest;
      } else {
        history = latest;
        renderHistory();
        renderCurrentHistory();
      }
    }
    if (changes[StorageKeys.COLOR_PICKER_DEFAULT_FORMAT]) {
      defaultFormat = ColorPicker.normalizeFormat(
        changes[StorageKeys.COLOR_PICKER_DEFAULT_FORMAT].newValue
      );
      for (const radio of $fmtRadios) radio.checked = radio.value === defaultFormat;
      applyDefaultFormatHighlight();
    }
    if (changes[StorageKeys.COLOR_PICKER_HEX_HASH]) {
      hexIncludeHash = changes[StorageKeys.COLOR_PICKER_HEX_HASH].newValue !== false;
      $hexHashCheck.checked = hexIncludeHash;
    }
    // /rere B1-005 修正: popup 直書き経路の主要キーを同期。
    // 別 popup 同時開き / DevTools 操作 / background の onInstalled マイグレーション等で
    // storage が変わったときに UI が古いままになる問題を防ぐ。すべて master トグル / 数値スライダー
    // 系で、APPLY_SETTINGS 経路の handleApplySettings の merge 防御 (経路 C) で wipe は防御済みだが、
    // popup 内変数と DOM 表示の stale 化が残るため二重防御として追加。
    if (changes[StorageKeys.VOLUME_BOOSTER_ENABLED]) {
      $volumeBoosterToggle.checked = changes[StorageKeys.VOLUME_BOOSTER_ENABLED].newValue === true;
      updateVolumeBoosterDimState?.();
    }
    if (changes[StorageKeys.VOLUME_BOOSTER_ANTI_CLIP_ENABLED]) {
      $volumeAntiClipToggle.checked = changes[StorageKeys.VOLUME_BOOSTER_ANTI_CLIP_ENABLED].newValue === true;
    }
    if (changes[StorageKeys.VOLUME_BOOSTER_NIGHT_MODE_ENABLED]) {
      $volumeNightModeToggle.checked = changes[StorageKeys.VOLUME_BOOSTER_NIGHT_MODE_ENABLED].newValue === true;
    }
    if (changes[StorageKeys.VOLUME_BOOSTER_BASS_CUT_ENABLED]) {
      $volumeBassCutToggle.checked = changes[StorageKeys.VOLUME_BOOSTER_BASS_CUT_ENABLED].newValue === true;
    }
    if (changes[StorageKeys.VOLUME_BOOSTER_EQ_ENABLED]) {
      $volumeEqToggle.checked = changes[StorageKeys.VOLUME_BOOSTER_EQ_ENABLED].newValue === true;
      updateEqPanelState?.();
    }
    // EQ_GAINS / EQ_PREAMP はメイン音量スライダー (LAST_GAIN) と同じく onChanged 同期から除外する:
    // スライダードラッグ中、自身の persistEq 書き込みが storage.onChanged で同 popup に戻り、
    // syncEqUi がドラッグ中のスライダー値を上書きする self-write feedback (カクつき) を防ぐ。
    // EQ_GAINS / EQ_PREAMP は popup からのみ変更されるため他経路反映の必要性も低い。
    // EQ_PRESET は離散値で feedback 連続性問題がないため、別 popup でのプリセット変更を受信したら
    // applyPresetSelection で eqGains / eqPreamp / UI を一括同期する (preset 変更ハンドラと共通経路)。
    // 同期後の push / persist は他 popup 側で完了済みなのでこちらは状態反映のみ。
    if (changes[StorageKeys.VOLUME_BOOSTER_EQ_PRESET]) {
      applyPresetSelection(changes[StorageKeys.VOLUME_BOOSTER_EQ_PRESET].newValue);
    }
    if (changes[StorageKeys.VOLUME_BOOSTER_MUTED_ENABLED]) {
      volumeMuted = changes[StorageKeys.VOLUME_BOOSTER_MUTED_ENABLED].newValue === true;
      updateMuteBtnVisual?.();
    }
    // チャンネルブロックリスト: 検索結果ページの 🚫 ボタンから追記されるため、
    // popup を開いたまま登録された場合も一覧を即時反映する。
    if (changes[StorageKeys.SEARCH_FIXER_BLOCKED_CHANNELS]) {
      blockedChannelsRevision += 1;
      blockedChannels = SearchFixer.normalizeBlockedChannels(
        changes[StorageKeys.SEARCH_FIXER_BLOCKED_CHANNELS].newValue
      );
      renderBlockedChannels();
    }
    if (changes[StorageKeys.SEARCH_FIXER_NG_WORDS]) {
      applyStoredNgWords(changes[StorageKeys.SEARCH_FIXER_NG_WORDS].newValue);
    }
    if (changes[StorageKeys.VIDEO_CROP_ENABLED]) {
      $videoCropToggle.checked = changes[StorageKeys.VIDEO_CROP_ENABLED].newValue === true;
    }
    if (changes[StorageKeys.VIDEO_TOOLS_ENABLED]) {
      $videoToolsToggle.checked = changes[StorageKeys.VIDEO_TOOLS_ENABLED].newValue === true;
    }
    if (changes[StorageKeys.LOUPE_ENABLED]) {
      $loupeToggle.checked = changes[StorageKeys.LOUPE_ENABLED].newValue === true;
      // ルーペサブ UI (zoom/size) の表示切替も追従
      updateLoupeRowVisibility?.();
    }
    // 別の popup・設定同期などで変わった設定を、カテゴリ一覧の稼働表示にも反映する。
    refreshCategoryStatus();
  });

  // ----- イベントバインド -----
  $searchFixerToggle.addEventListener("change", () => {
    updateCleanerDimState();
    updateCleanerCountBadge();
    guideToFeatures($searchFixerToggle, featureInputs, $featureCategories);
    apply({ searchFixerEnabled: $searchFixerToggle.checked });
  });
  $amazonDeliveryToggle.addEventListener("change", () => apply({ amazonDeliveryTotalEnabled: $amazonDeliveryToggle.checked }));
  $amazonRankingJumpToggle.addEventListener("change", () => apply({ amazonRankingJumpEnabled: $amazonRankingJumpToggle.checked }));
  $amazonMerchantInfoToggle.addEventListener("change", () => apply({ amazonMerchantInfoEnabled: $amazonMerchantInfoToggle.checked }));

  $instagramCleanerToggle.addEventListener("change", () => {
    updateIgCleanerDimState();
    updateIgCleanerCountBadge();
    guideToFeatures($instagramCleanerToggle, igFeatureInputs, $igFeatureCategories);
    apply({ instagramCleanerEnabled: $instagramCleanerToggle.checked });
  });

  $tiktokCleanerToggle.addEventListener("change", () => {
    updateTtCleanerDimState();
    updateTtCleanerCountBadge();
    guideToFeatures($tiktokCleanerToggle, ttFeatureInputs, $ttFeatureCategories);
    apply({ tiktokCleanerEnabled: $tiktokCleanerToggle.checked });
  });

  $xCleanerToggle.addEventListener("change", () => {
    updateXCleanerDimState();
    updateXCleanerCountBadge();
    guideToFeatures($xCleanerToggle, xFeatureInputs, $xFeatureCategories);
    apply({ xCleanerEnabled: $xCleanerToggle.checked });
  });

  // 動画ガンマ補正: master toggle / slider / 1.0 戻すボタン
  $videoGammaToggle.addEventListener("change", () => {
    updateVideoGammaRowVisibility();
    apply({ videoGammaEnabled: $videoGammaToggle.checked });
  });
  $videoGammaSlider.addEventListener("input", () => {
    invalidateSettingOperation("videoGammaValue");
    updateVideoGammaLabel(currentVideoGammaValue());
  });
  $videoGammaSlider.addEventListener("change", () => apply({ videoGammaValue: currentVideoGammaValue() }));
  $videoGammaResetBtn.addEventListener("click", () => {
    $videoGammaSlider.value = String(VideoGamma.SLIDER_DEFAULT);
    updateVideoGammaLabel(VideoGamma.DEFAULT);
    apply({ videoGammaValue: currentVideoGammaValue() });
  });

  // 動画の回転: 保存しない一過性の操作。アクティブタブの再生中の動画を 90 度ずつ回す（background が全フレームへ中継）。
  $videoRotateRow.addEventListener("click", async (e) => {
    const btn = e.target.closest(".rotate-btn");
    if (!btn || !$videoRotateRow.contains(btn)) return;
    const op = VideoRotate.normalizeOp(btn.dataset.op);
    if (!op) return;
    const tab = await getActiveHttpTab();
    if (!document.body?.isConnected) return;
    if (!tab) {
      showStatus(i18n("volumeErrorUnsupportedPage"), "error");
      return;
    }
    try {
      const res = await chrome.runtime.sendMessage({ action: Actions.VIDEO_ROTATE, data: { tabId: tab.id, op } });
      if (!document.body?.isConnected) return;
      if (!res?.ok) showStatus(i18n("volumeErrorCommunication"), "error");
    } catch {
      if (!document.body?.isConnected) return;
      showStatus(i18n("volumeErrorCommunication"), "error");
    }
  });

  // 動画黒帯除去: master toggle / モードセグメント / 拡大率スライダー
  $videoFillToggle.addEventListener("change", () => {
    updateVideoFillRowVisibility();
    apply({ videoFillEnabled: $videoFillToggle.checked });
  });
  $videoFillModeSegment.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn || !$videoFillModeSegment.contains(btn)) return;
    videoFillMode = VideoFill.normalizeMode(btn.dataset.mode);
    updateVideoFillModeSegment(videoFillMode);
    apply({ videoFillMode });
  });
  $videoFillTargetSelect.addEventListener("change", () => apply({ videoFillTarget: VideoFill.normalizeTarget($videoFillTargetSelect.value) }));

  // YouTube 以外の動画のゲーム画面拡大: マスタートグル（範囲は保存しないので、ほかの設定は無い）
  $videoCropToggle.addEventListener("change", () => apply({ videoCropEnabled: $videoCropToggle.checked }));

  // YouTube 以外の動画の再生速度・PiP チップ: マスタートグル（速度は保存しないので、ほかの設定は無い）
  $videoToolsToggle.addEventListener("change", () => apply({ videoToolsEnabled: $videoToolsToggle.checked }));

  // ルーペ: マスタートグル
  $loupeToggle.addEventListener("change", async () => {
    updateLoupeRowVisibility();
    // loupeEnabled は APPLY_SETTINGS 経路 (background → notifyContentScripts) で伝達。
    // zoom / size は popup の直接 storage.set + content script の storage.onChanged で同期する。
    const requestedOn = $loupeToggle.checked;
    const request = apply({ loupeEnabled: requestedOn });
    const field = JSON.stringify(["loupeEnabled", null]);
    const operation = settingOperations.get(field);
    // ルーペ ON 時は popup を自動クローズする (ON 状態だと popup がレンズで拡大したい領域を
    // 隠してしまうため、ゆろさん指摘 2026-05-13)。OFF 時は閉じない (連続で他の操作をする可能性)。
    // 最新のONが保存できた場合だけ閉じ、保存失敗の復元・エラー表示を保つ。
    if (await request && requestedOn) {
      setTimeout(async () => {
        await waitForSettingsOperations();
        if ($loupeToggle.checked && settingOperations.get(field) === operation && applyErrorSeq < operation) window.close();
      }, 50);
    }
  });

  // ルーペ: 倍率セグメントコントロール（ボタンの委譲クリックハンドラ）
  $loupeZoomSegment.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn || !$loupeZoomSegment.contains(btn)) return;
    const zoom = Loupe.validateZoom(btn.dataset.zoom);
    updateLoupeZoomSegment(zoom);
    savePopupStorage({ [StorageKeys.LOUPE_ZOOM]: zoom }).catch(logStorageError("loupe-zoom"));
    // 保存された zoom 変更は storage.onChanged 経由で content script に届くので apply() は不要。
  });

  // ルーペ: サイズスライダー
  $loupeSizeSlider.addEventListener("input", () => {
    updateLoupeSizeLabel(Loupe.clampSize(Number($loupeSizeSlider.value)));
  });
  $loupeSizeSlider.addEventListener("change", () => {
    const size = Loupe.clampSize(Number($loupeSizeSlider.value));
    $loupeSizeSlider.value = String(size);
    updateLoupeSizeLabel(size);
    savePopupStorage({ [StorageKeys.LOUPE_SIZE]: size }).catch(logStorageError("loupe-size"));
  });

  // 音量ブースター: マスタートグル
  $volumeBoosterToggle.addEventListener("change", () => {
    const on = $volumeBoosterToggle.checked;
    savePopupStorage({ [StorageKeys.VOLUME_BOOSTER_ENABLED]: on }).catch(logStorageError("volume-master"));
    updateVolumeBoosterDimState();
    if (on) {
      const v = VolumeBooster.sliderPositionToPercent($volumeSlider.value);
      pushVolumeNow(v).catch(logVolumeError("master-on"));
    }
  });

  // 音量スライダー: input でラベル + debounced push、change（マウスアップ）で即送信
  $volumeSlider.addEventListener("input", () => {
    const v = VolumeBooster.sliderPositionToPercent($volumeSlider.value);
    updateVolumeLabel(v);
    updateVolumeStepButtons(v);
    scheduleVolumePush(v);
  });
  $volumeSlider.addEventListener("change", () => {
    const v = VolumeBooster.sliderPositionToPercent($volumeSlider.value);
    cancelVolumePush();
    pushVolumeNow(v).catch(logVolumeError("slider-change"));
  });

  $volumeResetBtn.addEventListener("click", async () => {
    cancelVolumePush();
    $volumeSlider.value = String(VolumeBooster.percentToSliderPosition(VolumeBooster.DEFAULT));
    updateVolumeLabel(VolumeBooster.DEFAULT);
    updateVolumeStepButtons(VolumeBooster.DEFAULT);
    await pushVolumeNow(VolumeBooster.DEFAULT);
  });

  // ± ボタン: NUDGE_STEP (10%) 刻みで増減する。
  // **スライダー位置ではなく percent 側で計算する**（中央 100% を境に左右で
  // 位置→% の割り当てが違うため、位置を ±N しても実音量は 10% 刻みにならない）。
  $volumeDownBtn?.addEventListener("click", () => nudgeVolume(-VolumeBooster.NUDGE_STEP));
  $volumeUpBtn?.addEventListener("click", () => nudgeVolume(VolumeBooster.NUDGE_STEP));

  // 自動歪み防止 / ナイトモード: storage に保存 + 現在 gain を再送信して即時反映。
  // ブースト中なら offscreen の compressor パラメータが書き換わり、UNITY (100%) なら次回ブースト時に有効。
  // cancelVolumePush() を先頭で呼ぶのは、debounce タイマー (120ms) が古いトグル状態のまま
  // 発火するレースを防ぐため。保存は fire-and-forget で OK（pushVolumeNow は DOM
  // のトグル状態を直接読むので storage 書き込み完了を待つ必要がない）。
  // /opop CL-5: 3 つの同型ハンドラを bindSubToggle で集約。
  function bindVolumeSubToggle(toggleEl, storageKey) {
    toggleEl.addEventListener("change", () => {
      cancelVolumePush();
      savePopupStorage({ [storageKey]: toggleEl.checked }).catch(logStorageError(`volume-sub-${storageKey}`));
      applyCompressorTogglePush();
    });
  }
  bindVolumeSubToggle($volumeAntiClipToggle, StorageKeys.VOLUME_BOOSTER_ANTI_CLIP_ENABLED);
  bindVolumeSubToggle($volumeNightModeToggle, StorageKeys.VOLUME_BOOSTER_NIGHT_MODE_ENABLED);
  bindVolumeSubToggle($volumeBassCutToggle, StorageKeys.VOLUME_BOOSTER_BASS_CUT_ENABLED);

  // ミュートボタン: クリックで volumeMuted を toggle、storage 保存、現在 gain を再 push して即時反映。
  // ミュート ON でもスライダー値 / サブトグル設定は保持され、UNITY release 条件で AudioContext を解放しない。
  // 音量ブースターの他のキー群と同様、background の保存キュー経由。
  $volumeMuteBtn.addEventListener("click", () => {
    if (!$volumeBoosterToggle.checked) return;
    cancelVolumePush();
    volumeMuted = !volumeMuted;
    updateMuteBtnVisual();
    savePopupStorage({
      [StorageKeys.VOLUME_BOOSTER_MUTED_ENABLED]: volumeMuted,
    }).catch(logStorageError("volume-mute"));
    const v = VolumeBooster.sliderPositionToPercent($volumeSlider.value);
    pushVolumeNow(v).catch(logVolumeError("mute-toggle"));
  });

  /**
   * compressor トグル変更時の共通処理: 現在 gain を再送信して AudioContext / compressor 状態を即時反映する。
   *
   * UNITY (100%) でもサブトグルが ON なら background が AudioContext を維持するため、
   * トグルだけ変えても即座に効果が出る（旧仕様の「100% より上で有効」ヒントは廃止）。
   */
  async function applyCompressorTogglePush() {
    const v = VolumeBooster.sliderPositionToPercent($volumeSlider.value);
    await pushVolumeNow(v).catch(logVolumeError("compressor-toggle"));
  }

  // ===== イコライザ (10 バンドグラフィック EQ) =====
  /** プリセット <select> の option と、プリアンプ + 10 バンドのスライダー列を生成する。 */
  function buildEqUi() {
    // プリセット id → i18n キー対応は actions-volume.js の VolumeBooster.EQ_PRESET_I18N_KEYS が単一情報源。
    $volumeEqPreset.textContent = "";
    const ids = [...Object.keys(VolumeBooster.EQ_PRESETS), VolumeBooster.EQ_PRESET_CUSTOM];
    for (const id of ids) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = i18n(VolumeBooster.EQ_PRESET_I18N_KEYS[id]) || id;
      $volumeEqPreset.appendChild(opt);
    }
    // プリアンプ + 10 バンド (VolumeBooster.EQ_BANDS 駆動で自動生成)。
    $volumeEqSliders.textContent = "";
    eqBandSliders.length = 0;
    eqPreampSlider = createEqColumn(
      i18n("volumeEqPreamp"), "preamp",
      VolumeBooster.EQ_PREAMP_MIN, VolumeBooster.EQ_PREAMP_MAX, eqPreamp,
    );
    VolumeBooster.EQ_BANDS.forEach((freq, i) => {
      // 単位付き（32Hz / 1kHz）は aria-label とツールチップに使う。Hz は全言語共通の記号。
      // 画面の列は 12px 文字で 1 列 約 28px しかないため、表示は単位なし（32 / 1k）にする。
      const label = freq >= 1000 ? `${freq / 1000}kHz` : `${freq}Hz`;
      const shortLabel = freq >= 1000 ? `${freq / 1000}k` : String(freq);
      // 防御的: eqGains[i] が undefined (将来のバンド数変更 / 配列長不足) でもスライダー初期値が
      // "undefined" 文字列にならないよう EQ_GAIN_DEFAULT (= 0) フォールバック。
      const initial = eqGains[i] ?? VolumeBooster.EQ_GAIN_DEFAULT;
      eqBandSliders.push(
        createEqColumn(label, `band-${i}`, VolumeBooster.EQ_GAIN_MIN, VolumeBooster.EQ_GAIN_MAX, initial, shortLabel),
      );
    });
  }

  /** 1 列 (縦スライダー + ラベル) を生成して $volumeEqSliders に追加、input 要素を返す。
   * preamp は周波数バンド (32 / 64 / 1K 等) より長いラベル ("プリアンプ" / "Preamp") を持つので、
   * `eq-col--preamp` クラスを付けて CSS で列幅を広めにし、ellipsis でラベルが切れないようにする
   * (添付画像の Foobar/Winamp 系 EQ と同じく preamp とバンドを視覚的に分離する装飾も併用)。 */
  function createEqColumn(labelText, idSuffix, min, max, value, shownText = labelText) {
    const col = document.createElement("div");
    col.className = idSuffix === "preamp" ? "eq-col eq-col--preamp" : "eq-col";
    const input = document.createElement("input");
    input.type = "range";
    input.className = "eq-slider";
    input.id = `volumeEq-${idSuffix}`;
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    input.value = String(value);
    input.setAttribute("aria-label", labelText);
    const label = document.createElement("span");
    label.className = "eq-col-label";
    label.textContent = shownText;
    label.title = labelText;
    // 現在値の数値表示。range の値は aria-valuetext で読み上げられるため、
    // output は読み上げを増やさないよう aria-live="off" にする（暗黙の status を無効化）。
    const valueOut = document.createElement("output");
    valueOut.className = "eq-col-value";
    valueOut.setAttribute("aria-live", "off");
    valueOut.setAttribute("for", input.id);
    eqValueOutputs.set(input, valueOut);
    input.addEventListener("input", () => updateEqValueText(input));
    updateEqValueText(input);
    col.appendChild(valueOut);
    col.appendChild(input);
    col.appendChild(label);
    $volumeEqSliders.appendChild(col);
    return input;
  }

  /** EQ ゲイン値を "+3 dB" 形式にする（0 は符号なし）。 */
  function formatEqDb(value) {
    const n = Number(value);
    return `${n > 0 ? "+" : ""}${n} dB`;
  }

  /** スライダーの現在値を aria-valuetext と数値表示（単位は dB を省いた "+3"）へ反映する。 */
  function updateEqValueText(input) {
    const text = formatEqDb(input.value);
    input.setAttribute("aria-valuetext", text);
    const out = eqValueOutputs.get(input);
    if (out) {
      out.textContent = text.replace(" dB", "");
      out.title = text;
    }
  }

  /** 状態 (eqGains / eqPreamp / eqPreset) を UI に反映する。 */
  function syncEqUi() {
    if (eqPreampSlider) {
      eqPreampSlider.value = String(eqPreamp);
      updateEqValueText(eqPreampSlider);
    }
    for (let i = 0; i < eqBandSliders.length; i += 1) {
      eqBandSliders[i].value = String(eqGains[i]);
      updateEqValueText(eqBandSliders[i]);
    }
    $volumeEqPreset.value = eqPreset;
  }

  /** EQ 4 キーを storage に永続化 (master 状態に関係なく保存し、次回 master ON 時に復元できるように)。 */
  function persistEq() {
    savePopupStorage({
      [StorageKeys.VOLUME_BOOSTER_EQ_ENABLED]: $volumeEqToggle.checked,
      [StorageKeys.VOLUME_BOOSTER_EQ_GAINS]: eqGains.slice(),
      [StorageKeys.VOLUME_BOOSTER_EQ_PREAMP]: eqPreamp,
      [StorageKeys.VOLUME_BOOSTER_EQ_PRESET]: eqPreset,
    }).catch(logStorageError("volume-eq"));
  }

  /** master ON かつ EQ ON のときのみパネルを操作可能にし、それ以外は dim + disabled にする。 */
  function updateEqPanelState() {
    const active = $volumeBoosterToggle.checked && $volumeEqToggle.checked;
    $volumeEqPanel.classList.toggle("eq-disabled", !active);
    $volumeEqPreset.disabled = !active;
    if (eqPreampSlider) eqPreampSlider.disabled = !active;
    for (const s of eqBandSliders) s.disabled = !active;
  }

  /** プリセット選択を eqGains / eqPreamp / eqPreset 状態に反映し UI 同期する単一情報源ヘルパ。
   * preset を選び直したらプリアンプも仕様上中立 (0dB) に戻す (preset 名表示 = preset 状態のみ effective)。
   * custom 選択時 / 未知 id は eqGains を触らない (eqPreset のみ正規化更新)。
   * 永続化と push は呼び出し側の責務 (本関数は state + UI のみ)。
   * @param {string} rawPresetId
   * @returns {boolean} eqGains が preset 値に置き換わった場合 true (= 既知プリセット)
   */
  function applyPresetSelection(rawPresetId) {
    eqPreset = VolumeBooster.normalizeEqPreset(rawPresetId);
    const presetGains = VolumeBooster.eqPresetGains(eqPreset);
    if (!presetGains) {
      // custom / 未知 id: select の表示だけ同期 (eqGains は手動値を維持)
      $volumeEqPreset.value = eqPreset;
      return false;
    }
    eqGains = presetGains;
    eqPreamp = VolumeBooster.EQ_PREAMP_DEFAULT;
    syncEqUi();
    return true;
  }

  /** EQ イベント共通の末尾: 進行中の debounce push をキャンセルして persist + 即時 push。
   * toggle / preset / スライダー change の 3 経路で共有 (markEqCustom は input 連続発火専用で別)。
   * @param {string} tag logVolumeError 用識別子
   */
  function commitEq(tag) {
    cancelVolumePush();
    persistEq();
    const v = VolumeBooster.sliderPositionToPercent($volumeSlider.value);
    pushVolumeNow(v).catch(logVolumeError(tag));
  }

  /** スライダー手動操作時 (input 連続発火): プリセットを custom に切替 + debounce push のみ。
   * storage 書き込み (persistEq) は change イベント (ドラッグ終了) で commitEq に集約する。 */
  function markEqCustom() {
    eqPreset = VolumeBooster.EQ_PRESET_CUSTOM;
    $volumeEqPreset.value = VolumeBooster.EQ_PRESET_CUSTOM;
    const v = VolumeBooster.sliderPositionToPercent($volumeSlider.value);
    scheduleVolumePush(v);
  }

  /** EQ トグル / プリセット / スライダーのイベントをバインドする (buildEqUi 後に 1 回だけ呼ぶ)。 */
  function bindEqEvents() {
    $volumeEqToggle.addEventListener("change", () => {
      updateEqPanelState();
      commitEq("eq-toggle");
    });
    $volumeEqPreset.addEventListener("change", () => {
      applyPresetSelection($volumeEqPreset.value);
      commitEq("eq-preset");
    });
    eqPreampSlider.addEventListener("input", () => {
      eqPreamp = VolumeBooster.clampEqPreamp(Number(eqPreampSlider.value));
      markEqCustom();
    });
    eqPreampSlider.addEventListener("change", () => commitEq("eq-slider"));
    eqBandSliders.forEach((slider, i) => {
      slider.addEventListener("input", () => {
        eqGains[i] = VolumeBooster.clampEqGain(Number(slider.value));
        markEqCustom();
      });
      slider.addEventListener("change", () => commitEq("eq-slider"));
    });
  }

  function restoreFeatureInputs(inputMap, spec, raw) {
    const merged = spec.mergeFeatures(raw);
    for (const [key, input] of inputMap) input.checked = merged[key] === true;
  }

  function bindFeatureInputs(inputMap, updateBadge, settingKey) {
    for (const [key, input] of inputMap) {
      input.addEventListener("change", () => {
        updateBadge();
        apply({ [settingKey]: { [key]: input.checked } });
      });
    }
  }
  bindFeatureInputs(featureInputs, updateCleanerCountBadge, "searchFixerFeatures");
  $gridItemsSelect.addEventListener("change", () => apply({ searchFixerGridItems: SearchFixer.clampGridItems($gridItemsSelect.value) }));
  bindFeatureInputs(igFeatureInputs, updateIgCleanerCountBadge, "instagramCleanerFeatures");
  bindFeatureInputs(ttFeatureInputs, updateTtCleanerCountBadge, "tiktokCleanerFeatures");
  bindFeatureInputs(xFeatureInputs, updateXCleanerCountBadge, "xCleanerFeatures");

  // ----- DOM 構築 -----

  /**
   * メニュー/UI カテゴリの先頭に挿入する「ホーム列数」行を構築する。
   * 見た目は他のサブ機能トグル行 (`feature-row`) と同じ 1 行レイアウトに揃え、
   * 右側のコントロールだけ switch ではなく `<select>` にする。
   * <select> の options は別途 buildGridSelect が埋める。
   */
  function _buildGridItemsRow(listEl) {
    const row = document.createElement("label");
    row.className = "feature-row feature-row--select";
    row.setAttribute("for", "gridItemsSelect");

    const text = document.createElement("span");
    text.className = "fr-text";

    const name = document.createElement("span");
    name.className = "fr-name";
    name.textContent = i18n("gridItemsLabel");
    text.appendChild(name);

    const descMessage = i18n("gridItemsDesc");
    if (descMessage) {
      const desc = document.createElement("span");
      desc.className = "fr-desc";
      desc.textContent = descMessage;
      text.appendChild(desc);
    }

    const select = document.createElement("select");
    select.id = "gridItemsSelect";
    select.className = "select";

    row.append(text, select);
    listEl.insertBefore(row, listEl.firstChild);
  }

  /**
   * 「チャンネルブロックリスト」のトグル行の直下に置く「除外中のチャンネル」管理ブロックを構築する。
   * データの描画は stored 読込後の renderBlockedChannels() が行う（構築時点では空）。
   */
  function _buildBlockedChannelsManager(listEl) {
    const box = document.createElement("div");
    box.className = "blocked-box";

    const head = document.createElement("div");
    head.className = "blocked-head";
    const title = document.createElement("span");
    title.className = "blocked-title";
    title.textContent = i18n("sfBlockedChannelsTitle");
    const count = document.createElement("span");
    count.className = "blocked-count";
    count.id = "blockedChannelsCount";
    head.append(title, count);

    const items = document.createElement("div");
    items.className = "blocked-list";
    items.id = "blockedChannelsList";

    box.append(head, items);
    listEl.appendChild(box);
  }

  /** ブロックリスト管理 UI を blockedChannels（正規化済みローカル状態）から再描画する。 */
  function renderBlockedChannels() {
    const listEl = document.getElementById("blockedChannelsList");
    const countEl = document.getElementById("blockedChannelsCount");
    if (!listEl || !countEl) return;
    const focusedIndex = Array.from(listEl.querySelectorAll(".blocked-remove")).indexOf(document.activeElement);
    const focusedKey = focusedIndex >= 0
      ? document.activeElement.closest(".blocked-row").querySelector(".blocked-name").title : null;
    listEl.textContent = "";
    countEl.textContent = blockedChannels.length > 0 ? `${blockedChannels.length}` : "";
    if (blockedChannels.length === 0) {
      const empty = document.createElement("div");
      empty.className = "blocked-empty";
      empty.textContent = i18n("sfBlockedChannelsEmpty");
      listEl.appendChild(empty);
      if (focusedIndex >= 0) {
        // 除外一覧が空になって押したボタンが消えたら、一覧を含む群の見出しボタンへ戻す。
        const listId = listEl.closest(".cat-list")?.id;
        if (listId) document.querySelector(`#featureCategories [aria-controls="${listId}"]`)?.focus();
      }
      return;
    }
    for (const entry of blockedChannels) {
      const row = document.createElement("div");
      row.className = "blocked-row";
      const name = document.createElement("span");
      name.className = "blocked-name";
      name.textContent = entry.name;
      name.title = entry.key;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "blocked-remove";
      remove.textContent = i18n("sfBlockedChannelRemove");
      remove.setAttribute("aria-label", `${i18n("sfBlockedChannelRemove")}: ${entry.name}`);
      remove.addEventListener("click", () => removeBlockedChannel(entry.key));
      row.append(name, remove);
      listEl.appendChild(row);
    }
    if (focusedIndex >= 0) {
      const rows = Array.from(listEl.querySelectorAll(".blocked-row"));
      const next = rows.find(row => row.querySelector(".blocked-name").title === focusedKey)
        ?? rows[Math.min(focusedIndex, rows.length - 1)];
      next.querySelector(".blocked-remove").focus();
    }
  }

  /** 除外解除。background の保存キューで現在値を取得・更新する。 */
  async function removeBlockedChannel(key) {
    const requestRevision = blockedChannelsRevision;
    const requestSequence = ++blockedChannelsRequestSequence;
    try {
      const result = await chrome.runtime.sendMessage({
        action: "UPDATE_BLOCKED_CHANNELS", operation: "remove", key,
      });
      if (!result?.ok) throw new Error(result?.error || "storage-failed");
      // 通知は常に優先し、通知がない場合は新しい成功応答の全件スナップショットを使う。
      if (blockedChannelsRevision === requestRevision && requestSequence > blockedChannelsAppliedSequence) {
        blockedChannels = SearchFixer.normalizeBlockedChannels(result.channels);
        blockedChannelsAppliedSequence = requestSequence;
      }
    } catch (err) {
      // 書き込み失敗時はローカル state を楽観更新しない: storage 上はブロックが残ったまま
      // 一覧から消えると「解除できたのに検索結果でフィルタされ続ける」不整合になる。
      logStorageError("blocked-channels-remove")(err);
    }
    renderBlockedChannels();
  }

  /**
   * 機能トグル 1 行（ラベル + 説明文 + switch）を構築して inputMap に登録し、`<label>` を返す。
   * YouTube 機能拡張のサブタブ表示 / Instagram / TikTok のスタック表示で共通利用する。
   *
   * 各 `feature-row` は 1 行 1 トグル + 説明文の縦積みレイアウト。
   * 各 `<input type="checkbox">` には `id="${idPrefix}${item.key}"` を付与し、
   * `inputMap` (`Map<key, input>`) に登録して呼び出し側で値の収集・復元に使う。
   *
   * @param {string} messageKeyPrefix `feat_sf_` / `feat_ig_` / `feat_tt_` のいずれか。
   *   これに `${item.key}_label` / `${item.key}_desc` を後置して messages.json から取得する。
   */
  function _buildFeatureRow(item, inputMap, idPrefix, messageKeyPrefix) {
    const row = document.createElement("label");
    row.className = "feature-row";

    const text = document.createElement("span");
    text.className = "fr-text";

    const name = document.createElement("span");
    name.className = "fr-name";
    name.id = `${idPrefix}${item.key}-name`;
    name.textContent = i18n(`${messageKeyPrefix}${item.key}_label`);
    text.appendChild(name);

    // 名前だけをアクセシブルネームにし、説明は aria-describedby で結ぶ（<label> 全体を名前にしない）。
    const descMessage = i18n(`${messageKeyPrefix}${item.key}_desc`);
    let descId = "";
    if (descMessage) {
      const desc = document.createElement("span");
      desc.className = "fr-desc";
      desc.id = `${idPrefix}${item.key}-desc`;
      descId = desc.id;
      desc.textContent = descMessage;
      text.appendChild(desc);
    }

    const sw = document.createElement("span");
    sw.className = "switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = `${idPrefix}${item.key}`;
    input.dataset.featureKey = item.key;
    input.setAttribute("aria-labelledby", name.id);
    if (descId) input.setAttribute("aria-describedby", descId);
    const track = document.createElement("span");
    track.className = "switch-track";
    track.setAttribute("aria-hidden", "true");
    sw.append(input, track);

    row.append(text, sw);
    inputMap.set(item.key, input);
    return row;
  }

  /**
   * 機能行の長い説明を <details> へ移した「詳細」ブロックを作る。
   * 説明の短い版は `${prefix}${key}_desc`、残りは `${prefix}${key}_more`。後者が無ければ null。
   * <label> の中に置くとクリックが入力へ伝わるため、行の直後（兄弟）に置く。
   * 見た目は YouTube の詳細設定と同じ `player-settings` に揃える。
   */
  function _buildFeatureMore(item, messageKeyPrefix) {
    const text = i18n(`${messageKeyPrefix}${item.key}_more`);
    if (!text) return null;
    const details = document.createElement("details");
    details.className = "player-settings fr-more";
    const summary = document.createElement("summary");
    summary.textContent = i18n("yp_details");
    const note = document.createElement("p");
    note.className = "fr-more-note";
    note.textContent = text;
    details.append(summary, note);
    return details;
  }

  // 詳細値は部分パッチだけを保存し、他の画面・同期による編集を維持する。
  function buildPlayerSettings(stored) {
    const spec = SearchFixer.PLAYER_CONTROLS;
    let settings = spec.normalizeSettings(stored[StorageKeys.YOUTUBE_PLAYER_SETTINGS]);
    let settingsRevision = 0;
    const bindings = [];
    const failedInputs = new Set();
    const status = document.createElement("p"); status.className = "fr-desc"; status.setAttribute("role", "status");
    const groups = { liveLatency: "latency", playerVolume: "volume" };
    const addNumericOption = (input, key, value) => {
      if (Array.from(input.options).some((option) => option.value === String(value))) return;
      const option = document.createElement("option");
      option.value = String(value);
      option.textContent = `${value}${key === "playbackRate" ? "x" : ""}`;
      input.append(option);
    };
    const refresh = () => { for (const { input, group, key } of bindings) {
      const value = settings[group][key];
      // 同期・バックアップで復元された既存の値も、選択肢へ残して表示する。
      if (typeof value === "number") addNumericOption(input, key, value);
      if (input.type === "checkbox") input.checked = value;
      else input.value = value;
    } };
    const add = (parent, group, key) => {
      const fallback = settings[group][key];
      const label = document.createElement("label"); label.className = "player-settings-row";
      const text = document.createElement("span");
      text.textContent = i18n("yp_" + key);
      const input = document.createElement(typeof fallback === "boolean" ? "input" : "select");
      if (typeof fallback === "number") {
        input.required = true;
        for (const value of spec.NUMERIC_CHOICES[key]) addNumericOption(input, key, value);
      } else input.type = "checkbox";
      let requestSequence = 0;
      let appliedSequence = 0;
      let statusSequence = 0;
      input.addEventListener("change", async () => {
        if (!input.checkValidity()) { input.reportValidity(); refresh(); return; }
        const value = input.type === "checkbox" ? input.checked : typeof fallback === "number" ? Number(input.value) : input.value;
        const patch = { [group]: { [key]: value } };
        const requestRevision = settingsRevision;
        const sequence = ++requestSequence;
        let saveFailed = false;
        try { const response = await chrome.runtime.sendMessage({ action: "APPLY_YOUTUBE_PLAYER_SETTINGS", data: patch, syncGeneration: stored[StorageKeys.SETTINGS_SYNC_APPLIED] ?? null });
          if (!response?.ok) throw new Error("save-failed");
          // 保存通知・同期は優先する。同じ入力の古い成功応答だけを除き、別入力は双方反映する。
          if (settingsRevision === requestRevision && sequence > appliedSequence) {
            settings = spec.mergeSettings(settings, patch);
            appliedSequence = sequence;
          }
        } catch { saveFailed = true; }
        // 入力ごとに最後の応答の成否を保持し、他の入力の成功で失敗を隠さない。
        if (sequence > statusSequence) {
          statusSequence = sequence;
          if (saveFailed) failedInputs.add(input);
          else failedInputs.delete(input);
          status.textContent = failedInputs.size ? i18n("applyError") : "";
        }
        refresh();
      });
      bindings.push({ input, group, key }); label.append(text, input); parent.append(label);
    };
    for (const [feature, group] of Object.entries(groups)) {
      const toggle = featureInputs.get(feature); if (!toggle) continue;
      const details = document.createElement("details"); details.className = "player-settings";
      const summary = document.createElement("summary"); summary.textContent = i18n("yp_details"); details.append(summary);
      const note = document.createElement("p"); note.className = "fr-desc"; note.textContent = i18n(group === "latency" ? "yp_latencyNote" : "yp_buttonNote"); details.append(note);
      for (const [key, value] of Object.entries(settings[group])) {
        if (!Array.isArray(value)) add(details, group, key);
      }
      toggle.closest(".feature-row").after(details);
    }
    featureInputs.get("playerVolume")?.closest(".feature-row").after(status);
    chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes[StorageKeys.YOUTUBE_PLAYER_SETTINGS]) { settingsRevision += 1; settings = spec.normalizeSettings(changes[StorageKeys.YOUTUBE_PLAYER_SETTINGS].newValue); refresh(); } });
    refresh();
  }

  /**
   * 「NG ワード」のトグル行の直下に置く入力欄を構築する。
   * 保存値の反映は stored 読込後の applyStoredNgWords() が行う。
   */
  function _buildNgWordsEditor(listEl) {
    const box = document.createElement("div");
    box.className = "blocked-box";

    const head = document.createElement("div");
    head.className = "blocked-head";
    const title = document.createElement("label");
    title.className = "blocked-title";
    title.setAttribute("for", "ngWordsInput");
    title.textContent = i18n("sfNgWordsTitle");
    const count = document.createElement("span");
    count.className = "blocked-count";
    count.id = "ngWordsCount";
    head.append(title, count);

    const input = document.createElement("textarea");
    input.className = "ng-words-input";
    input.id = "ngWordsInput";
    input.rows = 6;
    input.spellcheck = false;
    input.setAttribute("wrap", "off");
    input.setAttribute("autocomplete", "off");
    input.setAttribute("autocapitalize", "off");
    input.setAttribute("aria-describedby", "ngWordsHelp ngWordsStatus");
    input.placeholder = i18n("sfNgWordsPlaceholder");
    input.addEventListener("input", () => refreshNgWordsEditor());

    const help = document.createElement("p");
    help.className = "ng-words-help";
    help.id = "ngWordsHelp";
    help.textContent = i18n("sfNgWordsHelp");

    const status = document.createElement("p");
    status.className = "ng-words-status";
    status.id = "ngWordsStatus";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    const save = document.createElement("button");
    save.type = "button";
    save.className = "ng-words-save";
    save.id = "ngWordsSave";
    save.textContent = i18n("sfNgWordsSave");
    save.disabled = true;
    save.addEventListener("click", () => saveNgWords());

    box.append(head, input, help, status, save);
    listEl.appendChild(box);
  }

  /**
   * 入力欄の本文を、保存する配列・正規表現の数・保存できない理由に分ける。
   * normalizeNgWords は上限超過の行を黙って捨てるので、ここで先に判定する。
   */
  function checkNgWords(text) {
    const raw = text.split("\n");
    const lines = [...new Set(raw.map((line) => line.trim()).filter(Boolean))];
    const errors = SearchFixer.compileNgWords(raw).errors.map(({ line, reason }) =>
      i18n(reason === "unsafe" ? "sfNgWordsErrUnsafe" : "sfNgWordsErrInvalid", String(line)));
    raw.forEach((line, index) => {
      if (line.trim().length > SearchFixer.NG_WORDS_MAX_LINE_LENGTH) errors.push(i18n("sfNgWordsErrTooLong", String(index + 1)));
    });
    if (lines.length > SearchFixer.NG_WORDS_MAX_LINES) errors.push(i18n("sfNgWordsErrTooMany", String(SearchFixer.NG_WORDS_MAX_LINES)));
    // 行数・行長の超過分を除いても削られるなら、総バイト数の超過。
    const sized = lines.filter((line) => line.length <= SearchFixer.NG_WORDS_MAX_LINE_LENGTH)
      .slice(0, SearchFixer.NG_WORDS_MAX_LINES);
    if (SearchFixer.normalizeNgWords(sized).length < sized.length) errors.push(i18n("sfNgWordsErrBytes"));
    return { lines, regexCount: SearchFixer.compileNgWords(lines).regex.length, errors };
  }

  /** 件数・エラー・保存ボタンを入力欄の本文に合わせる。message はエラーが無いときに出す結果の通知。 */
  function refreshNgWordsEditor(message = "") {
    const input = document.getElementById("ngWordsInput");
    if (!input) return;
    const { lines, regexCount, errors } = checkNgWords(input.value ?? "");
    document.getElementById("ngWordsCount").textContent = i18n("sfNgWordsCount", String(lines.length), String(regexCount));
    input.setAttribute("aria-invalid", String(errors.length > 0));
    const status = document.getElementById("ngWordsStatus");
    // 行ごとのエラーは先頭の数件だけ出す。同じ内容は書き直さない（読み上げの繰り返しを避ける）。
    const text = errors.length > 0 ? errors.slice(0, 5).join("\n") : message;
    if (status.textContent !== text) status.textContent = text;
    status.classList.toggle("is-error", errors.length > 0);
    document.getElementById("ngWordsSave").disabled =
      ngWordsSaving || errors.length > 0 || JSON.stringify(lines) === JSON.stringify(savedNgWords);
  }

  /** 保存値を取り込む。入力欄は、未保存の編集が無いときだけ書き換える。 */
  function applyStoredNgWords(value) {
    ngWordsRevision += 1;
    savedNgWords = SearchFixer.normalizeNgWords(value);
    const input = document.getElementById("ngWordsInput");
    if (!input) return;
    const current = input.value ?? "";
    if (JSON.stringify(checkNgWords(current).lines) === JSON.stringify(savedNgWords)) {
      ngWordsBaseText = current;
    } else if (!ngWordsSaving && current === ngWordsBaseText) {
      input.value = ngWordsBaseText = savedNgWords.join("\n");
    }
    refreshNgWordsEditor();
  }

  /** 「保存」ボタン。background の保存キューで書き込む。 */
  async function saveNgWords() {
    const input = document.getElementById("ngWordsInput");
    const submitted = input.value;
    const { lines, errors } = checkNgWords(submitted);
    if (ngWordsSaving || errors.length > 0) return;
    const revision = ngWordsRevision;
    const hadFocus = document.activeElement === document.getElementById("ngWordsSave");
    ngWordsSaving = true;
    refreshNgWordsEditor();
    let message = "";
    try {
      await savePopupStorage({ [StorageKeys.SEARCH_FIXER_NG_WORDS]: lines });
      // 保存中に変更通知が届いていたら、その値を優先する。
      if (ngWordsRevision === revision) savedNgWords = lines;
      ngWordsBaseText = submitted;
      message = i18n("sfNgWordsSaved");
    } catch (err) {
      logStorageError("ng-words-save")(err);
      message = i18n("applyError");
    }
    ngWordsSaving = false;
    refreshNgWordsEditor(message);
    // 押せなくなったボタンからフォーカスが外れるので、入力欄へ戻す。
    if (hadFocus && document.getElementById("ngWordsSave").disabled) input.focus();
  }

  /**
   * 1 カテゴリ分の `cat-list`（機能トグル行の集合）を構築して返す。
   * menu_ui カテゴリのときは先頭にホーム列数行を挿入する。
   * YouTube 機能拡張 / Instagram クリーナー / TikTok クリーナーのサブタブ・スタック表示で共通利用する。
   */
  function _buildCatList(cat, items, inputMap, idPrefix, messageKeyPrefix) {
    const list = document.createElement("div");
    list.className = "cat-list";
    for (const item of items) {
      list.appendChild(_buildFeatureRow(item, inputMap, idPrefix, messageKeyPrefix));
      const more = _buildFeatureMore(item, messageKeyPrefix);
      if (more) list.appendChild(more);
      // どのトグルの欄かが分かるように、対応する行のすぐ下に置く。
      // （どちらも YouTube 機能拡張だけの項目 / 除外一覧の描画は stored 読込後の renderBlockedChannels）
      if (item.key === "ngWords") _buildNgWordsEditor(list);
      if (item.key === "channelBlocklist") _buildBlockedChannelsManager(list);
    }
    // menu_ui カテゴリの先頭にホーム列数行を挿入（Shorts サイドバーメニューより上）。
    // （Instagram / TikTok クリーナーには menu_ui カテゴリが無いため呼ばれない / カテゴリ集合次第で安全）
    if (cat.id === "menu_ui") {
      _buildGridItemsRow(list);
    }
    return list;
  }

  /**
   * カテゴリを「見出し付きの縦の群」として並べる（YouTube / Instagram / X / TikTok で共通）。
   * 群が 1 つだけなら見出しを出さない（TikTok の Main など）。
   * `collapsible` のときは見出しを開閉ボタンにする（群の多い YouTube 用）。先頭の群だけ開いた状態で始め、
   * 開閉の状態は保存しない。見出しの右には ON 数を出す（閉じた群の中の稼働が見えるように）。
   * 各機能の `<input>` は閉じた群でも DOM / inputMap に存在し続けるので、保存・復元・ピルの集計は変わらない。
   *
   * @param {{collapsible?: boolean, groupKey?: string}} [options] groupKey は開閉ボタン / 一覧の id 接頭辞。
   * @returns {() => void} 見出しの ON 数を更新する関数（collapsible 以外は何もしない）。
   */
  function _buildAccordionCategories(rootEl, categories, features, inputMap, idPrefix, messageKeyPrefix, options = {}) {
    const { collapsible = false, groupKey = "" } = options;
    // menu_ui カテゴリは features が空でもホーム列数行を含めるため空チェックの除外対象。
    const cats = categories.filter((cat) =>
      cat.id === "menu_ui" || features.some((f) => f.category === cat.id));
    const showHeads = cats.length > 1;
    const counters = [];
    const frag = document.createDocumentFragment();
    cats.forEach((cat, index) => {
      const items = features.filter((f) => f.category === cat.id);
      const wrap = document.createElement("div");
      wrap.className = "cat";
      const list = _buildCatList(cat, items, inputMap, idPrefix, messageKeyPrefix);

      if (!showHeads) {
        wrap.append(list);
        frag.appendChild(wrap);
        return;
      }

      const headIcon = createIcon(cat.icon, "cat-head-icon ic");
      const headLabel = document.createElement("span");
      headLabel.className = "cat-head-label";
      headLabel.textContent = i18n(categoryMessageKey(cat.id));

      if (!collapsible) {
        const head = document.createElement("div");
        head.className = "cat-head";
        head.append(headIcon, headLabel);
        wrap.append(head, list);
        frag.appendChild(wrap);
        return;
      }

      const head = document.createElement("button");
      head.type = "button";
      head.className = "cat-head cat-head--toggle";
      list.id = `catlist-${groupKey}-${cat.id}`;
      head.id = `cathead-${groupKey}-${cat.id}`;
      head.setAttribute("aria-controls", list.id);
      const count = document.createElement("span");
      count.className = "cat-head-count";
      const chevron = createIcon("chevron", "cat-head-chevron ic");
      const setOpen = (open) => {
        head.setAttribute("aria-expanded", open ? "true" : "false");
        list.hidden = !open;
      };
      setOpen(index === 0);
      head.addEventListener("click", () => setOpen(head.getAttribute("aria-expanded") !== "true"));
      head.append(headIcon, headLabel, count, chevron);
      counters.push(() => {
        let on = 0;
        for (const item of items) if (inputMap.get(item.key)?.checked) on++;
        count.textContent = `${on}/${items.length}`;
      });
      wrap.append(head, list);
      frag.appendChild(wrap);
    });
    rootEl.appendChild(frag);
    return () => { for (const update of counters) update(); };
  }

  /** サブタブの操作・フォーカス・保存済み選択の復元を共通化する。表示方法は各呼出元が持つ。 */
  function bindSubTabControls(tablist, tabs, ids, groupKey, setPanelActive) {
    const activate = (idx, { persist = true } = {}) => {
      tabs.forEach((tab, i) => {
        const on = i === idx;
        tab.classList.toggle("is-active", on);
        tab.setAttribute("aria-selected", on ? "true" : "false");
        tab.tabIndex = on ? 0 : -1;
        setPanelActive(i, on);
      });
      if (persist && ids[idx] !== undefined) persistSubTab(groupKey, ids[idx]);
    };

    tabs.forEach((tab, idx) => tab.addEventListener("click", () => activate(idx)));
    tablist.addEventListener("keydown", (ev) => {
      if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
      const current = tabs.findIndex((tab) => tab.classList.contains("is-active"));
      if (current < 0) return;
      const next = ev.key === "ArrowRight"
        ? (current + 1) % tabs.length
        : (current - 1 + tabs.length) % tabs.length;
      activate(next);
      tabs[next].focus();
      ev.preventDefault();
    });

    activate(0, { persist: false });
    subTabSelectors.set(groupKey, (subId) => {
      const idx = ids.indexOf(subId);
      if (idx >= 0) activate(idx, { persist: false });
    });
  }

  function buildFeatureCategories() {
    refreshYoutubeCategoryCounts = _buildAccordionCategories(
      $featureCategories,
      SearchFixer.CATEGORIES,
      SearchFixer.FEATURES,
      featureInputs,
      "feature-",
      "feat_sf_",
      { collapsible: true, groupKey: PopupTabs.YOUTUBE }
    );
  }

  function buildGridSelect() {
    for (const opt of SearchFixer.GRID_OPTIONS) {
      const o = document.createElement("option");
      o.value = String(opt.value);
      o.textContent = i18n(opt.messageKey);
      $gridItemsSelect.appendChild(o);
    }
  }

  // /opop CL-4: 3 cleaner system (YouTube / Instagram / TikTok) で同型だった
  // Badge / Dim / DOM 構築の 9 関数を 3 ヘルパー化して DRY 化。section title の grp-pill に
  // 「ON 数 / 全数 機能」を集約表示する。
  function updateCleanerPill($pill, inputMap, $master) {
    if (!$pill) return;
    let on = 0;
    for (const input of inputMap.values()) if (input.checked) on++;
    // マスターが ON なのにサブ機能が 0 件なら、何も起きない状態だと文字と枠で示す（既定値は変えない）。
    const nothingActive = Boolean($master?.checked) && on === 0;
    $pill.classList.toggle("is-warn", nothingActive);
    $pill.textContent = nothingActive
      ? i18n("pillNoneActive")
      : i18n("pillTemplate", String(on), String(inputMap.size));
  }

  /** マスターを ON にしてもサブ機能が 0 件のとき、機能一覧へ 1 度だけ画面を寄せる（強制せず、同じ popup では繰り返さない）。 */
  const guidedMasters = new Set();
  function guideToFeatures($master, inputMap, $target) {
    if (!$master.checked || guidedMasters.has($master.id)) return;
    for (const input of inputMap.values()) if (input.checked) return;
    guidedMasters.add($master.id);
    $target.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }

  function updateCleanerDim($categories, $toggle) {
    $categories.classList.toggle("cleaner-disabled", !$toggle.checked);
  }

  function updateCleanerCountBadge() {
    updateCleanerPill($searchFixerPill, featureInputs, $searchFixerToggle);
    refreshYoutubeCategoryCounts?.();
  }
  function updateCleanerDimState() { updateCleanerDim($featureCategories, $searchFixerToggle); }

  function buildInstagramFeatureCategories() {
    refreshInstagramCategoryCounts = _buildAccordionCategories(
      $igFeatureCategories, InstagramCleaner.CATEGORIES, InstagramCleaner.FEATURES,
      igFeatureInputs, "ig-feature-", "feat_ig_", { collapsible: true, groupKey: PopupTabs.INSTAGRAM }
    );
    _buildFeatureDependencyNotes(IG_FEATURE_DEPENDENCIES, igFeatureInputs, igDependencyNotes, "feat_ig_", "ig-feature-");
  }
  function updateIgCleanerCountBadge() {
    updateCleanerPill($instagramCleanerPill, igFeatureInputs, $instagramCleanerToggle);
    refreshInstagramCategoryCounts?.();
    // 親の変更・復元・外部からの更新のどれでもここを通るので、依存関係の表示もここで揃える。
    _updateFeatureDependencies(IG_FEATURE_DEPENDENCIES, igFeatureInputs, igDependencyNotes);
  }
  function updateIgCleanerDimState() { updateCleanerDim($igFeatureCategories, $instagramCleanerToggle); }

  function buildTikTokFeatureCategories() {
    _buildAccordionCategories(
      $ttFeatureCategories, TikTokCleaner.CATEGORIES, TikTokCleaner.FEATURES,
      ttFeatureInputs, "tt-feature-", "feat_tt_"
    );
  }
  function updateTtCleanerCountBadge() { updateCleanerPill($tiktokCleanerPill, ttFeatureInputs, $tiktokCleanerToggle); }
  function updateTtCleanerDimState() { updateCleanerDim($ttFeatureCategories, $tiktokCleanerToggle); }

  function buildWikipediaSettings(saved) {
    const toggle = document.getElementById("wikipediaToggle");
    const options = document.getElementById("wikipediaOptions");
    const featureRoot = document.getElementById("wikipediaFeatures");
    const appearanceRoot = document.getElementById("wikipediaAppearance");
    const inputs = new Map();
    const features = WikipediaReader.mergeFeatures(saved[StorageKeys.WIKIPEDIA_FEATURES]);
    const appearance = WikipediaReader.normalizeAppearance(saved[StorageKeys.WIKIPEDIA_APPEARANCE]);
    toggle.checked = saved[StorageKeys.WIKIPEDIA_ENABLED] === true;
    options.disabled = !toggle.checked;
    toggle.addEventListener("change", () => {
      options.disabled = !toggle.checked;
      apply({ wikipediaEnabled: toggle.checked });
    });
    for (const feature of WikipediaReader.FEATURES) {
      featureRoot.append(_buildFeatureRow(feature, inputs, "wikipedia-feature-", "feat_wikipedia_"));
    }
    for (const [key, input] of inputs) {
      input.checked = features[key];
      input.addEventListener("change", () => {
        apply({ wikipediaFeatures: { [key]: input.checked } });
        updateWidthState();
      });
    }
    // 「記事の幅」は、新しい記事レイアウトか「本文を指定幅に収める」が ON のときだけ効く。状態に合わせて理由を示す。
    let widthSlider = null, widthNote = null, widthButtons = [];
    const updateWidthState = () => {
      if (!widthSlider) return;
      const on = (key) => inputs.get(key)?.checked === true;
      const inactive = !on("readableLayout") && !on("narrowContent");
      widthSlider.disabled = inactive;
      for (const button of widthButtons) button.disabled = inactive;
      widthNote.textContent = i18n(inactive ? "wikipedia_contentWidth_off"
        : on("narrowContent") ? "wikipedia_contentWidth_fixed" : "wikipedia_contentWidth_desc");
    };
    wikipediaAppearanceSetters.set("widthState", updateWidthState);
    const fonts = ["sans", "serif", ...WikipediaReader.FONTS.map(({ key }) => key)];
    const groups = [
      ["typography", [["theme", WikipediaReader.AVAILABLE_THEMES], ["headingFont", ["inherit", ...fonts]],
        ["font", fonts], ["fontSize", [14, 24, 1], [14, 16, 18]]]],
      ["layout", [["contentWidth", [640, 1200, 1], [680, 860, 1200]], ["lineHeight", [1.3, 2.4, 0.05]], ["linkStyle", ["underline", "color"]]]],
      ["display", [["articleStyle", ["full", "pictures", "text"]]]],
    ];
    for (const [group, fields] of groups) {
      const section = document.createElement("section"); section.className = "wikipedia-group";
      const heading = document.createElement("h3"); heading.className = "wikipedia-group-title";
      heading.textContent = i18n("wikipedia_group_" + group); section.append(heading);
      for (const [key, values, presets] of fields) {
        const row = document.createElement("div"); row.className = "wikipedia-option";
        const name = document.createElement("label"); name.textContent = i18n("wikipedia_" + key); row.append(name);
        const controls = document.createElement("div"); controls.className = "wikipedia-option-controls";
        if (["linkStyle", "articleStyle"].includes(key)) {
          name.id = "wikipedia-label-" + key;
          controls.id = "wikipedia-" + key;
          controls.classList.add("wikipedia-segments");
          controls.setAttribute("role", "radiogroup");
          controls.setAttribute("aria-labelledby", name.id);
          for (const value of values) {
            const choice = document.createElement("label"); choice.className = "wikipedia-segment";
            const radio = document.createElement("input"); radio.type = "radio";
            radio.name = "wikipedia-" + key; radio.value = value; radio.checked = appearance[key] === value;
            const caption = document.createElement("span"); caption.textContent = i18n("wikipedia_" + value);
            radio.addEventListener("change", () => {
              if (radio.checked) apply({ wikipediaAppearance: { [key]: value } });
            });
            choice.append(radio, caption); controls.append(choice);
          }
          row.append(controls); section.append(row);
          wikipediaAppearanceSetters.set(key, (value) => {
            for (const radio of controls.querySelectorAll("input")) radio.checked = radio.value === value;
          });
          if (["articleStyle", "linkStyle"].includes(key)) {
            const note = document.createElement("p"); note.className = "fr-desc wikipedia-option-note";
            note.id = "wikipedia-note-" + key; note.textContent = i18n("wikipedia_" + key + "_desc");
            controls.setAttribute("aria-describedby", note.id); section.append(note);
          }
          continue;
        }
        const numeric = typeof values[0] === "number";
        const input = document.createElement(numeric ? "input" : "select");
        input.id = "wikipedia-" + key; name.htmlFor = input.id;
        const output = document.createElement("output"); output.htmlFor = input.id;
        const presetButtons = [];
        if (numeric) {
          input.type = "range"; input.className = "range"; [input.min, input.max, input.step] = values.map(String);
          if (presets?.length) {
            const choices = document.createElement("div"); choices.className = "wikipedia-presets";
            choices.setAttribute("role", "group"); choices.setAttribute("aria-label", i18n("wikipedia_" + key));
            presets.forEach((value, index) => {
              const button = document.createElement("button"); button.type = "button";
              button.textContent = i18n(["wikipedia_small", "wikipedia_medium", "wikipedia_large"][index]);
              button.setAttribute("aria-label", `${button.textContent}: ${value} px`);
              button.addEventListener("click", () => { input.value = String(value); refresh(); save(); });
              presetButtons.push([button, value]); choices.append(button);
            });
            controls.append(choices);
          }
        } else {
          for (const value of values) {
            const option = document.createElement("option"); option.value = value;
            option.textContent = i18n("wikipedia_" + value.replaceAll("-", "_")); input.append(option);
          }
          if (key === "theme" && !values.includes(appearance.theme)) {
            const option = document.createElement("option"); option.value = appearance.theme;
            option.textContent = i18n("wikipedia_legacy_theme",
              i18n("wikipedia_" + appearance.theme.replaceAll("-", "_")));
            input.append(option);
          }
        }
        input.value = String(appearance[key]);
        const refresh = () => {
          output.textContent = numeric ? (key === "lineHeight"
            ? i18n("wikipedia_lineHeightValue", Number(input.value).toFixed(2)) : `${input.value} px`) : "";
          if (numeric) input.setAttribute("aria-valuetext", output.textContent);
          for (const [button, value] of presetButtons) button.setAttribute("aria-pressed", String(Number(input.value) === value));
        };
        const save = () => apply({ wikipediaAppearance: { [key]: numeric ? Number(input.value) : input.value } });
        input.addEventListener("input", () => {
          invalidateSettingOperation("wikipediaAppearance", key);
          refresh();
        });
        input.addEventListener("change", save);
        wikipediaAppearanceSetters.set(key, (value) => { input.value = String(value); refresh(); });
        refresh(); controls.append(input); if (numeric) controls.append(output); row.append(controls); section.append(row);
        if (key === "contentWidth") {
          const note = document.createElement("p"); note.className = "fr-desc wikipedia-option-note";
          note.id = "wikipedia-note-" + key;
          input.setAttribute("aria-describedby", note.id); section.append(note);
          // 幅と一緒に働くトグルは、幅のすぐ下に置く（保存キーは変えない）。
          const narrow = inputs.get("narrowContent")?.closest(".feature-row");
          if (narrow) section.append(narrow);
          widthSlider = input; widthNote = note; widthButtons = presetButtons.map(([button]) => button);
          updateWidthState();
        }
      }
      appearanceRoot.append(section);
    }
    // 外観だけを既定に戻す。機能トグルとマスターは変えない。
    document.getElementById("wikipediaReset")?.addEventListener("click", () => {
      const defaults = WikipediaReader.DEFAULT_APPEARANCE;
      for (const [key, value] of Object.entries(defaults)) wikipediaAppearanceSetters.get(key)?.(value);
      apply({ wikipediaAppearance: { ...defaults } });
    });
  }


  function buildXFeatureCategories() {
    _buildAccordionCategories(
      $xFeatureCategories, XCleaner.CATEGORIES, XCleaner.FEATURES,
      xFeatureInputs, "x-feature-", "feat_x_"
    );
    buildXFeatureDependencyNotes();
  }

  function buildXFeatureDependencyNotes() {
    _buildFeatureDependencyNotes(X_FEATURE_DEPENDENCIES, xFeatureInputs, xDependencyNotes, "feat_x_", "x-feature-");
  }

  /** 子機能の行へ「親に含まれる」旨の 1 行（初期は非表示）を足す。X / Instagram 共通。 */
  function _buildFeatureDependencyNotes(dependencies, inputs, notes, messageKeyPrefix, idPrefix) {
    for (const { parent, children } of dependencies) {
      const parentName = i18n(`${messageKeyPrefix}${parent}_label`);
      for (const child of children) {
        const text = inputs.get(child)?.closest(".feature-row")?.querySelector(".fr-text");
        if (!text) continue;
        const note = document.createElement("span");
        note.className = "fr-desc fr-dep-note";
        note.id = `${idPrefix}${child}-dep`;
        note.hidden = true;
        note.textContent = i18n("featureIncludedIn", parentName);
        text.appendChild(note);
        notes.set(child, note);
      }
    }
  }

  /**
   * 親が ON の間だけ子のスイッチを無効にして理由を示す。子の保存値は変えない
   * （親を OFF に戻せば元の値のまま操作できる）。説明（`-desc`）の関連付けは残し、注記を足す。
   */
  function _updateFeatureDependencies(dependencies, inputs, notes) {
    for (const { parent, children } of dependencies) {
      const included = inputs.get(parent)?.checked === true;
      for (const child of children) {
        const input = inputs.get(child);
        const note = notes.get(child);
        if (!input || !note) continue;
        input.disabled = included;
        note.hidden = !included;
        const descId = `${input.id}-desc`;
        const hasDesc = Boolean(note.parentElement?.querySelector(".fr-desc:not(.fr-dep-note)"));
        const ids = [hasDesc ? descId : "", included ? note.id : ""].filter(Boolean).join(" ");
        if (ids) input.setAttribute("aria-describedby", ids);
        else input.removeAttribute("aria-describedby");
      }
    }
  }

  function updateXFeatureDependencies() {
    _updateFeatureDependencies(X_FEATURE_DEPENDENCIES, xFeatureInputs, xDependencyNotes);
  }

  function updateXCleanerCountBadge() {
    updateCleanerPill($xCleanerPill, xFeatureInputs, $xCleanerToggle);
    // 親の変更・復元・外部からの更新のどれでもここを通るので、依存関係の表示もここで揃える。
    updateXFeatureDependencies();
  }
  function updateXCleanerDimState() { updateCleanerDim($xFeatureCategories, $xCleanerToggle); }

  /**
   * 調整タブ（#panelTune）の 2 セクションをサブタブで切り替えられるようにする。
   * Amazon は独立したカテゴリ（#panelAmazon）へ移したので、ここには含めない。
   * 保存済みのサブタブ id が "amazon" でも、ids に無いので selector が無視して先頭（オーディオ）のままになる。
   *
   * クリーナータブと違い「単一マスター + 動的 FEATURES」ではなく、オーディオ / 映像の
   * 2 つの静的セクション（各自マスタートグルを持つ）を縦積みしているため、
   * FEATURES ベースの _buildSubTabbedCategories ではなく、既存セクションの表示切替で実装する。
   * サブタブの見た目（.cat-subtabs / .cat-subtab）はクリーナーと共通の CSS を再利用する。
   * オーディオセクションは Firefox でも表示する (音量ブースターは MES 経路で提供、2026-07-02)。
   */
  function buildTuneSubTabs() {
    const panel = document.getElementById("panelTune");
    if (!panel) return;

    // icon は popup.html のアイコンスプライトの symbol id（`ic-<icon>`）。
    // id は POPUP_LAST_SUBTAB に保存される識別子なので、並び替えても変えない。
    const defs = [
      { id: "audio",  icon: "volume", labelKey: "groupAudio",  sectionId: "audioGroupSection" },
      { id: "video",  icon: "film",   labelKey: "groupVideo",  sectionId: "videoGroupSection" },
    ];

    const entries = defs
      .map((d) => ({ ...d, section: document.getElementById(d.sectionId) }))
      .filter((d) => d.section);
    if (entries.length === 0) return;

    const tablist = document.createElement("div");
    tablist.className = "cat-subtabs cat-subtabs--tune";
    tablist.setAttribute("role", "tablist");
    tablist.setAttribute("aria-label", i18n("tuneSubtabsAria"));

    const tabs = [];

    entries.forEach((e) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "cat-subtab";
      tab.setAttribute("role", "tab");

      const icon = createIcon(e.icon, "cat-subtab-icon ic");

      const label = document.createElement("span");
      label.className = "cat-subtab-label";
      label.textContent = i18n(e.labelKey);

      tab.append(icon, label);
      tabs.push(tab);
      tablist.appendChild(tab);
    });

    panel.insertBefore(tablist, panel.firstChild);
    bindSubTabControls(tablist, tabs, entries.map((entry) => entry.id), PopupTabs.TUNE,
      (i, on) => entries[i].section.classList.toggle("tune-section-hidden", !on));
  }

  // ----- 適用 -----
  async function apply(patch) {
    const seq = ++applySeq;
    // 別設定の操作を独立させ、同じサブ機能の新しい操作だけが古い復元を失効させる。
    const fields = Object.entries(patch).flatMap(([key, value]) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.keys(value).map((child) => [key, child]) : [[key, null]]);
    for (const field of fields) settingOperations.set(JSON.stringify(field), seq);
    let finish;
    const completion = new Promise((resolve) => { finish = resolve; });
    pendingSettingsOperations.add(completion);
    try {
      const res = await chrome.runtime.sendMessage({
        action: Actions.APPLY_SETTINGS,
        data: patch,
        syncGeneration: stored[StorageKeys.SETTINGS_SYNC_APPLIED] ?? null,
      });
      if (res?.ok) {
        if (seq === applySeq && seq > applyErrorSeq) showStatus(
          buildOkMessage(),
          "ok"
        );
        return fields.every((field) => settingOperations.get(JSON.stringify(field)) === seq);
      } else {
        if (await restoreFailedSettings(fields, seq)) {
          applyErrorSeq = applySeq;
          showStatus(i18n("applyError"), "error");
        }
      }
    } catch {
      if (await restoreFailedSettings(fields, seq)) {
        applyErrorSeq = applySeq;
        showStatus(i18n("applyError"), "error");
      }
    } finally {
      pendingSettingsOperations.delete(completion);
      finish();
    }
    return false;
  }

  async function waitForSettingsOperations() {
    // 失敗時の保存値再取得と通知まで待つ。待機中に始まった要求も完了対象に含める。
    while (pendingSettingsOperations.size) await Promise.all([...pendingSettingsOperations]);
  }

  function invalidateSettingOperation(key, child = null) {
    // ドラッグ中も、次のchangeによる保存を待たず以前の復元を失効させる。
    settingOperations.set(JSON.stringify([key, child]), null);
  }

  async function restoreFailedSettings(fields, seq) {
    const isCurrent = ([key, child]) => settingOperations.get(JSON.stringify([key, child])) === seq;
    if (!fields.some(isCurrent)) return false;
    const keys = [...new Set(fields.map(([key]) => key))];
    const notifications = new Map(keys.map((key) => [key, settingNotifications.get(key)]));
    let saved;
    try { saved = await chrome.storage.local.get(keys); }
    catch { return fields.some(isCurrent); } // 読取にも失敗した場合は保存値を推測しない。
    for (const [key, child] of fields) {
      if (settingOperations.get(JSON.stringify([key, child])) !== seq) continue;
      // get の処理中に届いた通知のほうが新しい。
      const notification = settingNotifications.get(key);
      const value = notification !== notifications.get(key) ? notification.newValue : saved[key];
      restoreSettingUi(key, value, child);
    }
    return fields.some(isCurrent);
  }

  function restoreSettingUi(key, value, child) {
    const masters = {
      searchFixerEnabled: $searchFixerToggle, amazonDeliveryTotalEnabled: $amazonDeliveryToggle,
      amazonRankingJumpEnabled: $amazonRankingJumpToggle, amazonMerchantInfoEnabled: $amazonMerchantInfoToggle,
      instagramCleanerEnabled: $instagramCleanerToggle, tiktokCleanerEnabled: $tiktokCleanerToggle,
      xCleanerEnabled: $xCleanerToggle, videoGammaEnabled: $videoGammaToggle,
      videoFillEnabled: $videoFillToggle, videoCropEnabled: $videoCropToggle, videoToolsEnabled: $videoToolsToggle, loupeEnabled: $loupeToggle,
      wikipediaEnabled: document.getElementById("wikipediaToggle"),
    };
    const features = {
      searchFixerFeatures: [featureInputs, SearchFixer], instagramCleanerFeatures: [igFeatureInputs, InstagramCleaner],
      tiktokCleanerFeatures: [ttFeatureInputs, TikTokCleaner], xCleanerFeatures: [xFeatureInputs, XCleaner],
    };
    if (masters[key]) masters[key].checked = value === true;
    else if (features[key]) {
      const [inputs, spec] = features[key];
      const input = inputs.get(child);
      if (input) input.checked = spec.mergeFeatures(value)[child] === true;
    } else if (key === "wikipediaFeatures") {
      const input = document.getElementById("wikipedia-feature-" + child);
      if (input) input.checked = WikipediaReader.mergeFeatures(value)[child] === true;
      wikipediaAppearanceSetters.get("widthState")?.();
    } else if (key === "wikipediaAppearance") {
      wikipediaAppearanceSetters.get(child)?.(WikipediaReader.normalizeAppearance(value)[child]);
    } else if (key === "searchFixerGridItems") $gridItemsSelect.value = String(SearchFixer.clampGridItems(value));
    else if (key === "videoGammaValue") {
      const gamma = VideoGamma.clampValue(value);
      $videoGammaSlider.value = String(VideoGamma.valueToSlider(gamma)); updateVideoGammaLabel(gamma);
    } else if (key === "videoFillMode") {
      videoFillMode = VideoFill.normalizeMode(value); updateVideoFillModeSegment(videoFillMode);
    } else if (key === "videoFillTarget") $videoFillTargetSelect.value = VideoFill.normalizeTarget(value);
    updateCleanerCountBadge(); updateCleanerDimState();
    updateIgCleanerCountBadge(); updateIgCleanerDimState();
    updateTtCleanerCountBadge(); updateTtCleanerDimState();
    updateXCleanerCountBadge(); updateXCleanerDimState();
    updateVideoGammaRowVisibility(); updateVideoFillRowVisibility(); updateLoupeRowVisibility();
    document.getElementById("wikipediaOptions").disabled = !document.getElementById("wikipediaToggle").checked;
    refreshCategoryStatus();
  }


  function buildOkMessage() {
    const parts = [];
    for (const [checkbox, messageKey] of [
      [$searchFixerToggle, "applyOkSearchFixer"],
      [$amazonDeliveryToggle, "applyOkAmazon"],
      [$amazonRankingJumpToggle, "applyOkAmazonRanking"],
      [$amazonMerchantInfoToggle, "applyOkAmazonMerchantInfo"],
      [$instagramCleanerToggle, "applyOkInstagram"],
      [$tiktokCleanerToggle, "applyOkTiktok"],
      [$xCleanerToggle, "applyOkX"],
      [document.getElementById("wikipediaToggle"), "tabWikipedia"],
      [$videoGammaToggle, "applyOkVideoGamma"],
      [$videoFillToggle, "applyOkVideoFill"],
      [$videoCropToggle, "applyOkVideoCrop"],
      [$videoToolsToggle, "applyOkVideoTools"],
      [$loupeToggle, "applyOkLoupe"],
    ]) {
      if (checkbox.checked) parts.push(i18n(messageKey));
    }
    if (parts.length === 0) return i18n("applyOkAllStopped");
    // ✓ 記号は通知の ::before が出すので本文には付けない。
    return parts.join(i18n("applyOkSeparator"));
  }

  // ----- 動画ガンマ補正 ヘルパー -----
  function currentVideoGammaValue() {
    return VideoGamma.sliderToValue($videoGammaSlider.value);
  }

  function updateVideoGammaLabel(value) {
    const v = VideoGamma.clampValue(value);
    $videoGammaValueLabel.textContent = v.toFixed(2);
    // スライダーの内部値はつまみの位置なので、画面と同じ値を読み上げさせる（音量・レンズサイズも同じ）。
    $videoGammaSlider.setAttribute("aria-valuetext", $videoGammaValueLabel.textContent);
  }

  function updateVideoGammaRowVisibility() {
    $videoGammaRow.classList.toggle("hidden", !$videoGammaToggle.checked);
  }

  // ----- 動画黒帯除去 ヘルパー -----
  // モニター選択ドロップダウンを VideoFill.PRESETS から optgroup 付きで構築する
  // （「縦横比」「解像度」の 2 グループ）。動画側の縦横比は content script が自動検出するので
  // ここで選ぶのは「お使いのモニター」だけ。
  function buildVideoFillTargetSelect() {
    for (const group of VideoFill.GROUPS) {
      const items = VideoFill.PRESETS.filter((p) => p.group === group.id);
      if (items.length === 0) continue;
      const og = document.createElement("optgroup");
      og.label = i18n(group.messageKey);
      for (const preset of items) {
        const o = document.createElement("option");
        o.value = preset.id;
        o.textContent = preset.label;
        og.appendChild(o);
      }
      $videoFillTargetSelect.appendChild(og);
    }
  }

  function updateVideoFillRowVisibility() {
    $videoFillRow.classList.toggle("hidden", !$videoFillToggle.checked);
  }

  function updateVideoFillModeSegment(mode) {
    const m = VideoFill.normalizeMode(mode);
    $videoFillModeSegment.querySelectorAll(".seg-btn").forEach((btn) => {
      const active = btn.dataset.mode === m;
      btn.classList.toggle("is-active", active);
      // 見た目だけでなく支援技術にも選択中のモードを伝える（ルーペの倍率ボタンと同じ属性）。
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  // ----- ルーペ ヘルパー -----
  function updateLoupeRowVisibility() {
    $loupeRow.classList.toggle("hidden", !$loupeToggle.checked);
  }

  /**
   * 倍率セグメントコントロールの選択状態を zoom 値に同期する。
   * 倍率バッジ風の sub-value 表示も同時に更新（"2.5×" 形式、ロケール非依存）。
   */
  function updateLoupeZoomSegment(zoom) {
    const z = Loupe.validateZoom(zoom);
    $loupeZoomSegment.querySelectorAll(".seg-btn").forEach((btn) => {
      const isMatch = Number(btn.dataset.zoom) === z;
      btn.classList.toggle("is-active", isMatch);
      btn.setAttribute("aria-pressed", String(isMatch));
    });
    $loupeZoomValue.textContent = `${z}×`;
  }

  function updateLoupeSizeLabel(size) {
    $loupeSizeValue.textContent = `${size}px`;
    $loupeSizeSlider.setAttribute("aria-valuetext", $loupeSizeValue.textContent);
  }

  // ----- 音量ブースター ヘルパー -----
  function updateVolumeLabel(v) {
    $volumeValue.textContent = `${v}%`;
    $volumeSlider.setAttribute("aria-valuetext", $volumeValue.textContent);
    refreshCategoryStatus();
  }

  /**
   * ± ボタンで音量を `delta`% 動かす。
   * スライダードラッグと同じ経路（ラベル更新 → 即送信）に合わせ、debounce は挟まず
   * 1 クリック 1 送信にする（連打しても最後の値で収束する）。
   */
  function nudgeVolume(delta) {
    const current = VolumeBooster.sliderPositionToPercent($volumeSlider.value);
    const next = VolumeBooster.nudgePercent(current, delta);
    if (next === current) return;  // 端に達していれば何もしない
    cancelVolumePush();
    $volumeSlider.value = String(VolumeBooster.percentToSliderPosition(next));
    updateVolumeLabel(next);
    updateVolumeStepButtons(next);
    pushVolumeNow(next).catch(logVolumeError("volume-nudge"));
  }

  /** 上限 / 下限に達した ± ボタンを無効化する（押しても何も起きない状態を見た目で示す）。 */
  function updateVolumeStepButtons(percent) {
    const p = VolumeBooster.clampValue(percent);
    const masterOff = !$volumeBoosterToggle.checked;
    if ($volumeDownBtn) $volumeDownBtn.disabled = masterOff || p <= VolumeBooster.MIN;
    if ($volumeUpBtn) $volumeUpBtn.disabled = masterOff || p >= VolumeBooster.MAX;
  }

  function setVolumeHint(text, isError = false) {
    $volumeHint.textContent = text ?? "";
    $volumeHint.className = isError ? "volume-hint error" : "volume-hint";
  }

  /**
   * input イベントごとに sendMessage する代わりに 120ms debounce してから送る。
   * スライダー連続ドラッグ時の getMediaStreamId 連打を抑制する。
   */
  let volumePushTimer = null;
  function scheduleVolumePush(value) {
    if (volumePushTimer) clearTimeout(volumePushTimer);
    volumePushTimer = setTimeout(() => {
      volumePushTimer = null;
      pushVolumeNow(value).catch(logVolumeError("slider-debounced"));
    }, 120);
  }

  function cancelVolumePush() {
    if (!volumePushTimer) return;
    clearTimeout(volumePushTimer);
    volumePushTimer = null;
  }

  /**
   * gain と各サブトグル状態を background に送って active tab に反映する。
   *
   * 音量ブースターは **tabCapture 経路一本** (background → offscreen の AudioContext)。URL に依らず
   * 全サイト一律で動き (EME 保護動画 Netflix / Prime Video 等も含む)、ホスト判定による経路分岐は
   * しない。`chrome.tabCapture.getMediaStreamId` は user gesture 必須なので、popup を開く操作が
   * ゲスチャを兼ねる (= popup を一度開かないと boost されない)。ブースト中のタブには Chrome の
   * 「このタブのコンテンツは共有されています」バナーが出る (tabCapture の仕様で抑止不可)。
   *
   * storage への音量関連キーの書き込み（SAVE_POPUP_STORAGE 経由）は boost トリガーではなく **永続化のみ** の役割: popup 再表示時の
   * スライダー / トグル復元と、background の autoApplyVolumeBooster (タブ切替時に既ブーストタブへ
   * 最新設定を再適用) が参照する。100% かつ全サブトグル OFF かつミュート OFF のときは background 側で
   * release されるため、ここではただ送るだけでよい。
   *
   * antiClip / nightMode / muted は現在のトグル状態を都度読み取るため、
   * トグルだけ変えて gain は据え置く操作も「pushVolumeNow(現在値)」で全反映できる。
   */
  async function pushVolumeNow(value) {
    if (!$volumeBoosterToggle.checked) return;
    // popup 側で必ず VolumeBooster.clampValue を通して storage に範囲外値が
    // 紛れ込むのを防ぐ (二重防御 /rere B1-S1-1)。
    const clamped = VolumeBooster.clampValue(value);
    // popup クローズ後の orphan await から戻ったときに DOM が detached になっている
    // ケースは storage 書き込みも副作用ゼロ路に倒して終了 (/rere B1-S2-1)。
    if (!document.body?.isConnected) return;
    // 音量関連キー (last gain + サブトグル 3 + ミュート) を storage に永続化 (popup 復元 + background の autoApplyVolumeBooster 用)。
    const volumeRecord = {
      [StorageKeys.VOLUME_BOOSTER_LAST_GAIN]: clamped,
      [StorageKeys.VOLUME_BOOSTER_ANTI_CLIP_ENABLED]: $volumeAntiClipToggle.checked,
      [StorageKeys.VOLUME_BOOSTER_NIGHT_MODE_ENABLED]: $volumeNightModeToggle.checked,
      [StorageKeys.VOLUME_BOOSTER_BASS_CUT_ENABLED]: $volumeBassCutToggle.checked,
      [StorageKeys.VOLUME_BOOSTER_MUTED_ENABLED]: volumeMuted,
    };
    if (VOLUME_BOOSTER_VIA_MES) {
      // Firefox MES 経路は音声制御メッセージを送らないため、EQ の live 値 (ドラッグ中含む) も
      // storage 経由で content script に届ける。Chrome 経路では message payload に載せ、
      // storage への EQ 永続化は commitEq の persistEq に任せる。self-write feedback 回避の
      // 非対称設計は維持される (popup 自身は EQ_GAINS / EQ_PREAMP の onChanged 同期をしない)。
      volumeRecord[StorageKeys.VOLUME_BOOSTER_EQ_ENABLED] = $volumeEqToggle.checked;
      volumeRecord[StorageKeys.VOLUME_BOOSTER_EQ_GAINS] = eqGains.slice();
      volumeRecord[StorageKeys.VOLUME_BOOSTER_EQ_PREAMP] = eqPreamp;
      volumeRecord[StorageKeys.VOLUME_BOOSTER_EQ_PRESET] = eqPreset;
    }
    // 保存完了は待たず、tabCapture の user gesture を伴う送信を続ける。
    savePopupStorage(volumeRecord).catch(logStorageError("volume-pushVolumeNow"));

    if (VOLUME_BOOSTER_VIA_MES) {
      // Firefox MES 経路: storage 書き込みが唯一のトリガー。全タブの volume-booster-mes.js が
      // storage.onChanged で自動適用するため、active tab 取得も音声制御メッセージも不要。
      setVolumeHint("");
      return;
    }

    // tabCapture 経路 (background → offscreen) で active tab を boost する (全サイト一律)。
    const tab = await getActiveHttpTab();
    if (!document.body?.isConnected) return;
    if (!tab) {
      setVolumeHint(i18n("volumeErrorUnsupportedPage"), true);
      return;
    }
    try {
      const res = await chrome.runtime.sendMessage({
        action: Actions.VOLUME_BOOSTER_SET_GAIN,
        data: {
          tabId: tab.id,
          gain: clamped,
          antiClip: $volumeAntiClipToggle.checked,
          nightMode: $volumeNightModeToggle.checked,
          bassCut: $volumeBassCutToggle.checked,
          muted: volumeMuted,
          eqEnabled: $volumeEqToggle.checked,
          eqGains: eqGains.slice(),
          eqPreamp,
        },
      });
      if (!document.body?.isConnected) return;
      if (res?.ok) {
        setVolumeHint("");
      } else {
        setVolumeHint(formatVolumeError(res?.error), true);
      }
    } catch {
      if (!document.body?.isConnected) return;
      setVolumeHint(i18n("volumeErrorCommunication"), true);
    }
  }

  /**
   * background が返すエラーコード文字列を、ユーザー向けの短いローカライズメッセージに翻訳する。
   * 不明なエラーは raw text を UI に漏らさず、汎用メッセージにフォールバックして
   * console.warn にだけ原文を出力する（開発時の調査は DevTools 経由で行う）。
   */
  function formatVolumeError(error) {
    if (!error) return i18n("volumeErrorUnsupportedPage");
    const s = String(error);
    if (s.includes("invalid-tab-id")) return i18n("volumeErrorInvalidTab");
    if (s.includes("offscreen-unavailable")) return i18n("volumeErrorOffscreenUnavailable");
    if (s.includes("invalid-stream-id")) return i18n("volumeErrorInvalidStream");
    // B1-B2 対策: getVolumeBoosterGain の await 中にタブが閉じられた race で
    // 「No tab with id」「Cannot find tab」等が返るケースを明示的に翻訳する。
    if (/no tab|cannot find.*tab|tab.*not found|invalid.*tab/i.test(s)) {
      return i18n("volumeErrorTabClosed");
    }
    if (/Tab capture not granted|user gesture/i.test(s)) {
      return i18n("volumeErrorUserGesture");
    }
    if (/cannot capture|chrome:|edge:/i.test(s)) {
      return i18n("volumeErrorUnsupportedPage");
    }
    if (/permission/i.test(s)) {
      return i18n("volumeErrorPermission");
    }
    // 不明なエラー: ユーザーには汎用メッセージのみ提示し、原文は DevTools console に。
    // raw error text を UI に出すと内部実装が漏れるため意図的に隠す。
    console.warn("[WebViewingAssist popup] Unknown volume error:", s);
    return i18n("volumeErrorUnknown");
  }

  function updateVolumeBoosterDimState() {
    const off = !$volumeBoosterToggle.checked;
    // OFF のあいだは詳細設定を畳み、代わりに 1 行の案内を出す（#videoGammaRow と同じ .hidden 方式）。
    $volumeRow.classList.toggle("hidden", off);
    $volumeOffNote.hidden = !off;
    $volumeRow.classList.toggle("volume-disabled", off);
    $volumeSlider.disabled = off;
    $volumeAntiClipToggle.disabled = off;
    $volumeNightModeToggle.disabled = off;
    $volumeBassCutToggle.disabled = off;
    if ($volumeEqToggle) $volumeEqToggle.disabled = off;
    updateEqPanelState();
    if ($volumeMuteBtn) $volumeMuteBtn.disabled = off;
    updateVolumeStepButtons(VolumeBooster.sliderPositionToPercent($volumeSlider.value));
  }

  /**
   * ミュートボタンの視覚状態を volumeMuted に同期する。
   * - aria-pressed: スクリーンリーダ向けトグル状態（クリック挙動と一致させる）
   * - aria-label / title: ON/OFF で意味を切替（i18n キーは ja/en で両方提供）
   * - icon: スプライトの ic-volume ⇄ ic-mute を <use href> の差し替えで反転
   * - クラス: CSS の [aria-pressed="true"] セレクタで warn 色に切替
   */
  function updateMuteBtnVisual() {
    if (!$volumeMuteBtn) return;
    $volumeMuteBtn.setAttribute("aria-pressed", volumeMuted ? "true" : "false");
    const ariaKey = volumeMuted ? "volumeMuteAriaOn" : "volumeMuteAriaOff";
    const titleKey = volumeMuted ? "volumeMuteTitleOn" : "volumeMuteTitleOff";
    const ariaLabel = i18n(ariaKey);
    const title = i18n(titleKey);
    if (ariaLabel) $volumeMuteBtn.setAttribute("aria-label", ariaLabel);
    if (title) $volumeMuteBtn.setAttribute("title", title);
    const muteUse = $volumeMuteIcon && $volumeMuteIcon.querySelector("use");
    if (muteUse) muteUse.setAttribute("href", volumeMuted ? "#ic-mute" : "#ic-volume");
  }

  /**
   * tabCapture が動作するのは http(s):// タブのみ。
   * activeTab permission 経由で active tab を取得し、URL 判定で弾く。
   */
  async function getActiveHttpTab() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!tab?.id) return null;
      const url = tab.url ?? "";
      if (!url.startsWith("http://") && !url.startsWith("https://")) return null;
      return tab;
    } catch {
      return null;
    }
  }

  function showStatus(msg, type) {
    $status.textContent = msg;
    // CSS が描くのは ok / error の 2 種だけ。それ以外は不可視になるので見た目をここで寄せる。
    const tone = { warn: "error", "": "ok" }[type] ?? type;
    $status.className = "footer-status " + tone;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = null;
    // 失敗は次の通知で置き換わるまで残し、操作位置でも読み取れるようにする。
    if (type === "error") return;
    // 警告は文を読める長さだけ出して消す（残し続けると、直した後も下端の帯が操作部品に重なる）。
    statusTimer = setTimeout(() => {
      $status.textContent = "";
      $status.className = "footer-status";
      statusTimer = null;
    }, type === "warn" ? 5000 : 1500);
  }

  // ============================================================
  // ===== カラーピッカーの関数群 =====
  // ============================================================

  /**
   * EyeDropper API を起動して画面上の色を採取する。
   *
   * 注意: ポップアップは focus を失うと閉じる挙動があるため、結果が出たらすぐ
   * `chrome.storage.local.set` でストレージに永続化してから UI 更新へ進む。
   * 万が一 .then 経路で popup が死んでも、ストレージは reload 後に復旧できる。
   */
  async function onPick() {
    if ($pickBtn.disabled) return;
    $pickBtn.disabled = true;
    $pickerNote.classList.remove("is-error");
    $pickerNote.textContent = i18n("pickerNoteActive");

    try {
      const dropper = new EyeDropper();
      const res = await dropper.open();
      const hex = normalizeHex(res?.sRGBHex);
      if (!hex) throw new Error("invalid_color");

      const entry = { hex, ts: Date.now() };
      // 先にストレージへ書く（popup が消えても復旧可能）
      try {
        // 削除の保留中なら先に確定し、追加した色が後から消されないようにする。
        if (!(await commitPendingClear())) {
          // 削除の失敗は通知済み。追加へ進まず、取った色の表示だけ行う。
          setCurrentColor(hex);
          return;
        }
        await updateHistory("add", entry);
      } catch {
        setCurrentColor(hex, { time: entry.ts });
        $pickerNote.classList.add("is-error");
        $pickerNote.textContent = i18n("pickerHistorySaveFailed");
        return;
      }
      setCurrentColor(hex, { time: entry.ts });
      renderHistory();

      // 既定形式で自動コピー（クリップボード書き込みは EyeDropper のユーザー
      // ジェスチャ範囲内なので Permission policy 下でも通る）
      const { text, label } = formatColor(hex, defaultFormat, { includeHash: hexIncludeHash });
      try {
        await navigator.clipboard.writeText(text);
        showStatus(i18n("pickerCopyOk", label, text), "ok");
      } catch {
        showStatus(i18n("pickerCopyFail", label, text), "warn");
      }
      $pickerNote.classList.remove("is-error");
      $pickerNote.textContent = i18n("pickerNoteRetake");
    } catch (err) {
      // ユーザーがキャンセル (AbortError) は静かに戻す
      if (err && err.name === "AbortError") {
        $pickerNote.textContent = i18n("pickerNoteCancelled");
      } else {
        $pickerNote.classList.add("is-error");
        $pickerNote.textContent = i18n("pickerNoteFailed");
      }
    } finally {
      $pickBtn.disabled = false;
    }
  }

  /** 履歴の全削除。画面だけ先に空にして、Undo の猶予のあいだは background へ削除を送らない。 */
  function onClearHistory() {
    // 保留中の二重押しと、空の履歴への操作は何もしない（削除要求を 2 回送らない）。
    if (pendingClear || history.length === 0) return;
    pendingClear = {
      snapshot: history,
      external: null,
      hex: currentHex,
      timer: setTimeout(() => { void commitPendingClear(); }, UNDO_WINDOW_MS),
    };
    history = [];
    setEmptyState();
    renderHistory();
    $undoToastText.textContent = i18n("historyClearedToast");
    $undoToast.hidden = false;
    // 削除ボタンは空になって無効化されるので、キーボード操作が途切れないよう Undo へ移す。
    $undoToastBtn.focus();
  }

  function hideUndoToast() {
    $undoToast.hidden = true;
    $undoToastText.textContent = "";
  }

  /** 削除前の画面（履歴と表示中の色）へ戻す。 */
  function restoreClearedView(pending) {
    history = pending.external ?? pending.snapshot;
    if (pending.hex) {
      setCurrentColor(pending.hex, { time: history[findHistoryIndex(history, pending.hex)]?.ts ?? null });
    }
    renderHistory();
  }

  /** Undo: 削除は background へ送っていないので、画面を戻して保留を捨てるだけでよい。 */
  function undoPendingClear() {
    const pending = pendingClear;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingClear = null;
    hideUndoToast();
    restoreClearedView(pending);
    $clearHistoryBtn.focus();
  }

  /**
   * 保留中の削除を確定する（時間切れ・カテゴリ移動・色の追加の前に呼ぶ）。
   * 保留が無ければ何もしない。保存に失敗したら画面を元へ戻して通知する（storage は変わっていない）。
   * @returns {Promise<boolean>} 保留が無い、または削除できたら true
   */
  async function commitPendingClear() {
    const pending = pendingClear;
    if (!pending) return true;
    clearTimeout(pending.timer);
    pendingClear = null;
    // Undo ボタンにフォーカスがあるまま帯が消えると body へ落ちる。確定直後は履歴が空で削除ボタンが
    // 無効なので、そこへは戻さず、履歴の見出し（tabindex=-1）へ移す。
    const hadFocus = document.activeElement === $undoToastBtn;
    hideUndoToast();
    if (hadFocus) {
      const target = $clearHistoryBtn.disabled ? document.getElementById("historyHeading") : $clearHistoryBtn;
      target?.focus();
    }
    // 保留中に他所で履歴が変わっていたら、他所で増えた色まで消さないよう削除を送らず、他所の履歴を見せる。
    if (pending.external) {
      restoreClearedView(pending);
      showStatus(i18n("pickerHistoryChangedElsewhere"), "warn");
      return true;
    }
    // 確定済みだが送信が済んでいない間は印を立て、閉じる時点で直送できるようにする。
    clearUnsent = true;
    try {
      await updateHistory("clear");
      return true;
    } catch {
      restoreClearedView(pending);
      showStatus(i18n("pickerHistorySaveFailed"), "error");
      return false;
    } finally {
      clearUnsent = false;
    }
  }

  /**
   * popup を閉じるときの確定。結果を待てないので、キューを通さず削除要求をその場で送る。
   * 保留中のほか、確定済みでも書き込みキューの順番待ちで未送信の削除（clearUnsent）も直送する。
   * キュー内の先行の追加より先に届く場合があるが、削除は冪等で、閉じる時点では削除の意図を優先する。
   */
  function flushPendingClearOnClose() {
    const pending = pendingClear;
    if (!pending && !clearUnsent) return;
    if (pending) {
      clearTimeout(pending.timer);
      pendingClear = null;
      // 通常のタブで非表示になっただけの場合に、確定済みの「元に戻す」帯が残らないよう閉じる。
      hideUndoToast();
      // 保留中に他所で履歴が変わっていたら、確定時と同じく削除を送らない。
      if (pending.external) return;
    }
    try {
      Promise.resolve(chrome.runtime.sendMessage({ action: "UPDATE_COLOR_HISTORY", operation: "clear" })).catch(() => {});
    } catch { /* 拡張機能の接続が切れていれば送れない。閉じる途中なので何もできない */ }
  }

  async function onFormatChange(ev) {
    const next = ev.target.value;
    if (!ColorPicker.isValidFormat(next)) return;
    defaultFormat = next;
    applyDefaultFormatHighlight();
    await savePopupStorage({ [StorageKeys.COLOR_PICKER_DEFAULT_FORMAT]: defaultFormat })
      .catch(logStorageError("picker-default-format"));
  }

  async function onHexHashChange() {
    hexIncludeHash = $hexHashCheck.checked;
    await savePopupStorage({ [StorageKeys.COLOR_PICKER_HEX_HASH]: hexIncludeHash })
      .catch(logStorageError("picker-hex-hash"));
  }

  async function onCopyClick(ev) {
    const btn = ev.currentTarget;
    if (btn.disabled || !currentHex) return;
    const fmt = btn.dataset.copy;
    if (!ColorPicker.isValidFormat(fmt)) return;
    const { text, label } = formatColor(currentHex, fmt, { includeHash: hexIncludeHash });
    try {
      await navigator.clipboard.writeText(text);
      const glyph = btn.querySelector(".copy-btn-glyph");
      if (glyph) {
        // 押した結果を記号ではなく文字で返す（"✓" だけだと成功したのか分からない）
        btn.classList.add("is-copied");
        glyph.textContent = i18n("copyBtnDone") || glyph.textContent;
        setTimeout(() => {
          btn.classList.remove("is-copied");
          glyph.textContent = i18n("copyBtnLabel") || glyph.textContent;
        }, 1100);
      }
      showStatus(i18n("copyOkToast", label, text), "ok");
    } catch {
      showStatus(i18n("copyFailToast"), "warn");
    }
  }

  /**
   * 値欄への手入力。読めた時点で即プレビュー（swatch / 他 2 欄 / pill を更新）し、
   * storage には書かない。読めない途中入力は枠だけ警告表示にして値は消さない。
   */
  function onValueInput(ev) {
    const input = ev.currentTarget;
    const raw = input.value.trim();
    if (raw === "") {
      input.classList.remove("is-invalid");
      return;
    }
    const hex = ColorPicker.parseColorInput(raw);
    if (!hex) {
      input.classList.add("is-invalid");
      return;
    }
    input.classList.remove("is-invalid");
    // 未確定のプレビューなので採取時刻は持たせない（No. / 時刻は "—" になる）
    setCurrentColor(hex, { time: null, source: input });
  }

  /**
   * 貼り付けは欄まるごと差し替える。キャレット位置への部分挿入を許すと
   * "#c0605a#c0605a" のような読めない値になり、咄嗟に確認したいという用途を壊すため。
   * 読めない文字列はブラウザ既定の貼り付けに任せ、input ハンドラで警告表示に倒す。
   */
  function onValuePaste(ev) {
    const text = ev.clipboardData?.getData("text");
    if (!text) return;
    const hex = ColorPicker.parseColorInput(text);
    if (!hex) return;
    ev.preventDefault();
    setCurrentColor(hex, { time: null });
  }

  /** Enter で「履歴に保存」まで確定する（見るだけなら押さなくてよい）。 */
  function onValueKeydown(ev) {
    if (ev.key !== "Enter") return;
    ev.preventDefault();
    const input = ev.currentTarget;
    const hex = ColorPicker.parseColorInput(input.value);
    if (!hex) {
      input.classList.add("is-invalid");
      showStatus(i18n("pickerInputInvalid"), "warn");
      return;
    }
    commitInputColor(hex);
  }

  /** 欄を離れたら現在色の正規表記へ戻す（読めない値が残り続けないように）。 */
  function onValueBlur() {
    syncValueInputs(currentHex);
  }

  // ---------- 調色パレット ----------

  /**
   * パレットの HSV を確定して現在色に反映する。ドラッグ中に何度も呼ばれるので
   * storage には書かない（保存は「この色を履歴に保存」ボタン / 値欄の Enter）。
   */
  function applyPaletteHsv({ h, s, v }) {
    const clamp = (n, max) => Math.min(max, Math.max(0, Math.round(Number(n) || 0)));
    paletteHsv = { h: clamp(h, 360) % 360, s: clamp(s, 100), v: clamp(v, 100) };
    const hex = ColorPicker.rgbToHex(
      ColorPicker.hsvToRgb(paletteHsv.h, paletteHsv.s, paletteHsv.v)
    );
    // 調色の途中経過なので採取時刻は持たせない（No. / 時刻は "—" のまま）
    setCurrentColor(hex, { time: null, fromPalette: true });
  }

  /** パレットの見た目（純色グラデ / つまみ位置 / 色相スライダー / pill / ボタン活性）を現在値に合わせる。 */
  function renderPalette() {
    const pure = ColorPicker.rgbToHex(ColorPicker.hsvToRgb(paletteHsv.h, 100, 100));
    $paletteArea.style.setProperty("--palette-hue", pure);
    $paletteThumb.style.left = `${paletteHsv.s}%`;
    $paletteThumb.style.top = `${100 - paletteHsv.v}%`;
    if ($paletteHue.value !== String(paletteHsv.h)) $paletteHue.value = String(paletteHsv.h);
    // 各軸は標準 range として操作でき、2D 面・色コード入力とも同じ HSV を共有する。
    for (const [input, value, $out] of [
      [$paletteSaturation, paletteHsv.s, $paletteSaturationValue],
      [$paletteBrightness, paletteHsv.v, $paletteBrightnessValue],
    ]) {
      input.value = String(value);
      const text = i18n("palettePercentValue", String(value)) || `${value}%`;
      input.setAttribute("aria-valuetext", text);
      $out.textContent = text;
    }
    // 色相は度で表示する（° は全言語共通の記号）。
    const hueText = `${paletteHsv.h}°`;
    $paletteHue.setAttribute("aria-valuetext", hueText);
    $paletteHueValue.textContent = hueText;
    const paletteText = currentHex
      ? i18n("palettePillValue", String(paletteHsv.h), String(paletteHsv.s), String(paletteHsv.v)) ||
        `${paletteHsv.h}° / ${paletteHsv.s}% / ${paletteHsv.v}%`
      : "— — —";
    if ($palettePill.textContent !== paletteText) $palettePill.textContent = paletteText;
    $paletteAddBtn.disabled = !currentHex;
    $paletteResetBtn.disabled = !paletteBaseHex || paletteBaseHex === currentHex;
  }

  /** ポインタ座標 → 彩度（横）・明度（縦）。色相はスライダー側が持つので変えない。 */
  function paletteFromPointer(ev) {
    const rect = $paletteArea.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const s = ((ev.clientX - rect.left) / rect.width) * 100;
    const v = 100 - ((ev.clientY - rect.top) / rect.height) * 100;
    applyPaletteHsv({ h: paletteHsv.h, s, v });
  }

  function onPalettePointerDown(ev) {
    ev.preventDefault();
    palettePointerId = ev.pointerId;
    // エリア外へドラッグしても追従させるため pointer capture を取る。
    // 取得可否はドラッグ継続の条件にしない（capture が張れない環境でも
    // エリア内のドラッグは palettePointerId だけで成立させる）。
    try {
      $paletteArea.setPointerCapture(ev.pointerId);
    } catch {
      /* capture 不可でも続行 */
    }
    $paletteArea.focus();
    paletteFromPointer(ev);
  }

  function onPalettePointerMove(ev) {
    if (palettePointerId !== ev.pointerId) return;
    // capture が張れない環境でエリア外に pointerup が落ちた場合の取りこぼし対策。
    // ボタンが離れていたらドラッグ終了とみなす（押していないのに追従するのを防ぐ）。
    if (ev.buttons === 0) {
      palettePointerId = null;
      return;
    }
    paletteFromPointer(ev);
  }

  function onPalettePointerUp(ev) {
    if (palettePointerId !== ev.pointerId) return;
    palettePointerId = null;
    try {
      if ($paletteArea.hasPointerCapture(ev.pointerId)) {
        $paletteArea.releasePointerCapture(ev.pointerId);
      }
    } catch {
      /* 解放済み / capture 未取得なら何もしない */
    }
  }

  /** 矢印キーで彩度・明度を微調整（Shift で 10 刻み）。 */
  function onPaletteKeydown(ev) {
    const step = ev.shiftKey ? 10 : 1;
    let { s, v } = paletteHsv;
    if (ev.key === "ArrowLeft") s -= step;
    else if (ev.key === "ArrowRight") s += step;
    else if (ev.key === "ArrowUp") v += step;
    else if (ev.key === "ArrowDown") v -= step;
    else return;
    ev.preventDefault();
    applyPaletteHsv({ h: paletteHsv.h, s, v });
  }

  function onPaletteHueInput(ev) {
    applyPaletteHsv({ h: Number(ev.target.value), s: paletteHsv.s, v: paletteHsv.v });
  }

  function onPaletteAdd() {
    if (!currentHex) return;
    commitInputColor(currentHex);
  }

  function onPaletteReset() {
    if (!paletteBaseHex) return;
    // fromPalette を渡さないので paletteHsv / paletteBaseHex も基準色へ再同期される
    setCurrentColor(paletteBaseHex, { time: null });
  }

  /** 入力された色を履歴へ追加して永続化する。 */
  async function commitInputColor(hex) {
    const norm = normalizeHex(hex);
    if (!norm) return;
    const entry = { hex: norm, ts: Date.now() };
    try {
      // 削除の保留中なら先に確定し、追加した色が後から消されないようにする。
      // 失敗の通知を残したまま、追加へ進まない。
      if (!(await commitPendingClear())) return;
      await updateHistory("add", entry);
    } catch {
      showStatus(i18n("pickerHistorySaveFailed"), "error");
      return;
    }
    setCurrentColor(norm, { time: entry.ts });
    renderHistory();
    showStatus(i18n("pickerInputAdded", norm.toUpperCase()), "ok");
  }

  async function onHistoryClick(ev) {
    const btn = ev.target.closest(".history-chip");
    if (!btn) return;
    const hex = normalizeHex(btn.getAttribute("data-hex"));
    if (!hex) return;
    const ts = Number(btn.getAttribute("data-ts"));
    setCurrentColor(hex, { time: Number.isFinite(ts) ? ts : null });

    // 履歴クリックでも既定形式で自動コピー
    const { text, label } = formatColor(hex, defaultFormat, { includeHash: hexIncludeHash });
    try {
      await navigator.clipboard.writeText(text);
      showStatus(i18n("copyOkToast", label, text), "ok");
    } catch {
      // コピーできなかった値は、手で写せるよう失敗の文の後ろに添える。
      showStatus(`${i18n("copyFailToast")} ${i18n("copyToast", label, text)}`, "warn");
    }
  }

  function applyDefaultFormatHighlight() {
    const rows = $valueList.querySelectorAll(".value-row");
    rows.forEach((row) => {
      row.dataset.default = row.dataset.fmt === defaultFormat ? "true" : "false";
    });
  }

  function setEmptyState() {
    currentHex = null;
    $specimenCard.classList.add("is-empty");
    document.documentElement.style.removeProperty("--pigment");
    syncValueInputs(null);
    paletteHsv = { h: 0, s: 0, v: 0 };
    paletteBaseHex = null;
    renderPalette();
    // i18n が引けない異常時でも欄が空白にならないよう "—" に倒す
    $specimenNo.textContent = i18n("specimenNoEmpty") || "—";
    $specimenTime.textContent = i18n("specimenTimeEmpty") || "—";
    $specimenPill.textContent = i18n("specimenPillEmpty") || "—";
    for (const btn of $copyBtns) btn.disabled = true;
  }

  /**
   * 3 つの値欄を指定色の表記で埋め直す。`source` に渡した入力欄だけは書き換えない
   * （入力中の欄を上書きするとキャレット位置が飛んで打ち込めなくなるため）。
   * hex が null なら全欄を空にして placeholder を見せる。
   */
  function syncValueInputs(hex, { source = null } = {}) {
    const norm = hex ? normalizeHex(hex) : null;
    if (!norm) {
      for (const input of $valueInputs) {
        input.value = "";
        input.classList.remove("is-invalid");
      }
      return;
    }
    const rgb = hexToRgb(norm);
    const hsl = rgbToHsl(rgb);
    const texts = {
      hex: norm.toUpperCase(),
      rgb: `${rgb.r}, ${rgb.g}, ${rgb.b}`,
      hsl: `${hsl.h}°, ${hsl.s}%, ${hsl.l}%`,
    };
    for (const input of $valueInputs) {
      input.classList.remove("is-invalid");
      if (input === source) continue;
      input.value = texts[input.dataset.fmtInput] ?? "";
    }
  }

  /**
   * 現在色を差し替えて「現在の色」カード全体（swatch / 値欄 / パレット / pill）を更新する。
   *
   * @param {string} hex "#rrggbb"
   * @param {object} [opts]
   * @param {number|null} [opts.time] 採取時刻。null なら未確定プレビュー扱いで "—" 表示
   * @param {HTMLElement|null} [opts.source] 入力中の値欄（その欄だけ書き換えない）
   * @param {boolean} [opts.fromPalette] パレット操作由来なら true（パレット位置を再計算しない）
   */
  function setCurrentColor(hex, { time = Date.now(), source = null, fromPalette = false } = {}) {
    const norm = normalizeHex(hex);
    if (!norm) return;
    currentHex = norm;
    $specimenCard.classList.remove("is-empty");

    document.documentElement.style.setProperty("--pigment", norm);

    syncValueInputs(norm, { source });
    if (!fromPalette) {
      // 外から入ってきた色（採取 / 貼り付け / 履歴 / リセット）はパレットの基準点になる
      paletteHsv = ColorPicker.hexToPaletteHsv(norm, paletteHsv);
      paletteBaseHex = norm;
    }
    renderPalette();

    renderCurrentHistory(time);
    const specimenPill = norm.toUpperCase();
    if ($specimenPill.textContent !== specimenPill) $specimenPill.textContent = specimenPill;
    for (const btn of $copyBtns) btn.disabled = false;
  }

  function renderCurrentHistory(time = history[findHistoryIndex(history, currentHex)]?.ts ?? null) {
    if (!currentHex) return;
    // 履歴に入っている色は「履歴 01」、未保存のプレビューは「未保存」と言い切る
    // （旧 "No. — —" は履歴番号なのか何なのか伝わらなかった）
    const idx = findHistoryIndex(history, currentHex);
    const no = String(idx + 1).padStart(2, "0");
    const specimenNo =
      idx >= 0
        ? i18n("specimenNoSaved", no) || `No. ${no}`
        : i18n("specimenNoEmpty") || "—";
    if ($specimenNo.textContent !== specimenNo) $specimenNo.textContent = specimenNo;
    const specimenTime = Number.isFinite(time) && time >= 0 && Number.isFinite(new Date(time).getTime())
      ? i18n("specimenTimeSaved", formatTime(time)) || formatTime(time)
      : i18n("specimenTimeEmpty") || "—";
    if ($specimenTime.textContent !== specimenTime) $specimenTime.textContent = specimenTime;
  }

  function renderHistory() {
    const limit = ColorPicker.HISTORY_LIMIT;
    $historyCount.textContent = `${history.length} / ${limit}`;
    $clearHistoryBtn.disabled = history.length === 0;

    if (history.length === 0) {
      $historyGrid.replaceChildren();
      $historyGrid.classList.add("hidden");
      $historyEmpty.classList.remove("hidden");
      return;
    }
    $historyGrid.classList.remove("hidden");
    $historyEmpty.classList.add("hidden");

    const items = history.map((entry, idx) => {
      const li = document.createElement("li");
      li.className = "history-item";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "history-chip";
      btn.style.background = entry.hex;
      btn.dataset.hex = entry.hex;
      btn.dataset.ts = String(entry.ts);
      const hexUpper = entry.hex.toUpperCase();
      btn.title = i18n("historyChipTitle", hexUpper, formatTime(entry.ts));
      btn.setAttribute("aria-label", i18n("historyChipAria", hexUpper));

      const meta = document.createElement("span");
      meta.className = "history-meta";
      meta.textContent = String(idx + 1).padStart(2, "0");

      li.append(btn, meta);
      return li;
    });
    $historyGrid.replaceChildren(...items);
  }
});

// ============================================================================
// カラーピッカー: 純関数ヘルパー（DOM/storage に依存しないので IIFE 外に切り出し）
// ============================================================================

/**
 * 受け取った任意の値を `#rrggbb` 6 桁小文字形式に正規化する。不正な入力は null。
 * 実体は actions.js の `ColorPicker.normalizeHex`（値欄の貼り付け解釈 `parseColorInput` と
 * 同じ判定を使うため単一情報源に寄せている）。popup 内の呼び出し名だけ従来どおり残す。
 */
function normalizeHex(value) {
  return ColorPicker.normalizeHex(value);
}

/** "#rrggbb" → {r,g,b} (各 0..255 整数)。不正値は黒を返す。 */
function hexToRgb(hex) {
  const norm = normalizeHex(hex) || "#000000";
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

/**
 * sRGB 0..255 → HSL（h 0..360 整数、s,l 0..100 整数）の変換。
 * W3C CSS Color Module の標準アルゴリズムを実装した独自関数（数学変換）。
 */
function rgbToHsl({ r, g, b }) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
  }
  return {
    h: Math.round(h),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

/** HEX を指定形式の文字列にフォーマット（"#RRGGBB" / "rgb(...)" / "hsl(...)"）。 */
function formatColor(hex, fmt, { includeHash = true } = {}) {
  const norm = normalizeHex(hex) || "#000000";
  if (fmt === "rgb") {
    const { r, g, b } = hexToRgb(norm);
    return { text: `rgb(${r}, ${g}, ${b})`, label: "RGB" };
  }
  if (fmt === "hsl") {
    const { h, s, l } = rgbToHsl(hexToRgb(norm));
    return { text: `hsl(${h}, ${s}%, ${l}%)`, label: "HSL" };
  }
  const upper = norm.toUpperCase();
  return { text: includeHash ? upper : upper.slice(1), label: "HEX" };
}

/** 不正/欠損エントリを除外して新しい順に最大 HISTORY_LIMIT 件を返す（重複は先勝ち）。 */
function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const hex = normalizeHex(entry.hex);
    if (!hex || seen.has(hex)) continue;
    const ts = entry.ts == null ? NaN : Number(entry.ts);
    seen.add(hex);
    out.push({ hex, ts: Number.isFinite(ts) && ts >= 0 ? ts : null });
    if (out.length >= ColorPicker.HISTORY_LIMIT) break;
  }
  return out;
}

/** 履歴配列の中で指定 HEX が何番目（0 始まり）かを返す。見つからなければ -1。 */
function findHistoryIndex(list, hex) {
  const norm = normalizeHex(hex);
  if (!norm) return -1;
  return list.findIndex((it) => it.hex === norm);
}

/** タイムスタンプを popup 用にコンパクトな文字列にする。当日は HH:mm のみ。 */
function formatTime(ts) {
  if (!Number.isFinite(ts)) return "—";
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return "—";
  const pad = (n) => String(n).padStart(2, "0");
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getMonth() + 1}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
