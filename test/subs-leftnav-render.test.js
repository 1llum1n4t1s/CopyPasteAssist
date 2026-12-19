"use strict";
// 押し下げ判定: 全テストが search-fixer.js の IIFE 非公開関数を vm 上で入力（postMessage・storage・timer）から動かすため「残す（IIFE 非公開で押し下げ不可）」。
// Cases 対応表: readSubsListCache=24h 境界/アカウント/壊れた JSON、fetchSubsList=成功/空/失敗の待ち 2s→4s/例外/取得中、
// parseSubsListFromDom=重複・名前なし・複数行、配信中取得=一覧キャッシュ・配信中の取得 describe、ytInitialData=/feed/channels の describe。
// 登録チャンネル拡張の leftnav 描画（guide 応答 → 自前コンテナ）。本番の search-fixer.js 全体を最小の偽 DOM で動かす。
// cccc の cognitive が 5 以下で正規表現も持たない関数（applySubsLeftnavInjection / requestSubsGuide /
// renderSubsLeftnav / paintSubsLeftnav / syncSubsEntryState など）は個別のテストを書かず、下の流れの中で通る。
// 描画の判断は search-fixer.js の IIFE 内にあり公開されていない（search-fixer.js は別担当の所有で取り出せない）ため、
// guide 応答・設定変更・遷移の通知を入力にして DOM の結果で確かめる。
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { SearchFixer, StorageKeys, Actions, SenderCheck } = require("./_load-actions");

// 本番ソースは 1 回だけ構文解析し、各テストの環境（vm context）では実行だけをやり直す（毎回の再解析がテスト時間の大半だった）。
const SCRIPT = new vm.Script(fs.readFileSync(path.join(__dirname, "../src/content/search-fixer.js"), "utf8"),
  { filename: "search-fixer.js" });
// 時刻は注入して固定する（キャッシュ TTL・待ち時間の境界を 1 ms 単位で確かめるため）。
const NOW = 1_700_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
// 外へ出る GET の宛先。回数ではなく宛先の並びで比べる。
const CH = "/feed/channels";
const LIVE = "/feed/subscriptions";
const times = (url, n) => Array(n).fill(url);
const ORIGIN = "https://www.youtube.com";
const CHANNEL = "__cpa_youtube_guide_subs_v1";
const CACHE_KEY = "__cpa_subs_list_v4";
const uc = (n) => "UC" + String(n).padStart(22, "a");
const guideEntry = (n, extra = {}) => ({
  id: uc(n), url: `/channel/${uc(n)}`, name: `ch${n}`, avatar: "https://yt3.example/a.jpg", live: false, fresh: false, ...extra,
});

