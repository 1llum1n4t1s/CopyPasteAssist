"use strict";
// search-fixer.js の登録チャンネルまわり（一覧取得・「すべての登録チャンネル」ショートカット・並べ替えラベル補正・
// グリッド撤去・orphan 時の後始末）と、フィードの海外判定・検索結果の関連度降格・設定の storage 通知。
// 「関連が強い」欄の非表示（applySubscriptionsRelevant）の各結果は subscriptions-relevant.test.js が持つので、ここでは重ねない。
// cccc の cognitive が 5 を超えるか正規表現を持つ関数を、IIFE 内から seam 経由で直接呼ぶ。
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadSearchFixer, fakeNode, fakeDocument, trackingObserverClass } = require("./_search-fixer-harness");
const { createDocument, FakeElement } = require("./_fake-dom");
const { StorageKeys, SearchFixer } = require("./_load-actions");

const SEAM = `{
  fetchSubsList, applySubsAllShortcut, startSubsSortLabelRepair, stopSubsSortLabelRepair, isForeignLockup, highlightMismatchedVideos,
  detachSubsChannelsGrid, cleanupAllSearchFixerStateForOrphan,
  get active() { return active; }, set active(v) { active = v; }, get features() { return features; }, set features(v) { features = v; },
  get gridItems() { return gridItems; }, get blockedChannelKeys() { return blockedChannelKeys; },
  get orphanCleanupRan() { return orphanCleanupRan; },
  get subsGridState() { return subsGridState; }, set subsGridState(v) { subsGridState = v; },
  get subsSortRepair() { return subsSortRepair; }, set subsSortRepair(v) { subsSortRepair = v; },
  get subsSortFrozen() { return subsSortFrozen; }, set subsSortFrozen(v) { subsSortFrozen = v; },
  get subsGridCardsObserver() { return subsGridCardsObserver; }, set subsGridCardsObserver(v) { subsGridCardsObserver = v; },
  get subsGridCardsScanTimer() { return subsGridCardsScanTimer; }, set subsGridCardsScanTimer(v) { subsGridCardsScanTimer = v; },
  get subsGridResizeListener() { return subsGridResizeListener; }, set subsGridResizeListener(v) { subsGridResizeListener = v; },
  get subsThumbFetchQueue() { return subsThumbFetchQueue; }, get subsThumbFetchingHandles() { return subsThumbFetchingHandles; },
  get subsThumbFetchAbort() { return subsThumbFetchAbort; }, set subsThumbFetchAbort(v) { subsThumbFetchAbort = v; },
  get subsListFetchAbort() { return subsListFetchAbort; }, set subsListFetchAbort(v) { subsListFetchAbort = v; },
  get subsListFetchInFlight() { return subsListFetchInFlight; },
  get subsListFetchBackoffMs() { return subsListFetchBackoffMs; }, set subsListFetchBackoffMs(v) { subsListFetchBackoffMs = v; },
  get subsListFetchLastFailedAt() { return subsListFetchLastFailedAt; }, set subsListFetchLastFailedAt(v) { subsListFetchLastFailedAt = v; },
  get foreignOriginCache() { return foreignOriginCache; }
}`;
const NODE = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
const LIST_KEY = "__cpa_subs_list_v4";
const GRID_CLASS = "__cpa-sfx-subs-grid";
const TOOLBAR_ID = "__cpa-sfx-subs-toolbar";
const SHORTCUT = "__cpa-sfx-subs-shortcut";
const CARD_MARKER = "data-cpa-subs-card";
const never = () => new Promise(() => {});

const chromeWith = (overrides = {}) => ({
  runtime: { id: "extension", onMessage: { addListener() {} } },
  i18n: { getMessage: (key) => key },
  storage: { local: { get: never, set: () => Promise.resolve() }, onChanged: { addListener() {} } },
  ...overrides,
});

/** 起動済みの search-fixer（マスター ON）。pathname 既定は /feed/channels。 */
const setup = ({ pathname = "/feed/channels", search = "", features = {}, active = true, globals = {}, ...options } = {}) => {
  const document = options.document ?? createDocument();
  const observers = [];
  const clock = { t: 0 };
  const env = loadSearchFixer({
    seam: SEAM, pathname, search, document, ...options,
    globals: { Node: NODE, Element: FakeElement, MutationObserver: trackingObserverClass(observers), IntersectionObserver: trackingObserverClass(observers), performance: { now: () => clock.t }, ...globals },
  });
  env.fns.active = active;
  env.fns.features = features;
  return { ...env, document, observerList: observers, clock };
};

const element = (tag, id = "", text = "") => {
  const node = new FakeElement(tag);
  node.appendChild = (child) => { node.append(child); return child; };
  if (id) node.id = id;
  node.textContent = text;
  return node;
};

