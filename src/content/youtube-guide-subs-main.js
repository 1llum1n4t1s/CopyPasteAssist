// YouTube 左ナビの登録チャンネル一覧のページ側リーダー（MAIN world）。権限 API・通信・保存を持たない。
//
// なぜ MAIN world か:
//   並べ替え種別（data.sort）とライブ配信中・新着の印は Polymer の guide 要素の `.data` にしかなく、
//   isolated world からは読めない。ここで読み取り、postMessage で isolated 側へ渡す。
//   guide の形は 2 通りある:
//     - 旧: 登録チャンネルが独立した ytd-guide-section-renderer（data.sort が CHANNEL_*）
//     - 新（2026-12〜）: guide 全体が 1 つの ytd-guide-section-renderer になり、登録チャンネルはその中の
//       ytd-guide-collapsible-section-entry-renderer（data.headerEntry が登録チャンネルの見出し、
//       data.sectionItems が項目）。data.sort は無いため sort は SORT_UNKNOWN で返す。
//
// 動作:
//   - isolated world からの request（UUID の id 付き）に対して、登録チャンネル section の項目を
//     guide データの順で guide-subs として返す。DOM・イベント・通信・保存には一切触れない。
(() => {
  "use strict";
  const CHANNEL = "__cpa_youtube_guide_subs_v1";
  if (window.__cpaYoutubeGuideSubsMainLoaded) return;
  window.__cpaYoutubeGuideSubsMainLoaded = true;
  if (window !== window.top) return;

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const MAX_ENTRIES = 500;
  const MAX_DEPTH = 10;
  const MAX_NODES = 20000;
  const NEW_CONTENT = "GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT";
  // 新しい guide には並べ替え種別が無い。actions.js の SearchFixer.GUIDE_SORT_UNKNOWN と一致させる。
  const SORT_UNKNOWN = "GUIDE_SORT_UNKNOWN";
  // 新しい guide の登録チャンネル見出し（ロケール非依存の印）。
  const SUBS_HEADER_ID = "subscriptions-channels-header";
  const SUBS_BROWSE_ID = "FEsubscriptions";
  // 「もっと見る / 折りたたむ」の操作項目。登録チャンネルではない（browseId は FEchannels）。
  const SKIP_KEYS = new Set(["expanderItem", "collapserItem"]);

  const str = (value) => (typeof value === "string" ? value : "");

  function textOf(title) {
    if (!title || typeof title !== "object") return str(title);
    if (typeof title.simpleText === "string") return title.simpleText;
    return Array.isArray(title.runs) ? title.runs.map((run) => str(run?.text)).join("") : "";
  }

  function avatarOf(thumbnail) {
    const list = Array.isArray(thumbnail?.thumbnails) ? thumbnail.thumbnails : [];
    let best = "";
    let width = -1;
    for (const item of list) {
      const url = str(item?.url);
      const w = Number.isFinite(item?.width) ? item.width : 0;
      if (url && w > width) { best = url; width = w; }
    }
    return best;
  }

  /** guideEntryRenderer をチャンネル項目へ変換する（チャンネルでなければ null）。 */
  function toEntry(renderer) {
    const nav = renderer?.navigationEndpoint;
    const id = nav?.browseEndpoint?.browseId;
    if (typeof id !== "string" || !id.startsWith("UC")) return null;
    return {
      id,
      url: str(nav.browseEndpoint.canonicalBaseUrl) || str(nav.commandMetadata?.webCommandMetadata?.url),
      name: textOf(renderer.formattedTitle) || str(renderer.title),
      avatar: avatarOf(renderer.thumbnail),
      live: renderer.badges?.liveBroadcasting === true,
      fresh: renderer.presentationStyle === NEW_CONTENT,
    };
  }

  /** section の data を深さ制限付きで歩き、チャンネル項目を出現順に集める。 */
  function collect(data) {
    const entries = [];
    const seen = new Set();
    let budget = MAX_NODES;
    const walk = (node, depth) => {
      if (entries.length >= MAX_ENTRIES || depth > MAX_DEPTH || budget-- <= 0) return;
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const child of node) walk(child, depth + 1);
        return;
      }
      if (node.guideEntryRenderer) {
        const entry = toEntry(node.guideEntryRenderer);
        if (entry && !seen.has(entry.id)) {
          seen.add(entry.id);
          entries.push(entry);
        }
        return;
      }
      for (const key of Object.keys(node)) {
        if (!SKIP_KEYS.has(key)) walk(node[key], depth + 1);
      }
    };
    walk(data, 0);
    return entries;
  }

  /** 新しい guide の折りたたみ欄が登録チャンネルか（見出しの guideEntryId か、遷移先が登録フィード）。 */
  function isSubsCollapsible(data) {
    const header = data?.headerEntry?.guideEntryRenderer;
    if (!header || typeof header !== "object") return false;
    return header.entryData?.guideEntryData?.guideEntryId === SUBS_HEADER_ID
      || header.navigationEndpoint?.browseEndpoint?.browseId === SUBS_BROWSE_ID;
  }

  /**
   * 登録チャンネルの欄を読む。旧 guide（data.sort が CHANNEL_ で始まる最初の section）を先に探し、
   * 無ければ新 guide の折りたたみ欄を探す。container は isolated 側が添字を引く要素の種類。
   */
  function read() {
    let sections;
    try { sections = document.querySelectorAll("ytd-guide-section-renderer"); } catch { return null; }
    for (let i = 0; i < sections.length; i++) {
      const data = sections[i]?.data;
      const sort = data?.sort;
      if (typeof sort === "string" && sort.startsWith("CHANNEL_")) {
        try { return { container: "section", sectionIndex: i, sort, entries: collect(data) }; } catch { return null; }
      }
    }
    let collapsibles;
    try { collapsibles = document.querySelectorAll("ytd-guide-collapsible-section-entry-renderer"); } catch { return null; }
    for (let i = 0; i < collapsibles.length; i++) {
      const data = collapsibles[i]?.data;
      try {
        if (isSubsCollapsible(data)) {
          return { container: "collapsible", sectionIndex: i, sort: SORT_UNKNOWN, entries: collect(data.sectionItems) };
        }
      } catch { return null; }
    }
    return null;
  }

  function onMessage(event) {
    if (event.source !== window || event.origin !== location.origin || typeof event.data !== "string" || event.data.length > 512) return;
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data?.channel !== CHANNEL || data.type !== "request") return;
    if (typeof data.id !== "string" || !UUID_RE.test(data.id)) return;
    const result = read();
    window.postMessage(JSON.stringify({
      channel: CHANNEL,
      type: "guide-subs",
      id: data.id,
      container: result ? result.container : null,
      sectionIndex: result ? result.sectionIndex : null,
      sort: result ? result.sort : null,
      entries: result ? result.entries : null,
    }), location.origin);
  }

  window.addEventListener("message", onMessage);
  window.postMessage(JSON.stringify({ channel: CHANNEL, type: "available" }), location.origin);
})();