let totalWrites = 0;
class FakeNode {
  constructor(tag) {
    this.localName = tag;
    this.attrs = new Map();
    this.children = [];
    this.parentNode = null;
    this.observers = new Set();
    this.writes = 0;
    this.textContent = "";
    const self = this;
    this.classList = {
      contains: (c) => self.tokens().includes(c),
      toggle(c, force) {
        const has = self.tokens().includes(c);
        const want = force === undefined ? !has : force;
        if (want && !has) self.setAttribute("class", [...self.tokens(), c].join(" "));
        else if (!want && has) self.setAttribute("class", self.tokens().filter((t) => t !== c).join(" "));
        return want;
      },
      add: (c) => self.classList.toggle(c, true),
      remove: (c) => self.classList.toggle(c, false),
    };
  }
  tokens() { return (this.attrs.get("class") || "").split(/\s+/).filter(Boolean); }
  touch() { this.writes++; totalWrites++; }
  set className(v) { this.setAttribute("class", v); }
  set title(v) { this.setAttribute("title", v); }
  set href(v) { this.setAttribute("href", v); }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  hasAttribute(n) { return this.attrs.has(n); }
  setAttribute(n, v) { this.attrs.set(n, String(v)); this.touch(); }
  removeAttribute(n) { this.attrs.delete(n); this.touch(); }
  notify() { for (const o of this.observers) o.pending++; }
  insertBefore(el, ref) {
    if (el.parentNode) el.remove();
    const i = ref ? this.children.indexOf(ref) : this.children.length;
    this.children.splice(i, 0, el);
    el.parentNode = this;
    this.touch(); el.touch(); this.notify();
    return el;
  }
  appendChild(el) { return this.insertBefore(el, null); }
  remove() {
    const p = this.parentNode;
    if (!p) return;
    p.children.splice(p.children.indexOf(this), 1);
    this.parentNode = null;
    p.touch(); p.notify();
  }
  get nextElementSibling() {
    const p = this.parentNode;
    return p ? p.children[p.children.indexOf(this) + 1] || null : null;
  }
  get firstElementChild() { return this.children[0] || null; }
  matches(selector) {
    return selector.split(",").some((part) => {
      const m = /^\s*([a-z][\w-]*)?(?:#([\w-]+))?((?:\.[\w-]+)*)\s*$/.exec(part);
      // 他機能が使う複合セレクター（属性・子孫など）は何にも一致しない扱い。登録欄の描画が使うのは単純形だけ。
      if (!m) return false;
      return (!m[1] || m[1] === this.localName) && (!m[2] || this.attrs.get("id") === m[2])
        && m[3].split(".").filter(Boolean).every((c) => this.tokens().includes(c));
    });
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (c.matches(selector)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) {
    for (let n = this; n; n = n.parentNode) if (n.matches(selector)) return n;
    return null;
  }
}
const el = (tag, attrs = {}, kids = []) => {
  const n = new FakeNode(tag);
  for (const [k, v] of Object.entries(attrs)) n.attrs.set(k, v);
  for (const k of kids) { n.children.push(k); k.parentNode = n; }
  return n;
};

const createEnv = ({ newGuide = false, pathname = "/", cache = null, fetchOk = false, fetchThrows = false, nativeHref = (n) => `/@n${n}`, legacy = {},
  liveHtml = "", liveFetch = null, channelsFetch = null, channelsDoc = null, scripts: initialScripts = [] } = {}) => {
  const liveCalls = [];
  const clock = { offset: 0, perf: 1000 };
  const listeners = new Map();
  const docListeners = new Map();
  const posted = [];
  const timers = new Map();
  const store = new Map([...(cache ? [[CACHE_KEY, JSON.stringify(cache)]] : []), ...Object.entries(legacy)]);
  let timerId = 0;
  const fetchCalls = [];
  let changed;
  // 登録欄の印は、直下のネイティブ項目のリンクが /@ か /channel/UC であること（実 DOM でも同じ）。
  const natives = [
    el("ytd-guide-entry-renderer", { id: "n1" }, [el("a", { href: nativeHref(1) })]),
    el("ytd-guide-entry-renderer", { id: "n2" }, [el("a", { href: nativeHref(2) })]),
  ];
  const expander = el("ytd-guide-collapsible-entry-renderer");
  let header, items, subsSection, homeItems, body;
  if (newGuide) {
    // 新しい guide（2026-12〜）: section は 1 つだけで、その #items にホームと折りたたみ欄（マイページ・登録チャンネル）が並ぶ。
    // 登録欄の見出しは #header の中、項目は #section-items-wrapper > #section-items の中にある。
    const collapsible = (href, title, kids) => el("ytd-guide-collapsible-section-entry-renderer", {}, [
      el("div", { id: "header" }, [el("ytd-guide-entry-renderer", { id: "header-entry" }, [el("a", { href, title })])]),
      el("div", { id: "section-items-wrapper" }, [el("div", { id: "section-items" }, kids)]),
    ]);
    items = el("div", { id: "section-items" }, [...natives, expander]);
    subsSection = collapsible("/feed/subscriptions", "登録チャンネル", []);
    subsSection.children[1].children = [items];
    items.parentNode = subsSection.children[1];
    header = subsSection.children[0];
    const you = collapsible("/feed/you", "マイページ", [el("ytd-guide-entry-renderer", {}, [el("a", { href: "/feed/history" })])]);
    homeItems = el("div", { id: "items" }, [el("ytd-guide-entry-renderer", {}, [el("a", { href: "/" })]), you, subsSection]);
    body = el("body", {}, [el("ytd-guide-section-renderer", {}, [homeItems])]);
  } else {
    header = el("ytd-guide-collapsible-section-entry-renderer");
    items = el("div", { id: "items" }, [header, ...natives, expander]);
    subsSection = el("ytd-guide-section-renderer", {}, [items]);
    // 先頭の欄（ホーム等）。登録チャンネルへのリンクは無く、/feed/subscriptions だけを持つ。
    homeItems = el("div", { id: "items" }, [el("ytd-guide-entry-renderer", {}, [el("a", { href: "/feed/subscriptions" })])]);
    body = el("body", {}, [el("ytd-guide-section-renderer", {}, [homeItems]), subsSection]);
  }
  const scripts = [...initialScripts];
  const document = {
    readyState: "complete", hidden: false, body, head: el("head"), documentElement: el("html"),
    addEventListener: (n, fn) => { docListeners.set(n, [...(docListeners.get(n) || []), fn]); },
    removeEventListener: (n, fn) => { docListeners.set(n, (docListeners.get(n) || []).filter((x) => x !== fn)); },
    createElement: (tag) => new FakeNode(tag),
    getElementById: () => null,
    querySelector: (s) => (s === "script" ? scripts[0] || null : body.querySelector(s)),
    querySelectorAll: (s) => (s === "script" ? scripts : body.querySelectorAll(s)),
  };
  const window = {
    addEventListener: (n, fn) => { listeners.set(n, [...(listeners.get(n) || []), fn]); },
    removeEventListener: (n, fn) => { listeners.set(n, (listeners.get(n) || []).filter((x) => x !== fn)); },
    postMessage: (data) => { posted.push(data); },
  };
  window.top = window;
  const context = vm.createContext({
    window, document, SearchFixer, StorageKeys, Actions, SenderCheck, URL, URLSearchParams, AbortController, AbortSignal, console,
    // 時間の経過（TTL・STALE・読込からの経過）を進めて確かめるため、Date.now と performance.now をずらせるようにする。
    Date: class extends Date { static now() { return NOW + clock.offset; } },
    // /feed/channels の応答本文を文書にする（fetch で得た文書の解析は、ここで渡した偽の文書を返す）。
    DOMParser: class { parseFromString() { return channelsDoc ?? { querySelectorAll: () => [] }; } },
    performance: { now: () => clock.perf },
    location: { pathname, search: "", origin: ORIGIN, href: ORIGIN + pathname },
    crypto: { randomUUID: () => `00000000-0000-4000-8000-${String(++timerId).padStart(12, "0")}` },
    sessionStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v),
      removeItem: (k) => { store.delete(k); } },
    // /feed/channels は fetchCalls、/feed/subscriptions（配信中取得）は liveCalls に数える。
    fetch: async (url, init) => {
      if (url === "/feed/subscriptions") {
        liveCalls.push({ url, init });
        if (liveFetch) return liveFetch(init);
        return { ok: true, text: async () => liveHtml };
      }
      fetchCalls.push(url);
      if (fetchThrows) throw new Error("network");
      if (channelsFetch) return channelsFetch();
      return { ok: fetchOk, text: async () => "" };
    },
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: (id) => { timers.delete(id); },
    chrome: { runtime: { id: "extension", onMessage: { addListener() {} } },
      i18n: { getMessage: (k) => (k === "subsLeftnavLiveLabel" ? "Live now" : "") },
      storage: { local: { get: () => new Promise(() => {}) },
        onChanged: { addListener: (fn) => { changed = fn; } } } },
    MutationObserver: class {
      constructor() { this.pending = 0; this.nodes = new Set(); }
      observe(n) { this.nodes.add(n); n.observers?.add(this); }
      disconnect() { for (const n of this.nodes) n.observers?.delete(this); this.nodes.clear(); }
      takeRecords() { this.pending = 0; return []; }
    },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, clearInterval() {}, setInterval: () => 1,
  });
  SCRIPT.runInContext(context);
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
  const env = {
    context, items, homeItems, natives, expander, header, subsSection, posted, timers, store, scripts, listeners,
    flush,
    fetchCalls,
    liveCalls,
    advance(ms) { clock.offset += ms; clock.perf += ms; },
    requests: () => posted.map((p) => JSON.parse(p)).filter((m) => m.type === "request"),
    box: () => items.children.find((c) => c.localName === "div" && c.tokens().includes("__cpa-sfx-subs-list")) || null,
    keys: () => (env.box()?.children || []).map((a) => a.getAttribute("data-cpa-key")),
    async boot(features = { subsLeftnavInjectAll: true }) {
      // 初期取得の経路は例外を握りつぶすため、失敗を見えるようにストレージ変更通知で設定を入れる。
      await env.settings({ [StorageKeys.SEARCH_FIXER_ENABLED]: { newValue: true },
        [StorageKeys.SEARCH_FIXER_FEATURES]: { newValue: features } });
    },
    async settings(change) { changed(change, "local"); await flush(); },
    send(message, { source = window, origin = ORIGIN, raw } = {}) {
      for (const fn of listeners.get("message") || []) fn({ source, origin, data: raw ?? JSON.stringify(message) });
    },
    // MAIN の available（再要求のきっかけ）を流してから、その要求 id へ応答する。
    async respond(entries, extra = {}) {
      env.send({ channel: CHANNEL, type: "available" });
      const id = env.requests().at(-1).id;
      env.send({ channel: CHANNEL, type: "guide-subs", id, sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries, ...extra });
      await flush();
    },
    emitDocument: (name) => { for (const fn of docListeners.get(name) || []) fn({}); },
    observer: () => [...items.observers][0],
  };
  return env;
};

const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const EXTRA_CACHE = () => ({ list: [{ channelId: uc(9), handle: "@extra", name: "extra", href: "/@extra", avatarUrl: "", shelf: 0 }],
  ts: NOW, sort: "CHANNEL_ACTIVITY" });
const FEATURES = (on) => ({ [StorageKeys.SEARCH_FIXER_FEATURES]: { newValue: { subsLeftnavInjectAll: on } } });

/** 起動して guide 応答を 1 回流した環境を作る。 */
const createRendered = async (entries, options) => {
  const env = createEnv(options);
  await env.boot();
  await env.respond(entries);
  return env;
};