describe("fetchSubsList", () => {
  const listCard = (handle, name, avatar = "https://yt3.example/a.jpg") => {
    const card = element("ytd-channel-renderer");
    const main = element("a", "main-link", name);
    main.setAttribute("href", `/${handle}`);
    const wrap = element("div", "avatar");
    const img = element("img");
    if (avatar) img.setAttribute("src", avatar);
    wrap.append(img);
    card.append(main, wrap);
    return card;
  };
  const docWith = (...cards) => { const doc = createDocument(); doc.body.append(...cards); return doc; };
  const expected = (handle, name, avatarUrl = "https://yt3.example/a.jpg") => ({ handle, name, href: `/${handle}`, avatarUrl, channelId: "", shelf: 0 });
  const FEED = "<feed html>";
  const fetching = ({ response = { ok: true, text: async () => FEED }, parsed = docWith(listCard("@alice", "alice")), ...options } = {}) => {
    const calls = [];
    const fetch = async (url, init) => {
      calls.push({ url, init });
      if (response instanceof Error) throw response;
      return response;
    };
    const DOMParser = class { parseFromString(html) { return html === FEED ? parsed : docWith(); } };
    return { calls, ...setup({ pathname: "/results", fetch, globals: { DOMParser }, ...options }) };
  };
  const seedCache = (env, data) => env.store.set(LIST_KEY, JSON.stringify(data));

  it("a fresh cache entry for the same sort", async () => {
    const env = fetching();
    seedCache(env, { list: [expected("@cached", "cached")], ts: env.now, accountId: null, sort: "name" });
    assert.deepEqual([await env.fns.fetchSubsList("name"), env.calls], [[expected("@cached", "cached")], []]);
  });

  it("a cache entry for another sort", async () => {
    const env = fetching();
    seedCache(env, { list: [expected("@cached", "cached")], ts: env.now, accountId: null, sort: "other" });
    assert.deepEqual(await env.fns.fetchSubsList("name"), [expected("@alice", "alice")]);
  });

  it("the live channels page with every avatar present", async () => {
    const document = docWith(listCard("@bob", "bob"));
    const env = fetching({ pathname: "/feed/channels", document });
    const list = await env.fns.fetchSubsList("name");
    assert.deepEqual([list, env.calls, JSON.parse(env.store.get(LIST_KEY)).list], [[expected("@bob", "bob")], [], [expected("@bob", "bob")]]);
  });

  it("the live channels page with a missing avatar", async () => {
    const document = docWith(listCard("@bob", "bob", ""));
    const env = fetching({ pathname: "/feed/channels", document });
    const list = await env.fns.fetchSubsList("name");
    assert.deepEqual([list, env.store.has(LIST_KEY)], [[expected("@bob", "bob", "")], false]);
  });

  it("the live channels page with no channels yet", async () => {
    const env = fetching({ pathname: "/feed/channels", document: docWith() });
    assert.deepEqual(await env.fns.fetchSubsList("name"), [expected("@alice", "alice")]);
  });

  it("a fetched page with channels", async () => {
    const env = fetching();
    const list = await env.fns.fetchSubsList("name");
    assert.deepEqual([list, JSON.parse(env.store.get(LIST_KEY))], [[expected("@alice", "alice")], { list, ts: env.now, accountId: null, sort: "name" }]);
  });

  it("the request goes to the same origin with manual redirects", async () => {
    const env = fetching();
    await env.fns.fetchSubsList("name");
    const [{ url, init }] = env.calls;
    assert.deepEqual([url, init.credentials, init.redirect, init.signal instanceof AbortSignal], ["/feed/channels", "same-origin", "manual", true]);
  });

  it("a fetched page with channels resets the backoff", async () => {
    const env = fetching();
    env.fns.subsListFetchBackoffMs = 4000;
    await env.fns.fetchSubsList("name");
    assert.equal(env.fns.subsListFetchBackoffMs, 0);
  });

  it("a fetched page without channels", async () => {
    const env = fetching({ parsed: docWith() });
    env.fns.subsListFetchBackoffMs = 4000;
    const list = await env.fns.fetchSubsList("name");
    assert.deepEqual([list, env.store.has(LIST_KEY), env.fns.subsListFetchBackoffMs], [[], false, 4000]);
  });

  it("a response that is not ok", async () => {
    const env = fetching({ response: { ok: false } });
    assert.deepEqual([await env.fns.fetchSubsList("name"), env.fns.subsListFetchBackoffMs, env.fns.subsListFetchLastFailedAt], [null, 2000, env.now]);
  });

  it("a request that fails", async () => {
    const env = fetching({ response: new Error("offline") });
    assert.deepEqual([await env.fns.fetchSubsList("name"), env.fns.subsListFetchBackoffMs], [null, 2000]);
  });

  it("a second failure after the backoff doubles it", async () => {
    const env = fetching({ response: { ok: false } });
    env.fns.subsListFetchBackoffMs = 2000;
    env.fns.subsListFetchLastFailedAt = env.now - 2000;
    await env.fns.fetchSubsList("name");
    assert.equal(env.fns.subsListFetchBackoffMs, 4000);
  });

  it("the backoff stops growing at 60 seconds", async () => {
    const env = fetching({ response: { ok: false } });
    env.fns.subsListFetchBackoffMs = 40000;
    env.fns.subsListFetchLastFailedAt = env.now - 40000;
    await env.fns.fetchSubsList("name");
    assert.equal(env.fns.subsListFetchBackoffMs, 60000);
  });

  it("a call inside the backoff window", async () => {
    const env = fetching();
    env.fns.subsListFetchBackoffMs = 2000;
    env.fns.subsListFetchLastFailedAt = env.now - 1999;
    assert.deepEqual([await env.fns.fetchSubsList("name"), env.calls], [null, []]);
  });

  it("a call exactly when the backoff window ends", async () => {
    const env = fetching();
    env.fns.subsListFetchBackoffMs = 2000;
    env.fns.subsListFetchLastFailedAt = env.now - 2000;
    assert.deepEqual(await env.fns.fetchSubsList("name"), [expected("@alice", "alice")]);
  });

  it("a second call while the first is still in flight", async () => {
    const env = fetching();
    const first = env.fns.fetchSubsList("name");
    const second = env.fns.fetchSubsList("name");
    await Promise.all([first, second]);
    assert.equal(env.calls.length, 1);
  });

  it("the in-flight request is released when it finishes", async () => {
    const env = fetching();
    await env.fns.fetchSubsList("name");
    assert.deepEqual([env.fns.subsListFetchInFlight, env.fns.subsListFetchAbort], [null, null]);
  });
});