describe("描画", () => {
  const LIVE_FRESH = [guideEntry(1), guideEntry(2, { live: true }), guideEntry(3, { fresh: true })];

  it("初回の起動で guide へ要求する", async () => {
    const env = createEnv();
    await env.boot();
    assert.deepEqual(env.requests().map((m) => m.type), ["request"]);
  });

  it("配信中を先頭に guide 順で並べ、キャッシュにだけある項目を末尾に足す", async () => {
    const env = await createRendered(LIVE_FRESH, { cache: EXTRA_CACHE() });
    assert.deepEqual(env.keys(), [uc(2), uc(1), uc(3), uc(9)]);
  });

  it("コンテナはもっと見るの直前に置く", async () => {
    const env = await createRendered(LIVE_FRESH);
    assert.equal(env.box().nextElementSibling, env.expander);
  });

  it("配信中の項目は live クラスとラベル付きの title を持つ", async () => {
    const env = await createRendered(LIVE_FRESH);
    const live = env.box().children[0];
    assert.deepEqual([live.getAttribute("title"), live.tokens()], ["ch2 (Live now)", ["__cpa-sfx-subs-injected", "__cpa-sfx-subs-live"]]);
  });

  it("新着の項目は fresh クラスを持つ", async () => {
    const env = await createRendered(LIVE_FRESH);
    assert.deepEqual(env.box().children[2].tokens(), ["__cpa-sfx-subs-injected", "__cpa-sfx-subs-fresh"]);
  });

  it("自前の書き込みで #items の監視を再発火させない", async () => {
    const env = await createRendered(LIVE_FRESH);
    assert.equal(env.observer().pending, 0);
  });

  it("ネイティブ要素へ書かない", async () => {
    const env = await createRendered(LIVE_FRESH);
    assert.deepEqual(env.natives.map((n) => n.writes), [0, 0]);
  });

  describe("新しい guide（登録欄が折りたたみ欄）", () => {
    const createNewGuide = async () => {
      const env = createEnv({ newGuide: true });
      await env.boot();
      env.outerBefore = [...env.homeItems.children];
      await env.respond(LIVE_FRESH, { container: "collapsible", sectionIndex: 1, sort: "GUIDE_SORT_UNKNOWN" });
      return env;
    };

    it("配信中を先頭に、登録欄の #section-items へ並べる", async () => {
      const env = await createNewGuide();
      assert.deepEqual(env.keys(), [uc(2), uc(1), uc(3)]);
    });

    it("コンテナはもっと見るの直前に置く", async () => {
      const env = await createNewGuide();
      assert.equal(env.box().nextElementSibling, env.expander);
    });

    it("外側の #items には書かない", async () => {
      const env = await createNewGuide();
      assert.deepEqual(env.homeItems.children, env.outerBefore);
    });

    it("自前の書き込みで #section-items の監視を再発火させない", async () => {
      const env = await createNewGuide();
      assert.equal(env.observer().pending, 0);
    });
  });

  it("同じ応答の 2 回目の適用では DOM を一切変えない", async () => {
    const env = await createRendered(LIVE_FRESH);
    const before = totalWrites;
    const nodes = [...env.box().children];
    await env.respond(LIVE_FRESH);
    assert.equal(totalWrites, before);
    assert.deepEqual([...env.box().children], nodes);
    assert.equal(env.observer().pending, 0);
  });
});

describe("項目の見た目", () => {
  const cached = (extra) => ({ list: [{ channelId: uc(9), handle: "@extra", name: "extra", href: "/@extra", avatarUrl: "", shelf: 0, ...extra }],
    ts: NOW, sort: "CHANNEL_ACTIVITY" });
  const extraEntry = async (extra, pathname) => {
    const env = await createRendered([guideEntry(1)], { cache: cached(extra), pathname });
    return env.box().children.find((a) => a.getAttribute("data-cpa-key") === uc(9));
  };

  it("現在のチャンネルページの項目は aria-current=page を持つ", async () => {
    const env = await createRendered([guideEntry(1)], { pathname: `/channel/${uc(1)}` });
    assert.equal(env.box().children[0].getAttribute("aria-current"), "page");
  });

  it("現在のチャンネルの配下のページでも aria-current=page を持つ", async () => {
    const env = await createRendered([guideEntry(1)], { pathname: `/channel/${uc(1)}/videos` });
    assert.equal(env.box().children[0].getAttribute("aria-current"), "page");
  });

  it("パスが前方一致するだけの別チャンネルには aria-current を付けない", async () => {
    const env = await createRendered([guideEntry(1)], { pathname: `/channel/${uc(1)}x` });
    assert.equal(env.box().children[0].getAttribute("aria-current"), null);
  });

  it("ハンドルの大文字小文字・パーセントエンコードの違いは同じページとして扱う", async () => {
    const link = await extraEntry({ href: "/@Extra" }, "/%40extra");
    assert.equal(link.getAttribute("aria-current"), "page");
  });

  it("別のページへ移ると aria-current を外す", async () => {
    const env = await createRendered([guideEntry(1)], { pathname: `/channel/${uc(1)}` });
    vm.runInContext("location.pathname = '/'", env.context);
    await env.respond([guideEntry(1)]);
    assert.equal(env.box().children[0].hasAttribute("aria-current"), false);
  });

  it("配信中の項目だけ aria-label を持つ", async () => {
    const env = await createRendered([guideEntry(1), guideEntry(2, { live: true })]);
    assert.deepEqual(env.box().children.map((a) => a.getAttribute("aria-label")), ["ch2 (Live now)", null]);
  });

  it("ラベルの翻訳が空なら Live now を使う", async () => {
    const env = createEnv();
    vm.runInContext("chrome.i18n.getMessage = () => ''", env.context);
    await env.boot();
    await env.respond([guideEntry(2, { live: true })]);
    assert.equal(env.box().children[0].getAttribute("title"), "ch2 (Live now)");
  });

  it("通常の項目の title はチャンネル名だけ", async () => {
    const env = await createRendered([guideEntry(1)]);
    assert.equal(env.box().children[0].getAttribute("title"), "ch1");
  });

  it("アバターは img で表示する", async () => {
    const env = await createRendered([guideEntry(1)]);
    const img = env.box().children[0].children[0];
    assert.deepEqual([img.localName, img.src, img.alt, img.loading], ["img", "https://yt3.example/a.jpg", "", "lazy"]);
  });

  it("プロトコル相対のアバター URL には https: を補う", async () => {
    const link = await extraEntry({ avatarUrl: "//yt3.example/b.jpg" });
    assert.equal(link.children[0].src, "https://yt3.example/b.jpg");
  });

  it("http のアバター URL は許可する", async () => {
    const link = await extraEntry({ avatarUrl: "http://yt3.example/b.jpg" });
    assert.equal(link.children[0].src, "http://yt3.example/b.jpg");
  });

  for (const avatarUrl of ["javascript:alert(1)", "data:image/png;base64,AA", "", "/relative.jpg"]) {
    it(`アバター URL が ${JSON.stringify(avatarUrl)} なら img を作らず頭文字の円で代替する`, async () => {
      const link = await extraEntry({ avatarUrl });
      const [mark, label] = link.children;
      assert.deepEqual([mark.localName, mark.textContent, mark.getAttribute("aria-hidden"), mark.tokens()],
        ["span", "e", "true", ["__cpa-sfx-leftnav-fallback"]]);
      assert.equal(label.textContent, "extra");
    });
  }

  it("チャンネル名の span を末尾に置く", async () => {
    const env = await createRendered([guideEntry(1)]);
    const label = env.box().children[0].children.at(-1);
    assert.deepEqual([label.localName, label.textContent], ["span", "ch1"]);
  });

  it("リンク先は正規化した相対パスで、data-handle にハンドルを持つ", async () => {
    const link = await extraEntry({});
    assert.deepEqual([link.getAttribute("href"), link.getAttribute("data-handle")], ["/@extra", "@extra"]);
  });

  it("許可しないスキームのリンク先を持つ項目は描画しない", async () => {
    const env = await createRendered([guideEntry(1)], { cache: cached({ href: "javascript:alert(1)" }) });
    assert.deepEqual(env.keys(), [uc(1)]);
  });
});