describe("applySubsAllShortcut", () => {
  const withGuide = ({ withItems = true, channels = 1, ...options } = {}) => {
    const env = setup({ pathname: "/", features: { subsAllShortcut: true }, ...options });
    env.document.createElementNS = (_ns, tag) => element(tag);
    env.document.createElement = (tag) => element(tag);
    const section = element("ytd-guide-section-renderer");
    const header = element("ytd-guide-entry-renderer", "header-entry");
    const link = element("a");
    link.setAttribute("title", "Subscriptions");
    header.append(link);
    section.append(header);
    const items = element("div", "items");
    const first = channels > 0 ? element("ytd-guide-entry-renderer") : null;
    if (first) items.append(first);
    items.querySelector = (selector) => (selector.includes(":not(#header-entry)") ? first : null);
    if (withItems) section.append(items);
    env.document.body.append(section);
    return { ...env, section, items, first };
  };
  const shortcutIn = (env) => env.document.querySelector(`.${SHORTCUT}`);

  it("the extension context was lost", () => {
    const env = withGuide();
    env.chrome.runtime.id = undefined;
    env.fns.applySubsAllShortcut();
    assert.equal(shortcutIn(env), null);
  });

  it("the feature on, with a channel entry", () => {
    const env = withGuide();
    env.fns.applySubsAllShortcut();
    assert.deepEqual(env.items.children, [shortcutIn(env), env.first]);
  });

  it("the feature on, without channel entries", () => {
    const env = withGuide({ channels: 0 });
    env.fns.applySubsAllShortcut();
    assert.deepEqual(env.items.children, [shortcutIn(env)]);
  });

  it("the shortcut content", () => {
    const env = withGuide();
    env.fns.applySubsAllShortcut();
    const entry = shortcutIn(env);
    assert.deepEqual([entry.href, entry.title, entry.getAttribute("aria-label"), entry.children.map((child) => child.className)], ["/feed/channels", "subsAllShortcutLabel", "subsAllShortcutLabel", [`${SHORTCUT}-icon`, `${SHORTCUT}-label`]]);
  });

  it("a locale without the label message", () => {
    const env = withGuide({ chrome: chromeWith({ i18n: { getMessage: () => "" } }) });
    env.fns.applySubsAllShortcut();
    assert.equal(shortcutIn(env).title, "All subscriptions");
  });

  it("a second call keeps one shortcut", () => {
    const env = withGuide();
    env.fns.applySubsAllShortcut();
    env.fns.applySubsAllShortcut();
    assert.equal(env.items.children.length, 2);
  });

  it("the feature turned off after the shortcut was added", () => {
    const env = withGuide();
    env.fns.applySubsAllShortcut();
    env.fns.features = {};
    env.fns.applySubsAllShortcut();
    assert.equal(shortcutIn(env), null);
  });

  it("the master switch off", () => {
    const env = withGuide({ active: false });
    env.fns.applySubsAllShortcut();
    assert.equal(shortcutIn(env), null);
  });

  it("no subscriptions section", () => {
    const env = setup({ pathname: "/", features: { subsAllShortcut: true } });
    env.fns.applySubsAllShortcut();
    assert.equal(shortcutIn(env), null);
  });

  it("a section without an items container", () => {
    const env = withGuide({ withItems: false });
    env.fns.applySubsAllShortcut();
    assert.equal(shortcutIn(env), null);
  });

  /** 新しい guide: 全体を包む section の #items にホームと折りたたみ欄が並び、登録欄の項目は #section-items にある。 */
  const withNewGuide = () => {
    const env = setup({ pathname: "/", features: { subsAllShortcut: true } });
    env.document.createElementNS = (_ns, tag) => element(tag);
    env.document.createElement = (tag) => element(tag);
    const header = element("ytd-guide-entry-renderer", "header-entry");
    const link = element("a");
    link.setAttribute("title", "Subscriptions");
    link.setAttribute("href", "/feed/subscriptions");
    header.append(link);
    const headerBox = element("div", "header");
    headerBox.append(header);
    const sectionItems = element("div", "section-items");
    const first = element("ytd-guide-entry-renderer");
    sectionItems.append(first);
    sectionItems.querySelector = (selector) => (selector.includes(":not(#header-entry)") ? first : null);
    const wrapper = element("div", "section-items-wrapper");
    wrapper.append(sectionItems);
    const collapsible = element("ytd-guide-collapsible-section-entry-renderer");
    // 本番は localName で折りたたみ欄を見分ける（FakeElement は localName を持たないため足す）。
    collapsible.localName = "ytd-guide-collapsible-section-entry-renderer";
    collapsible.append(headerBox, wrapper);
    const outerItems = element("div", "items");
    const home = element("ytd-guide-entry-renderer");
    outerItems.append(home, collapsible);
    const outer = element("ytd-guide-section-renderer");
    outer.append(outerItems);
    env.document.body.append(outer);
    return { ...env, outerItems, home, collapsible, sectionItems, first };
  };

  it("the new guide puts the shortcut at the top of the subscriptions list, not above Home", () => {
    const env = withNewGuide();
    env.fns.applySubsAllShortcut();
    assert.deepEqual(env.sectionItems.children, [shortcutIn(env), env.first]);
    assert.deepEqual(env.outerItems.children, [env.home, env.collapsible]);
  });

  it("a shortcut left outside the subscriptions list is moved into it", () => {
    const env = withNewGuide();
    const stale = element("a");
    stale.className = SHORTCUT;
    env.outerItems.prepend(stale);
    env.fns.applySubsAllShortcut();
    assert.deepEqual(env.sectionItems.children, [shortcutIn(env), env.first]);
    assert.deepEqual(env.outerItems.children, [env.home, env.collapsible]);
  });

  it("a shortcut stays while the subscriptions list is missing", () => {
    const env = setup({ pathname: "/", features: { subsAllShortcut: true } });
    const existing = element("a");
    existing.className = SHORTCUT;
    env.document.body.append(existing);
    env.fns.applySubsAllShortcut();
    assert.equal(shortcutIn(env), existing);
  });
});

describe("isForeignLockup", () => {
  const FOREIGN = "Привет мир";
  const link = (href, text) => fakeNode({ attrs: { href }, text });
  const lockup = ({ channel = link("/@abc", "abc"), titleAttr = null, h3 = null } = {}) => fakeNode({
    find: [
      [/ytLockupMetadataViewModelMetadata/, channel],
      ['a[href*="/watch"][title]', titleAttr ? fakeNode({ attrs: { title: titleAttr } }) : null],
      ["h3", h3 === null ? null : fakeNode({ text: h3 })],
    ],
  });
  const check = (card, cached) => {
    const { fns } = setup({ pathname: "/" });
    if (cached) fns.foreignOriginCache.set("@abc", cached);
    return fns.isForeignLockup(card);
  };

  it("a title attribute in a foreign script", () => {
    assert.equal(check(lockup({ titleAttr: FOREIGN })), true);
  });

  it("a title in the heading when there is no title attribute", () => {
    assert.equal(check(lockup({ h3: FOREIGN })), true);
  });

  it("a title in the home script", () => {
    assert.equal(check(lockup({ titleAttr: "こんにちは" })), false);
  });

  it("a Latin title with a foreign channel name", () => {
    assert.equal(check(lockup({ titleAttr: "Hello", channel: link("/@abc", FOREIGN) })), true);
  });

  it("a Latin title and a channel known to be foreign", () => {
    assert.equal(check(lockup({ titleAttr: "Hello" }), "foreign"), true);
  });

  it("a Latin title and a channel known to be at home", () => {
    assert.equal(check(lockup({ titleAttr: "Hello" }), "home"), false);
  });

  it("a Latin title without a channel link", () => {
    assert.equal(check(lockup({ titleAttr: "Hello", channel: null })), false);
  });

  it("no title at all", () => {
    assert.equal(check(lockup({ channel: link("/@abc", "") })), false);
  });
});

describe("highlightMismatchedVideos", () => {
  const PROCESSED = "cpa-sfx-processed";
  const DEMOTED = "cpa-sfx-demoted";
  const video = ({ title = "Cat video", desc = null, container = true, processed = false } = {}) => {
    const box = fakeNode();
    return fakeNode({
      classes: processed ? [PROCESSED] : [], box,
      find: [
        ["#dismissible", container ? box : null],
        ["#video-title", title === null ? null : fakeNode({ text: title })],
        [".metadata-snippet-text", desc === null ? null : fakeNode({ text: desc })],
      ],
    });
  };
  const run = (videos, { pathname = "/results", search = "?search_query=cat", features = { demoteUnmatched: true }, active = true } = {}) => {
    const document = fakeDocument({ findAll: [[/ytd-video-renderer/, () => videos.filter((v) => !v.classList.contains(PROCESSED))]] });
    const env = setup({ pathname, search, document, features, active });
    env.fns.highlightMismatchedVideos();
    return env;
  };

  it("a title that contains the keyword", () => {
    const item = video();
    run([item]);
    assert.deepEqual([item.classList.contains(PROCESSED), item.box.classList.contains(DEMOTED)], [true, false]);
  });

  it("a title that does not contain the keyword", () => {
    const item = video({ title: "Dog video" });
    run([item]);
    assert.equal(item.box.classList.contains(DEMOTED), true);
  });

  it("a description that contains the keyword", () => {
    const item = video({ title: "Dog video", desc: "about my CAT" });
    run([item]);
    assert.equal(item.box.classList.contains(DEMOTED), false);
  });

  it("a keyword in another letter case", () => {
    const item = video({ title: "CAT" });
    run([item]);
    assert.equal(item.box.classList.contains(DEMOTED), false);
  });

  it("only the second keyword matches", () => {
    const item = video({ title: "dog" });
    run([item], { search: "?search_query=cat+dog" });
    assert.equal(item.box.classList.contains(DEMOTED), false);
  });

  it("a one-letter word and a stop word are not keywords", () => {
    const item = video({ title: "x and the" });
    run([item], { search: "?search_query=x+and+the+cat" });
    assert.equal(item.box.classList.contains(DEMOTED), true);
  });

  it("a query made only of stop words", () => {
    const item = video({ title: "Dog" });
    run([item], { search: "?search_query=the+a" });
    assert.equal(item.classList.contains(PROCESSED), false);
  });

  it("a blank query", () => {
    const item = video();
    run([item], { search: "?search_query=%20%20" });
    assert.equal(item.classList.contains(PROCESSED), false);
  });

  it("no query parameter", () => {
    const item = video();
    run([item], { search: "" });
    assert.equal(item.classList.contains(PROCESSED), false);
  });

  it("a page that is not the search results", () => {
    const item = video({ title: "Dog" });
    run([item], { pathname: "/watch" });
    assert.equal(item.classList.contains(PROCESSED), false);
  });

  it("the demote feature off", () => {
    const item = video({ title: "Dog" });
    run([item], { features: {} });
    assert.equal(item.classList.contains(PROCESSED), false);
  });

  it("a video without a container", () => {
    const item = video({ title: "Dog", container: false });
    run([item]);
    assert.equal(item.classList.contains(PROCESSED), true);
  });

  it("a video without a title element", () => {
    const item = video({ title: null });
    run([item]);
    assert.deepEqual([item.classList.contains(PROCESSED), item.box.classList.contains(DEMOTED)], [true, false]);
  });

  it("a video that was already processed", () => {
    const item = video({ title: "Dog", processed: true });
    run([item]);
    assert.equal(item.box.classList.contains(DEMOTED), false);
  });
});