describe("登録欄の特定", () => {
  const withHeader = (env, title) => {
    const entry = el("ytd-guide-entry-renderer", { id: "header-entry" }, [el("a", { title })]);
    env.subsSection.insertBefore(entry, env.items);
  };

  it("添字が登録欄でなくても、見出しのタイトルが Subscriptions の欄へ描画する", async () => {
    const env = createEnv();
    withHeader(env, "Subscriptions");
    await env.boot();
    await env.respond([guideEntry(1)], { sectionIndex: 0 });
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("見出しのタイトルが「登録チャンネル」の欄へも描画する", async () => {
    const env = createEnv();
    withHeader(env, "登録チャンネル");
    await env.boot();
    await env.respond([guideEntry(1)], { sectionIndex: 0 });
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("見出しのタイトルが別の欄には描画しない", async () => {
    const env = createEnv();
    withHeader(env, "履歴");
    await env.boot();
    await env.respond([guideEntry(1)], { sectionIndex: 0 });
    assert.equal(env.box(), null);
  });

  it("登録欄の外に残った自前コンテナは撤去する", async () => {
    const env = createEnv();
    const stray = el("div", { class: "__cpa-sfx-subs-list" });
    env.homeItems.appendChild(stray);
    await env.boot();
    await env.respond([guideEntry(1)]);
    assert.equal(stray.parentNode, null);
  });
});

describe("要求・応答の管理", () => {
  const response = (id, extra = {}) => ({ channel: CHANNEL, type: "guide-subs", id, sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [guideEntry(1)], ...extra });

  it("応答を受けたら応答待ちタイマーを取り消す", async () => {
    const env = createEnv();
    await env.boot();
    await env.respond([guideEntry(1)]);
    assert.deepEqual([...env.timers.values()].map((t) => t.ms), []);
  });

  it("文書が非表示の間は要求しない", async () => {
    const env = createEnv();
    env.context.document.hidden = true;
    await env.boot();
    assert.deepEqual(env.requests(), []);
  });

  it("非表示のまま visibilitychange が来ても要求しない", async () => {
    const env = createEnv();
    await env.boot();
    const before = env.requests();
    env.context.document.hidden = true;
    env.emitDocument("visibilitychange");
    assert.deepEqual(env.requests(), before);
  });

  it("要求を捨てた後に id が null の応答が来ても受理しない", async () => {
    const env = createEnv();
    await env.boot();
    env.emitDocument("yt-navigate-start");
    env.send(response(null));
    await settle();
    assert.equal(env.box(), null);
  });

  it("エントリが空の応答では、描画済みの一覧を撤去する", async () => {
    const env = await createRendered([guideEntry(1)]);
    await env.respond([]);
    assert.equal(env.box(), null);
  });

  it("描画を待つ間に遷移が始まったら、その結果は捨てる", async () => {
    const env = createEnv();
    await env.boot();
    env.send(response(env.requests().at(-1).id));
    env.emitDocument("yt-navigate-start");
    await env.flush();
    assert.equal(env.box(), null);
  });

  it("一覧の取得が失敗しても guide の項目は描画する", async () => {
    const env = createEnv({ fetchThrows: true });
    await env.boot();
    await env.respond([guideEntry(1)]);
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("拡張 context が失効した後の設定変更ではコンテナを撤去する", async () => {
    const env = await createRendered([guideEntry(1)]);
    vm.runInContext("chrome.runtime.id = undefined", env.context);
    await env.settings(FEATURES(true));
    assert.equal(env.box(), null);
  });

  it("可視化で再要求したとき、失効していればコンテナを撤去する", async () => {
    const env = await createRendered([guideEntry(1)]);
    vm.runInContext("chrome.runtime.id = undefined", env.context);
    env.emitDocument("visibilitychange");
    assert.equal(env.box(), null);
  });

  it("個別 OFF で起動したときも、残っている旧形式の要素を撤去する", async () => {
    const env = createEnv();
    const legacy = el("a", { class: "__cpa-sfx-subs-injected" });
    env.items.insertBefore(legacy, env.expander);
    await env.boot({ subsLeftnavInjectAll: false });
    assert.equal(legacy.parentNode, null);
  });

  it("登録欄の印は /channel/UC のリンクでも確かめられる", async () => {
    const env = createEnv({ nativeHref: (n) => `/channel/${uc(n)}` });
    await env.boot();
    await env.respond([guideEntry(1)], { sectionIndex: 1 });
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("登録欄の印がないリンクだけの欄には描画しない", async () => {
    const env = createEnv({ nativeHref: (n) => `/playlist?list=${n}` });
    await env.boot();
    await env.respond([guideEntry(1)], { sectionIndex: 1 });
    assert.equal(env.box(), null);
  });
});

describe("再描画での差分更新", () => {
  it("コンテナが動かされていたら、もっと見るの直前へ戻す", async () => {
    const env = await createRendered([guideEntry(1)]);
    env.items.appendChild(env.box());
    await env.respond([guideEntry(1)]);
    assert.equal(env.box().nextElementSibling, env.expander);
  });

  it("名前が変わった項目は作り直す", async () => {
    const env = await createRendered([guideEntry(1)]);
    await env.respond([guideEntry(1, { name: "renamed" })]);
    assert.deepEqual([env.box().children[0].getAttribute("title"), env.box().children[0].children.at(-1).textContent], ["renamed", "renamed"]);
  });

  it("リンク先が変わった項目は作り直す", async () => {
    const env = await createRendered([guideEntry(1)]);
    await env.respond([guideEntry(1, { url: "/@moved" })]);
    assert.equal(env.box().children[0].getAttribute("href"), "/@moved");
  });

  it("アバターが変わった項目は作り直す", async () => {
    const env = await createRendered([guideEntry(1)]);
    await env.respond([guideEntry(1, { avatar: "https://yt3.example/new.jpg" })]);
    assert.equal(env.box().children[0].children[0].src, "https://yt3.example/new.jpg");
  });

  it("配信が終わった項目の live クラスと aria-label を外す", async () => {
    const env = await createRendered([guideEntry(1, { live: true })]);
    await env.respond([guideEntry(1)]);
    const link = env.box().children[0];
    assert.deepEqual([link.tokens(), link.getAttribute("aria-label")], [["__cpa-sfx-subs-injected"], null]);
  });

  it("現在ページの判定でデコードできないパスが両方にあっても、別のパスは同じとみなさない", async () => {
    const env = createEnv({ pathname: "/%yy", cache: { list: [{ channelId: uc(9), handle: "@x", name: "x", href: "/%zz", avatarUrl: "", shelf: 0 }],
      ts: NOW, sort: "CHANNEL_ACTIVITY" } });
    await env.boot();
    await env.respond([guideEntry(1)]);
    const link = env.box().children.find((a) => a.getAttribute("data-cpa-key") === uc(9));
    assert.equal(link?.getAttribute("aria-current") ?? null, null);
  });
});

describe("配信状態の変化", () => {
  const THREE = [guideEntry(1), guideEntry(2), guideEntry(3)];

  it("配信が始まった項目を先頭へ移し、要素は再利用する", async () => {
    const env = await createRendered(THREE);
    const [first, second, third] = env.box().children;
    await env.respond([guideEntry(1), guideEntry(2), guideEntry(3, { live: true })]);
    assert.deepEqual(env.keys(), [uc(3), uc(1), uc(2)]);
    assert.deepEqual([...env.box().children], [third, first, second]);
    assert.deepEqual(third.tokens(), ["__cpa-sfx-subs-injected", "__cpa-sfx-subs-live"]);
  });

  it("消えた項目は撤去する", async () => {
    const env = await createRendered(THREE);
    await env.respond([guideEntry(1), guideEntry(2)]);
    assert.deepEqual(env.keys(), [uc(1), uc(2)]);
  });

  it("並べ替えと撤去でもネイティブ要素へ書かない", async () => {
    const env = await createRendered(THREE);
    await env.respond([guideEntry(1), guideEntry(2), guideEntry(3, { live: true })]);
    await env.respond([guideEntry(1), guideEntry(2)]);
    assert.deepEqual(env.natives.map((n) => n.writes), [0, 0]);
  });
});

describe("OFF・マスター OFF", () => {
  it("旧形式の要素を掃除する", async () => {
    const env = createEnv();
    const legacy = el("a", { class: "__cpa-sfx-subs-injected" });
    env.items.insertBefore(legacy, env.expander);
    await env.boot();
    await env.respond([guideEntry(1)]);
    assert.equal(legacy.parentNode, null);
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("個別 OFF でコンテナを撤去し、message listener を外す", async () => {
    const env = await createRendered([guideEntry(1)]);
    await env.settings(FEATURES(false));
    assert.equal(env.box(), null);
    assert.equal((env.listeners.get("message") || []).length, 0);
  });

  it("個別 OFF でもネイティブ要素へ書かない", async () => {
    const env = await createRendered([guideEntry(1)]);
    await env.settings(FEATURES(false));
    assert.deepEqual(env.natives.map((n) => n.writes), [0, 0]);
  });

  it("個別 OFF から ON へ戻すと再び描画する", async () => {
    const env = await createRendered([guideEntry(1)]);
    await env.settings(FEATURES(false));
    await env.settings(FEATURES(true));
    await env.respond([guideEntry(1)]);
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("マスター OFF でもコンテナを撤去する", async () => {
    const env = await createRendered([guideEntry(1)]);
    await env.settings({ [StorageKeys.SEARCH_FIXER_ENABLED]: { newValue: false } });
    assert.equal(env.box(), null);
  });
});

describe("メッセージの検証", () => {
  const createPending = async () => {
    const env = createEnv();
    await env.boot();
    const id = env.requests().at(-1).id;
    const good = { channel: CHANNEL, type: "guide-subs", id, sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [guideEntry(1)] };
    return { env, good };
  };
  const BAD = {
    "要求していない id": [(good) => ({ ...good, id: "00000000-0000-4000-8000-ffffffffffff" }), {}],
    "別の channel": [(good) => ({ ...good, channel: "other" }), {}],
    "別の origin": [(good) => good, { origin: "https://evil.example" }],
    "別の送信元 window": [(good) => good, { source: {} }],
    "JSON でない本文": [(good) => good, { raw: "{not json" }],
    "256KB を超える本文": [(good) => ({ ...good, pad: "x".repeat(256 * 1024) }), "raw"],
    "未知の sort": [(good) => ({ ...good, sort: "UNKNOWN" }), {}],
  };
  for (const [name, [make, options]] of Object.entries(BAD)) {
    it(`${name}のメッセージでは描画しない`, async () => {
      const { env, good } = await createPending();
      const message = make(good);
      if (options === "raw") env.send(null, { raw: JSON.stringify(message) });
      else env.send(message, options);
      await settle();
      assert.equal(env.box(), null);
    });
  }

  it("未知の sort の応答では描画しない", async () => {
    const env = createEnv();
    await env.boot();
    await env.respond([guideEntry(1)], { sort: "UNKNOWN" });
    assert.equal(env.box(), null);
  });

  it("登録欄が無い応答（section なし）ではネイティブのまま", async () => {
    const env = createEnv();
    await env.boot();
    await env.respond(null, { sort: null, sectionIndex: null });
    assert.equal(env.box(), null);
  });

  it("正しい応答は受理する", async () => {
    const env = await createRendered([guideEntry(1)]);
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("応答済みの id は再利用できない", async () => {
    const env = await createRendered([guideEntry(1)]);
    const stale = env.requests().at(-1).id;
    const base = { channel: CHANNEL, type: "guide-subs", id: stale, sectionIndex: 1, sort: "CHANNEL_ACTIVITY" };
    env.send({ ...base, entries: [guideEntry(1), guideEntry(2)] });
    env.send({ ...base, entries: [guideEntry(1), guideEntry(2), guideEntry(3)] });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(env.keys(), [uc(1)]);
  });
});

describe("応答のタイムアウトと遅延", () => {
  const response = (id, entries) => ({ channel: CHANNEL, type: "guide-subs", id, sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries });
  const fireTimers = (env) => { for (const t of [...env.timers.values()]) t.fn(); };

  it("応答待ちは 1.5 秒", async () => {
    const env = createEnv();
    await env.boot();
    assert.deepEqual([...env.timers.values()].map((t) => t.ms), [1500]);
  });

  it("応答がないまま 1.5 秒が過ぎたら、描画前はネイティブのまま", async () => {
    const env = createEnv();
    await env.boot();
    fireTimers(env);
    assert.equal(env.box(), null);
  });

  it("タイムアウト後に遅れて届いた応答も受理する", async () => {
    const env = createEnv();
    await env.boot();
    const id = env.requests().at(-1).id;
    fireTimers(env);
    env.send(response(id, [guideEntry(1)]));
    await env.flush();
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("描画済みの再要求が無応答なら、現在の一覧を残す", async () => {
    const env = await createRendered([guideEntry(1)]);
    env.send({ channel: CHANNEL, type: "available" });
    fireTimers(env);
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("available を受けると再要求する", async () => {
    const env = await createRendered([guideEntry(1)]);
    env.send({ channel: CHANNEL, type: "available" });
    assert.deepEqual(env.requests().map((m) => m.type), ["request", "request", "request"]);
  });

  it("再要求がタイムアウトした後の遅れた応答で更新する", async () => {
    const env = await createRendered([guideEntry(1)]);
    env.send({ channel: CHANNEL, type: "available" });
    const retryId = env.requests().at(-1).id;
    fireTimers(env);
    env.send(response(retryId, [guideEntry(1), guideEntry(2)]));
    await env.flush();
    assert.deepEqual(env.keys(), [uc(1), uc(2)]);
  });

  it("遷移開始で世代が変わった応答は捨てる", async () => {
    const env = await createRendered([guideEntry(1), guideEntry(2)]);
    env.send({ channel: CHANNEL, type: "available" });
    const lateId = env.requests().at(-1).id;
    env.emitDocument("yt-navigate-start");
    env.send(response(lateId, [guideEntry(7)]));
    await env.flush();
    assert.deepEqual(env.keys(), [uc(1), uc(2)]);
  });
});

describe("遷移・可視化・失効", () => {
  it("遷移開始で待機中の要求を捨て、遷移前の応答では描画しない", async () => {
    const env = createEnv();
    await env.boot();
    const id = env.requests().at(-1).id;
    env.emitDocument("yt-navigate-start");
    env.send({ channel: CHANNEL, type: "guide-subs", id, sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [guideEntry(1)] });
    await settle();
    assert.equal(env.box(), null);
  });

  it("可視化で再要求する", async () => {
    const env = createEnv();
    await env.boot();
    const id = env.requests().at(-1).id;
    env.emitDocument("yt-navigate-start");
    env.emitDocument("visibilitychange");
    assert.notEqual(env.requests().at(-1).id, id);
  });

  describe("拡張 context の失効", () => {
    const invalidate = async () => {
      const env = await createRendered([guideEntry(1)]);
      vm.runInContext("chrome.runtime.id = undefined", env.context);
      env.send({ channel: CHANNEL, type: "available" });
      return env;
    };

    it("コンテナを撤去する", async () => {
      assert.equal((await invalidate()).box(), null);
    });

    it("message listener を解除する", async () => {
      assert.equal(((await invalidate()).listeners.get("message") || []).length, 0);
    });

    it("ネイティブ要素へ書かない", async () => {
      assert.deepEqual((await invalidate()).natives.map((n) => n.writes), [0, 0]);
    });
  });
});

describe("一覧キャッシュ", () => {
  it("同じ sort なら再利用し、/feed/channels を取りに行かない", async () => {
    const env = await createRendered([guideEntry(1)], { cache: EXTRA_CACHE() });
    assert.deepEqual(env.fetchCalls, []);
    assert.deepEqual(env.keys(), [uc(1), uc(9)]);
  });

  it("sort が違うと無効にして取り直す", async () => {
    const env = createEnv({ cache: EXTRA_CACHE() });
    await env.boot();
    await env.respond([guideEntry(1)], { sort: "CHANNEL_ALPHABETICAL" });
    assert.deepEqual(env.fetchCalls, times(CH, 1));
    assert.deepEqual(env.keys(), [uc(1)]);
  });

  it("起動時に旧版（v3）の一覧キャッシュを破棄し、無関係なキーには触れない", () => {
    const env = createEnv({ legacy: { __cpa_subs_list_v3: "{}", other: "keep" } });
    assert.equal(env.store.has("__cpa_subs_list_v3"), false);
    assert.equal(env.store.get("other"), "keep");
  });

  it("文字列でない項目が混じっても描画を壊さず、その項目だけ捨てる", async () => {
    const cache = { list: [
      { channelId: uc(8), handle: "@ok", name: "ok", href: "/@ok", avatarUrl: "", shelf: 0 },
      { channelId: uc(9), handle: "@bad", name: { x: 1 }, href: "/@bad", avatarUrl: "", shelf: 0 },
      { channelId: uc(7), handle: "@bad2", name: "bad2", href: ["/@bad2"], avatarUrl: "", shelf: 0 },
    ], ts: NOW, sort: "CHANNEL_ACTIVITY" };
    const env = await createRendered([guideEntry(1)], { cache });
    assert.deepEqual(env.keys(), [uc(1), uc(8)]);
  });

  describe("readSubsListCache（有効期限・アカウント・壊れた値）", () => {
    const account = (id) => [{ textContent: `ytcfg.set({"DELEGATED_SESSION_ID":"${id}"});` }];
    const boot = async (options) => {
      const env = createEnv(options);
      await env.boot();
      await env.respond([guideEntry(1)]);
      return env;
    };

    it("24 時間ちょうど前のキャッシュは使う", async () => {
      const env = await boot({ cache: { ...EXTRA_CACHE(), ts: NOW - DAY_MS } });
      assert.deepEqual([env.fetchCalls, env.keys()], [[],[uc(1), uc(9)]]);
    });

    it("24 時間と 1 ms 前のキャッシュは捨てて取り直す", async () => {
      const env = await boot({ cache: { ...EXTRA_CACHE(), ts: NOW - DAY_MS - 1 } });
      assert.deepEqual([env.fetchCalls, env.keys()], [[CH],[uc(1)]]);
    });

    it("アカウントが一致するキャッシュは使う", async () => {
      const env = await boot({ cache: { ...EXTRA_CACHE(), accountId: "ds:abc" }, scripts: account("abc") });
      assert.deepEqual([env.fetchCalls, env.keys()], [[],[uc(1), uc(9)]]);
    });

    it("アカウントが違うキャッシュは捨てて取り直す", async () => {
      const env = await boot({ cache: { ...EXTRA_CACHE(), accountId: "ds:zzz" }, scripts: account("abc") });
      assert.deepEqual([env.fetchCalls, env.keys()], [[CH],[uc(1)]]);
    });

    it("現在のアカウントを取れないときは、アカウント付きのキャッシュも信用する", async () => {
      const env = await boot({ cache: { ...EXTRA_CACHE(), accountId: "ds:zzz" } });
      assert.deepEqual([env.fetchCalls, env.keys()], [[],[uc(1), uc(9)]]);
    });

    it("JSON として壊れた値は捨てて取り直す", async () => {
      const env = await boot({ legacy: { [CACHE_KEY]: "{broken" } });
      assert.deepEqual([env.fetchCalls, env.keys()], [[CH],[uc(1)]]);
    });

    it("list が配列でない値は捨てて取り直す", async () => {
      const env = await boot({ legacy: { [CACHE_KEY]: JSON.stringify({ list: "x", ts: NOW, sort: "CHANNEL_ACTIVITY" }) } });
      assert.deepEqual([env.fetchCalls, env.keys()], [[CH],[uc(1)]]);
    });
  });
});

describe("fetchSubsList（/feed/channels の取得と待ち）", () => {
  const FETCHED = { querySelectorAll: (s) => (s === "script" ? [script(data({}, shelf(11, 12)))] : []) };
  const run = async (options, times = 1) => {
    const env = createEnv(options);
    await env.boot();
    for (let i = 0; i < times; i++) await env.respond([guideEntry(1)]);
    return env;
  };

  it("取得に成功したら一覧を描画し、2 回目はキャッシュを使う", async () => {
    const env = await run({ fetchOk: true, channelsDoc: FETCHED }, 2);
    assert.deepEqual([env.fetchCalls, env.keys()], [[CH],[uc(1), uc(11), uc(12)]]);
  });

  it("取得に成功したらアバター付きの一覧だけを sort 付きで保存する", async () => {
    const env = await run({ fetchOk: true, channelsDoc: FETCHED });
    const { list, sort, ts } = JSON.parse(env.store.get(CACHE_KEY));
    assert.deepEqual({ ids: list.map((c) => c.channelId), sort, ts }, { ids: [uc(11), uc(12)], sort: "CHANNEL_ACTIVITY", ts: NOW });
  });

  it("取得できても一覧が空ならキャッシュせず、待ちも入れずに次の描画で取り直す", async () => {
    const env = await run({ fetchOk: true }, 2);
    assert.deepEqual([env.fetchCalls, env.store.has(CACHE_KEY), env.keys()], [times(CH, 2),false, [uc(1)]]);
  });

  it("失敗の直後は再取得せず、2 秒ちょうどで取り直す", async () => {
    const env = await run({ fetchOk: false }, 2);
    assert.deepEqual(env.fetchCalls, times(CH, 1));
    env.advance(1999);
    await env.respond([guideEntry(1)]);
    assert.deepEqual(env.fetchCalls, times(CH, 1));
    env.advance(1);
    await env.respond([guideEntry(1)]);
    assert.deepEqual(env.fetchCalls, times(CH, 2));
  });

  it("失敗が続くと待ちが 2 秒から 4 秒へ延びる", async () => {
    const env = await run({ fetchOk: false });
    env.advance(2000);
    await env.respond([guideEntry(1)]);
    env.advance(3999);
    await env.respond([guideEntry(1)]);
    assert.deepEqual(env.fetchCalls, times(CH, 2));
    env.advance(1);
    await env.respond([guideEntry(1)]);
    assert.deepEqual(env.fetchCalls, times(CH, 3));
  });

  it("通信が例外でも失敗として待ちに入り、guide の項目は描く", async () => {
    const env = await run({ fetchThrows: true }, 2);
    assert.deepEqual([env.fetchCalls, env.keys()], [[CH],[uc(1)]]);
  });

  it("取得中の再描画では fetch を重ねない", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const env = await run({ channelsFetch: () => gate.then(() => ({ ok: true, text: async () => "" })), channelsDoc: FETCHED }, 2);
    assert.deepEqual(env.fetchCalls, times(CH, 1));
    release();
    await env.flush();
    assert.deepEqual(env.keys(), [uc(1), uc(11), uc(12)]);
  });

  describe("parseSubsListFromDom（ytInitialData が無いときの DOM 解析）", () => {
    const channel = (handle, name) => {
      const link = el("a", { id: "main-link", href: handle });
      link.textContent = name;
      return el("ytd-channel-renderer", {}, [link]);
    };
    const bootDom = async (...shelves) => {
      const env = createEnv({ pathname: "/feed/channels" });
      for (const kids of shelves) env.subsSection.appendChild(el("ytd-shelf-renderer", {}, kids));
      await env.boot();
      await env.respond([guideEntry(1)]);
      return env;
    };

    it("棚順に取り込み、重複・名前なし・ハンドルなしは除く", async () => {
      const env = await bootDom(
        [channel("/@a", "A"), channel("/@a", "A again"), channel("/@b", "   "), channel("/watch", "nohandle")],
        [channel("/@c", "C")]);
      assert.deepEqual(env.keys(), [uc(1), "@c", "@a"]);
    });

    it("名前が複数行に二重に入っていても最初の行だけを使う", async () => {
      const env = await bootDom([channel("/@a", "\n  A\n  \n  A\n")]);
      assert.deepEqual(env.box().children.map((a) => a.children.at(-1).textContent), ["ch1", "A"]);
    });

    it("アバターを取れない一覧は 24 時間キャッシュに残さない", async () => {
      const env = await bootDom([channel("/@a", "A")]);
      assert.equal(env.store.has(CACHE_KEY), false);
    });
  });
});

describe("sectionIndex の検証", () => {
  it("添字 0（ホーム等の欄）には描画しない", async () => {
    const env = createEnv();
    await env.boot();
    await env.respond([guideEntry(1)], { sectionIndex: 0 });
    assert.equal(env.box(), null);
  });

  it("添字 0 のとき他の欄の #items へ書かない", async () => {
    const env = createEnv();
    await env.boot();
    await env.respond([guideEntry(1)], { sectionIndex: 0 });
    assert.deepEqual([env.homeItems.children.length, env.homeItems.writes], [1, 0]);
  });

  it("範囲外の添字でも他の欄へ描画しない", async () => {
    const env = createEnv();
    await env.boot();
    await env.respond([guideEntry(1)], { sectionIndex: 99 });
    assert.equal(env.box(), null);
  });

  it("起動直後は描画しない", async () => {
    const env = createEnv();
    await env.boot();
    assert.equal(env.box(), null);
  });

  it("登録欄の添字なら描画する", async () => {
    const env = await createRendered([guideEntry(1)]);
    assert.deepEqual(env.keys(), [uc(1)]);
  });
});

const shelf = (...ids) => ({ itemSectionRenderer: { contents: [{ shelfRenderer: { content: { expandedShelfContentsRenderer: {
  items: ids.map((n) => ({ channelRenderer: { channelId: uc(n), title: { simpleText: `e${n}` },
    navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: `/@e${n}` } } },
    thumbnail: { thumbnails: [{ url: "https://yt3.example/t.jpg", width: 88 }] } } })) } } } }] } });
// 実データの形: 最上位に endpoint は無く（responseContext, contents, header, ...）、印は tab と responseContext にある。
const data = ({ tabEndpoint, browseId } = {}, ...shelves) => ({
  responseContext: { serviceTrackingParams: [{ service: "GFEEDBACK", params: browseId ? [{ key: "browse_id", value: browseId }] : [] }] },
  contents: { twoColumnBrowseResultsRenderer: { tabs: [
    { tabRenderer: { endpoint: tabEndpoint, content: { sectionListRenderer: { contents: shelves } } } }] } },
  header: {}, trackingParams: "x",
});
const channelsTab = { browseEndpoint: { browseId: "FEchannels" } };
const script = (json) => ({ textContent: `var ytInitialData = ${JSON.stringify(json)};` });

describe("/feed/channels の ytInitialData", () => {
  const boot = async (json) => {
    const env = createEnv({ pathname: "/feed/channels" });
    env.scripts.push(script(json));
    await env.boot();
    await env.respond([guideEntry(1)]);
    return env;
  };

  it("棚順と channelId を取り込み、最後の棚の追加分を先に並べる", async () => {
    const env = await boot(data({ tabEndpoint: channelsTab }, shelf(11), shelf(12, 13)));
    assert.deepEqual(env.keys(), [uc(1), uc(12), uc(13), uc(11)]);
  });

  it("取り込めたときは fetch せず、sort を保存する", async () => {
    const env = await boot(data({ tabEndpoint: channelsTab }, shelf(11)));
    assert.deepEqual(env.fetchCalls, []);
    const { list, sort, ts } = JSON.parse(env.store.get(CACHE_KEY));
    assert.deepEqual({ sort, ts, ids: list.map((c) => c.channelId) }, { sort: "CHANNEL_ACTIVITY", ts: NOW, ids: [uc(11)] });
  });

  it("responseContext の browse_id でも FEchannels を確定できる", async () => {
    const env = await boot(data({ browseId: "FEchannels" }, shelf(11)));
    assert.deepEqual(env.keys(), [uc(1), uc(11)]);
    assert.deepEqual(env.fetchCalls, []);
  });

  const UNCONFIRMED = {
    "印が無い": data({}, shelf(11)),
    "別のページ（FEsearch）": data({ tabEndpoint: { browseEndpoint: { browseId: "FEsearch" } }, browseId: "FEsearch" }, shelf(11)),
  };
  for (const [name, json] of Object.entries(UNCONFIRMED)) {
    it(`${name}の ytInitialData は FEchannels と確定できないので使わず、DOM も空なので fetch へ進む`, async () => {
      const env = await boot(json);
      assert.deepEqual(env.keys(), [uc(1)]);
      assert.deepEqual(env.fetchCalls, times(CH, 1));
    });
  }

  it("読込後に SPA 遷移があれば、document の古い ytInitialData は使わない", async () => {
    const env = createEnv({ pathname: "/feed/channels" });
    env.scripts.push(script(data({ tabEndpoint: channelsTab }, shelf(11))));
    await env.boot();
    env.emitDocument("yt-navigate-finish");
    await env.flush();
    vm.runInContext("location.pathname = '/results'", env.context);
    env.emitDocument("yt-navigate-finish");
    vm.runInContext("location.pathname = '/feed/channels'", env.context);
    env.emitDocument("yt-navigate-finish");
    await env.flush();
    await env.respond([guideEntry(1)]);
    assert.deepEqual(env.keys(), [uc(1)]);
    assert.deepEqual(env.fetchCalls, times(CH, 1));
  });
});

describe("配信中の取得（/feed/subscriptions の 1 ページ目）", () => {
  const GUIDE = [guideEntry(1), guideEntry(2, { live: true }), guideEntry(3)];
  const lockup = (id, handle) => ({ lockupViewModel: {
    contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBottomOverlayViewModel: { badges: [
      { thumbnailBadgeViewModel: { badgeStyle: "THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE" } }] } }] } },
    metadata: { lockupMetadataViewModel: { image: { decoratedAvatarViewModel: { rendererContext: { commandContext: { onTap: {
      innertubeCommand: { browseEndpoint: { browseId: id, canonicalBaseUrl: `/${handle}` } } } } } } } } },
  } });
  const feedHtml = (...ids) => `<script>var ytInitialData = ${JSON.stringify({ items: ids.map((n) => lockup(uc(n), "@extra")) })};</script>`;
  const options = (extra = {}) => ({ cache: EXTRA_CACHE(), liveHtml: feedHtml(9), ...extra });
  const deferred = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
  };

  it("guide 外の配信中は live 付きで guide の配信中の直後に出る", async () => {
    const env = await createRendered(GUIDE, options());
    assert.deepEqual(env.keys(), [uc(2), uc(9), uc(1), uc(3)]);
    assert.deepEqual(env.box().children[1].tokens(), ["__cpa-sfx-subs-injected", "__cpa-sfx-subs-live"]);
  });

  it("同一オリジンの GET だけで取得する", async () => {
    const env = await createRendered(GUIDE, options());
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 1));
    assert.deepEqual({ ...env.liveCalls[0].init, signal: undefined },
      { credentials: "same-origin", redirect: "manual", cache: "no-store", signal: undefined });
  });

  it("OFF のときは要求を出さず DOM も変えない", async () => {
    const env = createEnv(options());
    await env.boot({ subsLeftnavInjectAll: false });
    assert.deepEqual(env.liveCalls.map((c) => c.url), []);
    assert.equal(env.box(), null);
  });

  it("並べ替えが五十音順なら取得しない", async () => {
    const env = createEnv(options());
    await env.boot();
    await env.respond(GUIDE, { sort: "CHANNEL_ALPHABETICAL" });
    assert.deepEqual(env.liveCalls.map((c) => c.url), []);
  });

  it("guide に無い登録チャンネルが無ければ取得しない", async () => {
    const env = await createRendered(GUIDE, { liveHtml: feedHtml(9) });
    assert.deepEqual(env.liveCalls.map((c) => c.url), []);
  });

  it("3 分以内の再描画では再取得しない", async () => {
    const env = await createRendered(GUIDE, options());
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 1));
    assert.deepEqual(env.keys(), [uc(2), uc(9), uc(1), uc(3)]);
  });

  it("取得中の再描画でも同時の取得は 1 本だけ", async () => {
    const gate = deferred();
    const env = createEnv(options({ liveFetch: () => gate.promise }));
    await env.boot();
    await env.respond(GUIDE);
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 1));
    gate.resolve({ ok: true, text: async () => feedHtml(9) });
    await env.flush();
    assert.deepEqual(env.keys(), [uc(2), uc(9), uc(1), uc(3)]);
  });

  it("遷移の後に届いた古い結果では描き直さない", async () => {
    const gate = deferred();
    const env = createEnv(options({ liveFetch: () => gate.promise }));
    await env.boot();
    await env.respond(GUIDE);
    env.emitDocument("yt-navigate-start");
    gate.resolve({ ok: true, text: async () => feedHtml(9) });
    await env.flush();
    assert.deepEqual(env.keys(), [uc(2), uc(1), uc(3), uc(9)]);
  });

  it("OFF にすると進行中の取得を中止し、結果も反映しない", async () => {
    const gate = deferred();
    const env = createEnv(options({ liveFetch: () => gate.promise }));
    await env.boot();
    await env.respond(GUIDE);
    await env.settings(FEATURES(false));
    assert.equal(env.liveCalls[0].init.signal.aborted, true);
    gate.resolve({ ok: true, text: async () => feedHtml(9) });
    await env.flush();
    assert.equal(env.box(), null);
  });

  it("失敗したら待ち時間の間は再試行せず、guide だけで描く", async () => {
    const env = createEnv(options({ liveFetch: async () => ({ ok: false }) }));
    await env.boot();
    await env.respond(GUIDE);
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 1));
    assert.deepEqual(env.keys(), [uc(2), uc(1), uc(3), uc(9)]);
  });

  it("3 分未満では要求を出さず、3 分を過ぎると再取得する", async () => {
    const env = await createRendered(GUIDE, options());
    env.advance(SearchFixer.SUBS_LIVE_TTL_MS - 1000);
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 1));
    env.advance(2000);
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 2));
  });

  it("失敗でも最後の GET から 3 分未満は出さず、失敗が続くと待ちが延びて上限は STALE", async () => {
    const env = createEnv(options({ liveFetch: async () => ({ ok: false }) }));
    await env.boot();
    await env.respond(GUIDE);
    env.advance(SearchFixer.SUBS_LIVE_TTL_MS - 1000);
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 1));
    env.advance(2000);
    await env.respond(GUIDE); // 2 回目の GET（失敗 2 回目）。次の待ちは 6 分
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 2));
    env.advance(SearchFixer.SUBS_LIVE_TTL_MS * 2 - 1000);
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 2));
    env.advance(2000);
    await env.respond(GUIDE); // 3 回目。次の待ちは上限の 10 分
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 3));
    env.advance(SearchFixer.SUBS_LIVE_STALE_MS - 1000);
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 3));
    env.advance(2000);
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 4));
  });

  it("STALE を過ぎた結果は破棄し、失敗しても guide だけで描く", async () => {
    let ok = true;
    const env = createEnv(options({ liveFetch: async () => (ok ? { ok: true, text: async () => feedHtml(9) } : { ok: false }) }));
    await env.boot();
    await env.respond(GUIDE);
    ok = false;
    env.advance(SearchFixer.SUBS_LIVE_TTL_MS + 1000);
    await env.respond(GUIDE);
    assert.deepEqual(env.keys(), [uc(2), uc(9), uc(1), uc(3)], "STALE 以内の前回結果は使う");
    env.advance(SearchFixer.SUBS_LIVE_STALE_MS);
    await env.respond(GUIDE);
    assert.deepEqual(env.keys(), [uc(2), uc(1), uc(3), uc(9)]);
  });

  it("タイムアウト等の AbortError は失敗として待ちに入り、OFF による中止は待ちに数えない", async () => {
    const abortError = Object.assign(new Error("timeout"), { name: "AbortError" });
    const env = createEnv(options({ liveFetch: async () => { throw abortError; } }));
    await env.boot();
    await env.respond(GUIDE);
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 1));
    assert.deepEqual(env.keys(), [uc(2), uc(1), uc(3), uc(9)]);
    await env.settings(FEATURES(false));
    await env.settings(FEATURES(true));
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 2), "OFF で状態を破棄したので再び取得できる");
  });

  it("Content-Length が上限を超える本文は読まずに失敗扱いにする", async () => {
    let read = false;
    const env = createEnv(options({ liveFetch: async () => ({ ok: true, headers: { get: () => String(9 * 1024 * 1024) },
      text: async () => { read = true; return feedHtml(9); } }) }));
    await env.boot();
    await env.respond(GUIDE);
    assert.equal(read, false);
    assert.deepEqual(env.keys(), [uc(2), uc(1), uc(3), uc(9)]);
  });

  it("表示中の /feed/subscriptions でも、読込から 3 分を過ぎた document は使わず GET にする", async () => {
    const env = createEnv(options({ pathname: "/feed/subscriptions" }));
    env.scripts.push({ textContent: feedHtml(9).replace(/^<script>|<\/script>$/g, "") });
    env.advance(SearchFixer.SUBS_LIVE_TTL_MS);
    await env.boot();
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), times(LIVE, 1));
  });

  it("表示中の /feed/subscriptions は document の ytInitialData を使い、取得しない", async () => {
    const env = createEnv(options({ pathname: "/feed/subscriptions" }));
    env.scripts.push({ textContent: feedHtml(9).replace(/^<script>|<\/script>$/g, "") });
    await env.boot();
    await env.respond(GUIDE);
    assert.deepEqual(env.liveCalls.map((c) => c.url), []);
    assert.deepEqual(env.keys(), [uc(2), uc(9), uc(1), uc(3)]);
  });
});