describe("detachSubsChannelsGrid", () => {
  const gridCard = (parent, attrs = {}) => {
    const card = element("ytd-channel-renderer");
    for (const [name, value] of Object.entries(attrs)) card.setAttribute(name, value);
    parent.append(card);
    return card;
  };
  const gridEnv = (options) => {
    const env = setup(options);
    env.document.documentElement.classList.add(GRID_CLASS);
    env.fns.subsGridState = { toolbar: null, search: null, observer: null };
    return env;
  };

  it("the grid class", () => {
    const env = gridEnv();
    env.fns.detachSubsChannelsGrid();
    assert.equal(env.document.documentElement.classList.contains(GRID_CLASS), false);
  });

  it("the toolbar", () => {
    const env = gridEnv();
    env.document.body.append(element("div", TOOLBAR_ID));
    env.fns.detachSubsChannelsGrid();
    assert.equal(env.document.getElementById(TOOLBAR_ID), null);
  });

  it("a running sort label repair", () => {
    const env = gridEnv();
    let stops = 0;
    env.fns.subsSortRepair = { stop: () => { stops += 1; } };
    env.fns.detachSubsChannelsGrid();
    assert.deepEqual([stops, env.fns.subsSortRepair], [1, null]);
  });

  it("the cards observer and its pending scan timer", () => {
    const env = gridEnv();
    const observer = { disconnects: 0, disconnect() { this.disconnects += 1; } };
    env.fns.subsGridCardsObserver = observer;
    env.fns.subsGridCardsScanTimer = 7;
    env.fns.detachSubsChannelsGrid();
    assert.deepEqual([observer.disconnects, env.fns.subsGridCardsObserver, env.fns.subsGridCardsScanTimer, env.timers[0]?.cancelled], [1, null, 0, undefined]);
  });

  it("the resize listener and its column variable", () => {
    const env = gridEnv();
    env.fns.subsGridResizeListener = () => {};
    env.document.documentElement.style.setProperty("--cpa-sfx-subs-items-per-row", "3");
    env.fns.detachSubsChannelsGrid();
    assert.deepEqual([env.fns.subsGridResizeListener, env.document.documentElement.style.getPropertyValue("--cpa-sfx-subs-items-per-row")], [null, ""]);
  });

  it("the queued thumbnail fetches", () => {
    const env = gridEnv();
    const abort = new AbortController();
    env.fns.subsThumbFetchAbort = abort;
    env.fns.subsThumbFetchQueue.push({ card: null, handle: "@a" });
    env.fns.subsThumbFetchingHandles.add("@a");
    env.fns.detachSubsChannelsGrid();
    assert.deepEqual([abort.signal.aborted, env.fns.subsThumbFetchQueue.length, env.fns.subsThumbFetchingHandles.size], [true, 0, 0]);
  });

  it("the thumbnail observer", () => {
    const env = gridEnv();
    const observer = { disconnects: 0, disconnect() { this.disconnects += 1; } };
    env.fns.subsGridState.observer = observer;
    env.fns.detachSubsChannelsGrid();
    assert.equal(observer.disconnects, 1);
  });

  it("a thumbnail observer that throws on disconnect", () => {
    const env = gridEnv();
    env.fns.subsGridState.observer = { disconnect() { throw new Error("gone"); } };
    env.fns.detachSubsChannelsGrid();
    assert.equal(env.fns.subsGridState, null);
  });

  it("a card marked as ours", () => {
    const env = gridEnv();
    const card = gridCard(env.document.body, { [CARD_MARKER]: "", "data-cpa-subs-styled": "", hidden: "" });
    card.style.order = "3";
    env.fns.detachSubsChannelsGrid();
    assert.deepEqual([card.hasAttribute(CARD_MARKER), card.hasAttribute("data-cpa-subs-styled"), card.hasAttribute("hidden"), card.style.order], [false, false, false, ""]);
  });

  it("a card hidden by YouTube itself", () => {
    const env = gridEnv();
    const card = gridCard(env.document.body, { hidden: "" });
    env.fns.detachSubsChannelsGrid();
    assert.equal(card.hasAttribute("hidden"), true);
  });

  it("a shelf emptied by the grid filter", () => {
    const env = gridEnv();
    const shelf = element("ytd-shelf-renderer");
    shelf.setAttribute("hidden", "");
    shelf.setAttribute("data-cpa-shelf-empty", "");
    env.document.body.append(shelf);
    env.fns.detachSubsChannelsGrid();
    assert.deepEqual([shelf.hasAttribute("hidden"), shelf.hasAttribute("data-cpa-shelf-empty")], [false, false]);
  });

  it("the grid state", () => {
    const env = gridEnv();
    env.fns.detachSubsChannelsGrid();
    assert.equal(env.fns.subsGridState, null);
  });

  it("a grid that was never active leaves the cards alone", () => {
    const env = setup();
    const card = gridCard(env.document.body, { [CARD_MARKER]: "", hidden: "" });
    env.fns.detachSubsChannelsGrid();
    assert.deepEqual([card.hasAttribute(CARD_MARKER), card.hasAttribute("hidden")], [true, true]);
  });

  it("a grid that was never active still removes the class and toolbar", () => {
    const env = setup();
    env.document.documentElement.classList.add(GRID_CLASS);
    env.document.body.append(element("div", TOOLBAR_ID));
    env.fns.detachSubsChannelsGrid();
    assert.deepEqual([env.document.documentElement.classList.contains(GRID_CLASS), env.document.getElementById(TOOLBAR_ID)], [false, null]);
  });
});

describe("cleanupAllSearchFixerStateForOrphan", () => {
  it("the first call stops the sort label repair even without a grid state", () => {
    const env = setup();
    let stops = 0;
    env.fns.subsSortRepair = { stop: () => { stops += 1; } };
    env.fns.cleanupAllSearchFixerStateForOrphan();
    assert.deepEqual([stops, env.fns.orphanCleanupRan], [1, true]);
  });

  it("a second call does nothing", () => {
    const env = setup();
    env.fns.cleanupAllSearchFixerStateForOrphan();
    const abort = new AbortController();
    env.fns.subsListFetchAbort = abort;
    env.fns.cleanupAllSearchFixerStateForOrphan();
    assert.equal(abort.signal.aborted, false);
  });

  it("a grid that was active", () => {
    const env = setup();
    env.document.documentElement.classList.add(GRID_CLASS);
    const toolbar = element("div", TOOLBAR_ID);
    env.document.body.append(toolbar);
    const observer = { disconnects: 0, disconnect() { this.disconnects += 1; } };
    env.fns.subsGridState = { toolbar, search: null, observer };
    env.fns.cleanupAllSearchFixerStateForOrphan();
    assert.deepEqual([env.fns.subsGridState, env.document.documentElement.classList.contains(GRID_CLASS), env.document.getElementById(TOOLBAR_ID), observer.disconnects], [null, false, null, 2]);
  });

  it("the list fetch in flight", () => {
    const env = setup();
    const abort = new AbortController();
    env.fns.subsListFetchAbort = abort;
    env.fns.cleanupAllSearchFixerStateForOrphan();
    assert.deepEqual([abort.signal.aborted, env.fns.subsListFetchAbort], [true, null]);
  });

  it("the thumbnail fetches", () => {
    const env = setup();
    const abort = new AbortController();
    env.fns.subsThumbFetchAbort = abort;
    env.fns.subsThumbFetchQueue.push({ card: null, handle: "@a" });
    env.fns.cleanupAllSearchFixerStateForOrphan();
    assert.deepEqual([abort.signal.aborted, env.fns.subsThumbFetchQueue.length], [true, 0]);
  });

  it("the cards observer", () => {
    const env = setup();
    const observer = { disconnects: 0, disconnect() { this.disconnects += 1; } };
    env.fns.subsGridCardsObserver = observer;
    env.fns.cleanupAllSearchFixerStateForOrphan();
    assert.deepEqual([observer.disconnects, env.fns.subsGridCardsObserver], [1, null]);
  });

  it("a step that throws does not stop the later steps", () => {
    const env = setup();
    env.fns.subsSortRepair = { stop() { throw new Error("broken"); } };
    const abort = new AbortController();
    env.fns.subsListFetchAbort = abort;
    env.fns.cleanupAllSearchFixerStateForOrphan();
    assert.equal(abort.signal.aborted, true);
  });

  it("the hidden subscriptions section is shown again", () => {
    const env = setup({ pathname: "/feed/subscriptions" });
    const section = element("ytd-rich-section-renderer");
    const header = element("ytd-rich-shelf-renderer");
    const heading = element("div", "rich-shelf-header");
    heading.append(element("h2", "", "Most relevant"));
    header.append(heading);
    section.append(header);
    section.classList.add("__cpa-sfx-hide-subs-relevant");
    env.document.body.append(section);
    env.fns.cleanupAllSearchFixerStateForOrphan();
    assert.equal(section.classList.contains("__cpa-sfx-hide-subs-relevant"), false);
  });
});

describe("the storage change listener", () => {
  const listening = (options = {}) => {
    let listener;
    const chrome = chromeWith({ storage: { local: { get: never, set: () => Promise.resolve() }, onChanged: { addListener: (fn) => { listener = fn; } } } });
    const env = setup({ pathname: "/feed/subscriptions", chrome, active: false, ...options });
    const section = element("ytd-rich-section-renderer");
    const shelf = element("ytd-rich-shelf-renderer");
    const header = element("div", "rich-shelf-header");
    header.append(element("h2", "", "Most relevant"));
    shelf.append(header);
    section.append(shelf);
    env.document.body.append(section);
    return { ...env, section, change: (changes, area = "local") => listener(changes, area) };
  };
  const hidden = (env) => env.section.classList.contains("__cpa-sfx-hide-subs-relevant");
  const on = { [StorageKeys.SEARCH_FIXER_ENABLED]: { newValue: true }, [StorageKeys.SEARCH_FIXER_FEATURES]: { newValue: { hideSubscriptionsRelevant: true } } };

  it("the master switch and the features turned on", () => {
    const env = listening();
    env.change(on);
    assert.deepEqual([env.fns.active, env.fns.features.hideSubscriptionsRelevant, hidden(env)], [true, true, true]);
  });

  it("the master switch turned off", () => {
    const env = listening();
    env.change(on);
    env.change({ [StorageKeys.SEARCH_FIXER_ENABLED]: { newValue: false } });
    assert.deepEqual([env.fns.active, hidden(env)], [false, false]);
  });

  it("a master value that is not exactly true", () => {
    const env = listening();
    env.change({ [StorageKeys.SEARCH_FIXER_ENABLED]: { newValue: 1 } });
    assert.equal(env.fns.active, false);
  });

  it("features that miss some keys are filled with the defaults", () => {
    const env = listening();
    env.change({ [StorageKeys.SEARCH_FIXER_FEATURES]: { newValue: { hideSubscriptionsRelevant: true } } });
    assert.deepEqual(env.fns.features, SearchFixer.mergeFeatures({ hideSubscriptionsRelevant: true }));
  });

  it("the grid column count", () => {
    const env = listening();
    env.change({ [StorageKeys.SEARCH_FIXER_GRID_ITEMS]: { newValue: 5 } });
    assert.equal(env.fns.gridItems, 5);
  });

  it("a grid column count out of range", () => {
    const env = listening();
    env.change({ [StorageKeys.SEARCH_FIXER_GRID_ITEMS]: { newValue: 99 } });
    assert.equal(env.fns.gridItems, 0);
  });

  it("the blocked channel list", () => {
    const env = listening();
    env.change({ [StorageKeys.SEARCH_FIXER_BLOCKED_CHANNELS]: { newValue: [{ key: "@Blocked", name: "b" }] } });
    assert.deepEqual([...env.fns.blockedChannelKeys], ["@blocked"]);
  });

  it("a change in another storage area", () => {
    const env = listening();
    env.change(on, "sync");
    assert.deepEqual([env.fns.active, hidden(env)], [false, false]);
  });

  it("a change to an unrelated key", () => {
    const env = listening();
    env.fns.active = true;
    env.fns.features = { hideSubscriptionsRelevant: true };
    env.change({ somethingElse: { newValue: 1 } });
    assert.equal(hidden(env), false);
  });
});

describe("startSubsSortLabelRepair", () => {
  const LABEL = "新しいアクティビティ";
  /** 観察を始めた Observer のうち、attributeFilter 付き（カード一致待ちの監視）の絞り込み条件。 */
  const watchedFilters = (p) => p.observerList.filter((o) => o.observed[0]?.options?.attributeFilter).map((o) => o.observed[0].options.attributeFilter);
  const channelsPayload = (urls, targetId = "browse-feedFEchannels") => ({
    data: { onResponseReceivedActions: [{ reloadContinuationItemsCommand: { targetId, continuationItems: [{ itemSectionRenderer: { contents: [
      { shelfRenderer: { content: { expandedShelfContentsRenderer: { items: urls.map((url) => ({ channelRenderer: { navigationEndpoint: { commandMetadata: { webCommandMetadata: { url } } } } })) } } } },
    ] } }] } }] },
  });

  /** ネイティブの並べ替え UI（見出しのコンボボックス・メニューの sheet・チャンネル一覧）を載せた /feed/channels。 */
  const page = (options = {}) => {
    const env = setup(options);
    const section = element("ytd-section-list-renderer");
    const container = element("div", "header-container");
    const tablist = element("div");
    tablist.setAttribute("role", "tablist");
    const button = element("button");
    button.setAttribute("role", "combobox");
    const chip = element("span");
    chip.className = "ytChipShapeText";
    const text = { nodeType: 3, data: "名前順", isConnected: true };
    chip.childNodes = [text];
    chip.firstChild = text;
    button.append(chip);
    tablist.append(button);
    container.append(tablist);
    section.append(container);
    const popup = element("yt-sheet-view-model");
    const menu = element("div");
    menu.setAttribute("role", "menu");
    const item = element("div", "", LABEL);
    item.setAttribute("role", "menuitem");
    menu.append(item);
    popup.append(menu);
    const cards = ["/@a", "/@b"].map((href) => {
      const card = element("ytd-channel-renderer");
      const link = element("a", "main-link");
      link.setAttribute("href", href);
      card.append(link);
      section.append(card);
      return card;
    });
    env.document.body.append(section, popup);
    const api = {
      ...env, section, button, chip, text, popup, item, cards,
      press: (overrides = {}) => env.document.dispatch("pointerdown", { target: button, isTrusted: true, ...overrides }),
      open: (overrides = {}) => env.document.dispatch("yt-popup-opened", { target: popup, ...overrides }),
      send: (overrides = {}) => popup.dispatch("yt-service-request-sent", { target: item, ...overrides }),
      complete: (payload = channelsPayload(["/@a", "/@b"]), overrides = {}) => popup.dispatch("yt-service-request-completed", { target: item, detail: payload, ...overrides }),
      finish: (target = section) => env.document.dispatch("yt-reload-continuation-finish", { target }),
      listenersOf: (type) => env.document.listeners.filter((l) => l.type === type).length,
      /** メニューを開いて項目を選ぶところまで進める。 */
      choose() { api.press(); api.open(); api.send(); },
    };
    env.fns.startSubsSortLabelRepair();
    return api;
  };

  it("the listeners are registered once even when started twice", () => {
    const p = page();
    p.fns.startSubsSortLabelRepair();
    assert.deepEqual(["pointerdown", "keydown", "yt-popup-opened", "yt-reload-continuation-finish"].map(p.listenersOf), [1, 1, 1, 1]);
  });

  it("a frozen repair is not started again", () => {
    const env = setup();
    env.fns.subsSortFrozen = true;
    env.fns.startSubsSortLabelRepair();
    assert.deepEqual(env.document.listeners.map((l) => l.type).filter((type) => type === "pointerdown" || type === "keydown"), []);
  });

  it("stopping removes the listeners", () => {
    const p = page();
    p.fns.stopSubsSortLabelRepair();
    assert.deepEqual([["pointerdown", "keydown", "yt-popup-opened", "yt-reload-continuation-finish"].map(p.listenersOf), p.fns.subsSortRepair], [[0, 0, 0, 0], null]);
  });

  it("a press that is not a trusted event", () => {
    const p = page();
    p.press({ isTrusted: false });
    p.open();
    assert.equal(p.popup.listeners.length, 0);
  });

  it("a press while the extension context is lost", () => {
    const p = page();
    p.chrome.runtime.id = undefined;
    p.press();
    assert.equal(p.fns.orphanCleanupRan, true);
  });

  it("a press on something that is not the header combobox", () => {
    const p = page();
    p.press({ target: p.section });
    p.open();
    assert.equal(p.popup.listeners.length, 0);
  });

  it("a press that clears an earlier press", () => {
    const p = page();
    p.press();
    p.document.dispatch("pointerdown", { target: p.section, isTrusted: true });
    p.open();
    assert.equal(p.popup.listeners.length, 0);
  });

  it("the Enter key on the combobox", () => {
    const p = page();
    p.document.dispatch("keydown", { target: p.button, isTrusted: true, key: "Enter" });
    p.open();
    assert.deepEqual(p.popup.listeners.map((l) => l.type), ["yt-service-request-sent", "yt-service-request-completed"]);
  });

  it("another key on the combobox", () => {
    const p = page();
    p.document.dispatch("keydown", { target: p.button, isTrusted: true, key: "a" });
    p.open();
    assert.equal(p.popup.listeners.length, 0);
  });

  it("a popup opened right after the press", () => {
    const p = page();
    p.press();
    p.open();
    assert.deepEqual(p.popup.listeners.map((l) => [l.type]), [["yt-service-request-sent"], ["yt-service-request-completed"]]);
  });

  it("a popup opened more than a second after the press", () => {
    const p = page();
    p.press();
    p.clock.t = 1001;
    p.open();
    assert.equal(p.popup.listeners.length, 0);
  });

  it("a popup opened exactly a second after the press", () => {
    const p = page();
    p.press();
    p.clock.t = 1000;
    p.open();
    assert.equal(p.popup.listeners.length, 2);
  });

  it("a popup without menu items", () => {
    const p = page();
    p.press();
    p.item.remove();
    p.open();
    assert.equal(p.popup.listeners.length, 0);
  });

  it("a popup that is not a sheet", () => {
    const p = page();
    p.popup.tagName = "DIV";
    p.press();
    p.open();
    assert.equal(p.popup.listeners.length, 0);
  });

  it("a popup reused for another menu while a request is unfinished", () => {
    const p = page();
    p.choose();
    p.open();
    assert.deepEqual([p.fns.subsSortFrozen, p.fns.subsSortRepair], [true, null]);
  });

  it("a popup that is not valid and not in use", () => {
    const p = page();
    p.open();
    assert.equal(p.fns.subsSortFrozen, false);
  });

  it("a popup opened with no press before it", () => {
    const p = page();
    p.open();
    assert.equal(p.popup.listeners.length, 0);
  });

  it("a popup opened while the section was removed", () => {
    const p = page();
    p.press();
    p.section.remove();
    p.open();
    assert.equal(p.popup.listeners.length, 0);
  });

  it("a popup opened while the extension context is lost", () => {
    const p = page();
    p.press();
    p.chrome.runtime.id = undefined;
    p.open();
    assert.equal(p.fns.orphanCleanupRan, true);
  });

  it("a request on a target that is not a menu item", () => {
    const p = page();
    p.press();
    p.open();
    p.send({ target: p.chip });
    p.complete(channelsPayload(["/@a", "/@b"]), { target: p.chip });
    assert.equal(p.fns.subsSortFrozen, false);
  });

  it("a menu item without text", () => {
    const p = page();
    p.item.textContent = "  ";
    p.choose();
    assert.equal(p.fns.subsSortFrozen, true);
  });

  it("a second request in the same group", () => {
    const p = page();
    p.choose();
    p.send();
    assert.deepEqual([p.fns.subsSortFrozen, p.fns.subsSortRepair], [true, null]);
  });

  it("a response with two matching commands", () => {
    const p = page();
    p.choose();
    const one = channelsPayload(["/@a"]).data.onResponseReceivedActions[0];
    p.complete({ data: { onResponseReceivedActions: [one, one] } });
    assert.equal(p.fns.subsSortFrozen, true);
  });

  it("a response for another feed", () => {
    const p = page();
    p.choose();
    p.complete(channelsPayload(["/@a"], "browse-feedFEother"));
    assert.equal(p.fns.subsSortFrozen, true);
  });

  it("a response whose detail cannot be read", () => {
    const p = page();
    p.choose();
    p.complete({});
    assert.equal(p.fns.subsSortFrozen, true);
  });

  it("a response with no channels", () => {
    const p = page();
    p.choose();
    p.complete(channelsPayload([]));
    assert.equal(p.fns.subsSortFrozen, true);
  });

  it("a response with a channel url that is not a handle", () => {
    const p = page();
    p.choose();
    p.complete(channelsPayload(["/@a", "/channel/UCx"]));
    assert.equal(p.fns.subsSortFrozen, true);
  });

  it("a response for a request that was never sent", () => {
    const p = page();
    p.press();
    p.open();
    p.complete(channelsPayload(["/@a"]));
    assert.equal(p.fns.subsSortFrozen, false);
  });

  it("a response and the finish event, with the cards in the same order", () => {
    const p = page();
    p.choose();
    p.complete();
    p.finish();
    assert.equal(p.text.data, LABEL);
  });

  it("the finish event before the response", () => {
    const p = page();
    p.choose();
    p.finish();
    p.complete();
    assert.equal(p.text.data, LABEL);
  });

  it("the finish event of another section", () => {
    const p = page();
    p.choose();
    p.complete();
    p.finish(p.popup);
    assert.equal(p.text.data, "名前順");
  });

  it("cards that do not yet match the response", () => {
    const p = page();
    p.choose();
    p.cards[1].querySelector("#main-link").setAttribute("href", "/@old");
    p.complete();
    p.finish();
    assert.deepEqual([p.text.data, watchedFilters(p)], ["名前順", [["href"]]]);
  });

  it("fewer cards than channels in the response", () => {
    const p = page();
    p.choose();
    p.cards[1].remove();
    p.complete();
    p.finish();
    assert.deepEqual([p.text.data, watchedFilters(p)], ["名前順", [["href"]]]);
  });

  it("a header chip with two child nodes", () => {
    const p = page();
    p.chip.childNodes = [p.text, { nodeType: 3, data: "x" }];
    p.choose();
    p.complete();
    p.finish();
    assert.equal(p.text.data, "名前順");
  });

  it("a header chip whose first child is not a text node", () => {
    const p = page();
    p.chip.firstChild = { nodeType: 1, data: "名前順" };
    p.choose();
    p.complete();
    p.finish();
    assert.equal(p.text.data, "名前順");
  });

  it("a response with two shelves", () => {
    const p = page();
    p.choose();
    const shelf = channelsPayload(["/@a", "/@b"]);
    const [action] = shelf.data.onResponseReceivedActions;
    const contents = action.reloadContinuationItemsCommand.continuationItems[0].itemSectionRenderer.contents;
    contents.push(contents[0]);
    p.complete(shelf);
    assert.equal(p.fns.subsSortFrozen, true);
  });

  it("the label written again after the header text changes back", () => {
    const p = page();
    p.choose();
    p.complete();
    p.finish();
    p.text.data = "名前順";
    p.observerList.find((o) => o.observed[0]?.options?.characterData && o.observed[0].options.childList).callback([]);
    assert.equal(p.text.data, LABEL);
  });

  it("stopping restores the original header text", () => {
    const p = page();
    p.choose();
    p.complete();
    p.finish();
    p.fns.stopSubsSortLabelRepair();
    assert.equal(p.text.data, "名前順");
  });

  it("stopping while a request is unfinished freezes the repair", () => {
    const p = page();
    p.choose();
    p.fns.stopSubsSortLabelRepair();
    assert.equal(p.fns.subsSortFrozen, true);
  });

  it("stopping with nothing pending does not freeze the repair", () => {
    const p = page();
    p.fns.stopSubsSortLabelRepair();
    assert.equal(p.fns.subsSortFrozen, false);
  });

  it("ten seconds with the request still unfinished", () => {
    const p = page();
    p.choose();
    p.flushTimers();
    assert.equal(p.fns.subsSortFrozen, true);
  });

  it("ten seconds after the request was fully handled", () => {
    const p = page();
    p.choose();
    p.complete();
    p.finish();
    p.timers.filter((timer) => timer.ms === 10000).forEach((timer) => timer.fn());
    assert.equal(p.fns.subsSortFrozen, false);
  });

  it("ten seconds after the extension context was lost", () => {
    const p = page();
    p.choose();
    p.chrome.runtime.id = undefined;
    p.timers.filter((timer) => timer.ms === 10000).forEach((timer) => timer.fn());
    assert.equal(p.fns.orphanCleanupRan, true);
  });
});
