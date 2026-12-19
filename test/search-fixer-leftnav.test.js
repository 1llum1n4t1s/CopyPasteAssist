"use strict";
// search-fixer.js の左ナビ関連のうち cccc の cognitive が 5 を超える関数を、IIFE 内から seam 経由で直接呼ぶ。
// 対象: findSubsSection / isSubsSection / onSubsGuideMessage / withSubsItemsObserverPaused / reconcileSubsEntries /
// ensureLeftnavObservers / attachItemsObserver / detachLeftnavObservers / scheduleLeftnavReinject / paintSubsLeftnav。
// 本番全体を偽 DOM で動かして結果を見る subs-leftnav-render.test.js が既に覆うケース（描画の並び・差分更新・
// 失効・タイムアウトなど）は書かず、ここは直接呼ばないと確かめられない分岐だけを持つ。
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadSearchFixer, trackingObserverClass } = require("./_search-fixer-harness");
const { createDocument, FakeElement } = require("./_fake-dom");

const SEAM = `{
  findSubsSection, isSubsSection, onSubsGuideMessage, withSubsItemsObserverPaused, reconcileSubsEntries,
  ensureLeftnavObservers, attachItemsObserver, detachLeftnavObservers, scheduleLeftnavReinject, paintSubsLeftnav,
  get active() { return active; }, set active(v) { active = v; },
  get features() { return features; }, set features(v) { features = v; },
  get orphanCleanupRan() { return orphanCleanupRan; },
  get leftnavInjectObserver() { return leftnavInjectObserver; }, set leftnavInjectObserver(v) { leftnavInjectObserver = v; },
  get leftnavSectionWatched() { return leftnavSectionWatched; }, set leftnavSectionWatched(v) { leftnavSectionWatched = v; },
  get leftnavBodyObserver() { return leftnavBodyObserver; }, set leftnavBodyObserver(v) { leftnavBodyObserver = v; },
  get leftnavReinjectTimer() { return leftnavReinjectTimer; }, set leftnavReinjectTimer(v) { leftnavReinjectTimer = v; },
  get leftnavBodyScanTimer() { return leftnavBodyScanTimer; }, set leftnavBodyScanTimer(v) { leftnavBodyScanTimer = v; },
  get subsGuideSectionIndex() { return subsGuideSectionIndex; }, set subsGuideSectionIndex(v) { subsGuideSectionIndex = v; },
  get subsGuidePendingId() { return subsGuidePendingId; }, set subsGuidePendingId(v) { subsGuidePendingId = v; },
  get subsGuideContainer() { return subsGuideContainer; }, set subsGuideContainer(v) { subsGuideContainer = v; }
}`;

const ORIGIN = "https://www.youtube.com";
const CHANNEL = "__cpa_youtube_guide_subs_v1";
const MAX_MESSAGE_CHARS = 256 * 1024;
const LIST_CLASS = "__cpa-sfx-subs-list";
const INJECT_MARKER = "__cpa-sfx-subs-injected";
const SHORTCUT_MARKER = "__cpa-sfx-subs-shortcut";
const uc = (n) => "UC" + String(n).padStart(22, "a");
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** FakeElement に無い localName・nextElementSibling・parentNode・appendChild を足した要素（本番コードが使うため）。 */
class Elem extends FakeElement {
  get localName() { return this.tagName.toLowerCase(); }
  get parentNode() { return this.parentElement; }
  get nextElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] ?? null; }
  appendChild(child) { this.append(child); return child; }
}

const make = (tag, attrs = {}, kids = []) => {
  const node = new Elem(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...kids);
  return node;
};
const headerEntry = ({ href, title } = {}) => make("ytd-guide-entry-renderer", { id: "header-entry" }, [
  make("a", { ...(href === undefined ? {} : { href }), ...(title === undefined ? {} : { title }) })]);
/** href が null の項目は href 属性を持たない。 */
const itemsOf = (...hrefs) => make("div", { id: "items" }, hrefs.map((href) => make("a", href === null ? {} : { href })));
const section = (...kids) => make("ytd-guide-section-renderer", {}, kids);
const nativeSubs = () => section(itemsOf("/@native"));
/** 新しい guide の折りたたみ欄。見出しは #header の中、項目は #section-items-wrapper > #section-items の中にある。 */
const collapsibleOf = (header, ...hrefs) => make("ytd-guide-collapsible-section-entry-renderer", {}, [
  make("div", { id: "header" }, header ? [header] : []),
  make("div", { id: "section-items-wrapper" }, [make("div", { id: "section-items" }, hrefs.map((href) => make("a", { href })))]),
]);
/** 新しい guide の全体（1 つの section の #items に、ホームと折りたたみ欄が並ぶ）。 */
const newGuide = (...collapsibles) => section(make("div", { id: "items" }, [make("a", { href: "/" }), ...collapsibles]));

const chromeWith = () => ({
  runtime: { id: "extension", onMessage: { addListener() {} } },
  i18n: { getMessage: (key) => key },
  storage: { local: { get: () => new Promise(() => {}), set: () => Promise.resolve() }, onChanged: { addListener() {} } },
});

/** 起動済みの search-fixer（マスター ON・登録欄の描画 ON）を、偽 DOM で作る。 */
const setup = ({ features = { subsLeftnavInjectAll: true }, chrome = chromeWith() } = {}) => {
  const document = createDocument();
  document.createElement = (tag) => new Elem(tag);
  const observerList = [];
  const env = loadSearchFixer({ seam: SEAM, document, chrome, globals: { MutationObserver: trackingObserverClass(observerList) } });
  env.fns.active = true;
  env.fns.features = features;
  env.posted = [];
  env.window.postMessage = (message) => { env.posted.push(message); };
  return { ...env, document, chrome, observerList, mount: (...nodes) => document.body.append(...nodes),
    timer: (ms) => env.timers.find((t) => t.ms === ms) };
};

/** disconnect / takeRecords / observe の呼び出し順を log に残す MutationObserver の代用。 */
const loggingObserver = (log, { throwOn = [] } = {}) => {
  const step = (name, value) => { log.push(value); if (throwOn.includes(name)) throw new Error("boom"); };
  return {
    disconnect() { step("disconnect", "disconnect"); },
    takeRecords() { step("takeRecords", "takeRecords"); return []; },
    observe(target, options) { step("observe", ["observe", target, options]); },
  };
};

describe("findSubsSection", () => {
  it("添字が登録欄を指すなら、別の欄の見出しが Subscriptions でもその欄を返す", () => {
    const { fns, mount } = setup();
    const decoy = section(headerEntry({ title: "Subscriptions" }), itemsOf("/feed/history"));
    const subs = nativeSubs();
    mount(decoy, subs);
    fns.subsGuideSectionIndex = 1;
    assert.equal(fns.findSubsSection(), subs);
  });

  it("先頭の欄を指す添字 0 でも、見出しに頼らずその欄を返す", () => {
    const { fns, mount } = setup();
    const subs = nativeSubs();
    mount(subs);
    fns.subsGuideSectionIndex = 0;
    assert.equal(fns.findSubsSection(), subs);
  });

  it("添字が未確定（-1）なら見出しの title が「登録チャンネル」の欄を返す", () => {
    const { fns, mount } = setup();
    const subs = section(headerEntry({ title: "登録チャンネル" }), itemsOf("/feed/history"));
    mount(section(itemsOf("/feed/subscriptions")), subs);
    assert.equal(fns.findSubsSection(), subs);
  });

  it("a を持たない見出しは飛ばして、次の見出しで登録欄を見つける", () => {
    const { fns, mount } = setup();
    const subs = section(headerEntry({ title: "Subscriptions" }), itemsOf("/@a"));
    mount(section(make("ytd-guide-entry-renderer", { id: "header-entry" })), subs);
    assert.equal(fns.findSubsSection(), subs);
  });

  it("title が別の語の見出しの後ろにある Subscriptions の欄も見つける", () => {
    const { fns, mount } = setup();
    const subs = section(headerEntry({ title: "Subscriptions" }), itemsOf("/@a"));
    mount(section(headerEntry({ title: "History" }), itemsOf("/feed/history")), subs);
    assert.equal(fns.findSubsSection(), subs);
  });

  it("新しい guide では、見出しが未描画でも、添字を折りたたみ欄の並びで数えて登録欄を返す", () => {
    const { fns, mount } = setup();
    const subs = collapsibleOf(null, "/@a");
    mount(newGuide(collapsibleOf(headerEntry({ title: "マイページ", href: "/feed/you" }), "/feed/history"), subs));
    fns.subsGuideContainer = "collapsible";
    fns.subsGuideSectionIndex = 1;
    assert.equal(fns.findSubsSection(), subs);
  });

  it("新しい guide で添字が未確定なら、見出しが /feed/subscriptions の折りたたみ欄を返す（title が別言語でも）", () => {
    const { fns, mount } = setup();
    const subs = collapsibleOf(headerEntry({ title: "Abonnements", href: "/feed/subscriptions" }), "/@a");
    mount(newGuide(collapsibleOf(headerEntry({ title: "You", href: "/feed/you" }), "/feed/history"), subs));
    assert.equal(fns.findSubsSection(), subs);
  });

  it("新しい guide で添字が古い section の並びを指していても、見出しから折りたたみ欄を返す", () => {
    const { fns, mount } = setup();
    const subs = collapsibleOf(headerEntry({ title: "登録チャンネル", href: "/feed/subscriptions" }), "/@a");
    mount(newGuide(subs));
    fns.subsGuideSectionIndex = 0;
    assert.equal(fns.findSubsSection(), subs);
  });

  it("旧 guide の見出し（/feed/channels へ遷移する折りたたみ要素）は、#section-items を持っていても外側の section を返す", () => {
    const { fns, mount } = setup();
    const oldHeader = collapsibleOf(headerEntry({ title: "Subscriptions", href: "/feed/channels" }));
    const outer = section(make("div", { id: "items" }, [oldHeader, make("a", { href: "/@a" })]));
    mount(outer);
    assert.equal(fns.findSubsSection(), outer);
  });

  it("#section-items がまだ無い折りたたみ欄は、見出しが /feed/subscriptions でも返さない", () => {
    const { fns, mount } = setup();
    const header = headerEntry({ title: "Abonnements", href: "/feed/subscriptions" });
    mount(newGuide(make("ytd-guide-collapsible-section-entry-renderer", {}, [header])));
    assert.equal(fns.findSubsSection(), null);
  });

  it("添字も見出しもなければ null", () => {
    const { fns, mount } = setup();
    mount(nativeSubs());
    assert.equal(fns.findSubsSection(), null);
  });
});

describe("isSubsSection", () => {
  const { fns } = setup();

  it("欄が undefined なら false", () => {
    assert.equal(fns.isSubsSection(undefined), false);
  });

  it("#items を持たない欄は false", () => {
    assert.equal(fns.isSubsSection(section(headerEntry({ href: "/feed/channels" }))), false);
  });

  it("見出しのリンクが /feed/channels なら、項目に印がなくても true", () => {
    assert.equal(fns.isSubsSection(section(headerEntry({ href: "/feed/channels" }), itemsOf("/playlist?list=a"))), true);
  });

  it("見出しのリンクが /feed/channels?sort=... のようにクエリ付きでも true", () => {
    assert.equal(fns.isSubsSection(section(headerEntry({ href: "/feed/channels?sort=1" }), itemsOf())), true);
  });

  it("見出しのリンクが別の feed で項目に印もなければ false", () => {
    assert.equal(fns.isSubsSection(section(headerEntry({ href: "/feed/history" }), itemsOf("/playlist?list=a"))), false);
  });

  it("見出しのリンクに href がなく項目に印もなければ false", () => {
    assert.equal(fns.isSubsSection(section(headerEntry({ title: "x" }), itemsOf(null))), false);
  });

  it("項目のリンクが /channel/ で UC 始まりでなければ false", () => {
    assert.equal(fns.isSubsSection(section(itemsOf("/channel/abc"))), false);
  });

  it("自前の注入要素だけが並ぶ欄は false", () => {
    const items = itemsOf();
    items.append(make("a", { class: INJECT_MARKER, href: "/@mine" }));
    assert.equal(fns.isSubsSection(section(items)), false);
  });

  it("自前のショートカットだけが並ぶ欄は false", () => {
    const items = itemsOf();
    items.append(make("a", { class: SHORTCUT_MARKER, href: "/@mine" }));
    assert.equal(fns.isSubsSection(section(items)), false);
  });

  it("新しい guide の全体を包む section は、中の登録欄のリンクがあっても false", () => {
    assert.equal(fns.isSubsSection(newGuide(collapsibleOf(headerEntry({ href: "/feed/subscriptions" }), "/@a"))), false);
  });

  it("折りたたみ欄のリンクの後ろに、section 直下の /@ リンクがあれば true", () => {
    const items = make("div", { id: "items" }, [collapsibleOf(null, "/@a"), make("a", { href: "/@native" })]);
    assert.equal(fns.isSubsSection(section(items)), true);
  });

  it("新しい guide の折りたたみ欄は #section-items の /@ リンクで true", () => {
    assert.equal(fns.isSubsSection(collapsibleOf(headerEntry({ href: "/feed/subscriptions" }), "/@a")), true);
  });

  it("新しい guide の折りたたみ欄でも、#section-items の項目に印がなければ false", () => {
    assert.equal(fns.isSubsSection(collapsibleOf(headerEntry({ href: "/feed/you" }), "/feed/history")), false);
  });

  it("自前の要素の後ろにネイティブの /@ リンクがあれば true", () => {
    const items = itemsOf();
    items.append(make("a", { class: INJECT_MARKER, href: "/@mine" }), make("a", { href: "/@native" }));
    assert.equal(fns.isSubsSection(section(items)), true);
  });
});

describe("onSubsGuideMessage", () => {
  const good = { channel: CHANNEL, type: "guide-subs", id: "req-1", sectionIndex: 2, sort: "CHANNEL_ACTIVITY", entries: [] };
  /** 要求 req-1 を待っている状態で、添字 7 を覚えている環境。 */
  const waiting = (options) => {
    const env = setup(options);
    env.fns.subsGuidePendingId = "req-1";
    env.fns.subsGuideSectionIndex = 7;
    return env;
  };
  const deliver = (env, data, extra = {}) => env.fns.onSubsGuideMessage({ source: env.window, origin: ORIGIN, data, ...extra });
  const withEntries = { ...good, entries: [{ id: uc(1), url: `/channel/${uc(1)}`, name: "ch1", avatar: "", live: false, fresh: false }] };
  const padded = (length) => {
    const base = JSON.stringify({ ...withEntries, pad: "" });
    return JSON.stringify({ ...withEntries, pad: "x".repeat(length - base.length) });
  };

  it("文字列でなく toString が正しい JSON を返すだけの本文は受理しない", () => {
    const env = waiting();
    deliver(env, { toString: () => JSON.stringify(withEntries) });
    assert.equal(env.fns.subsGuidePendingId, "req-1");
  });

  it("上限ちょうどの長さの本文は受理する", async () => {
    const env = waiting();
    deliver(env, padded(MAX_MESSAGE_CHARS));
    await settle();
    assert.equal(env.fns.subsGuidePendingId, null);
  });

  it("上限を 1 文字超える本文は受理しない", () => {
    const env = waiting();
    deliver(env, padded(MAX_MESSAGE_CHARS + 1));
    assert.equal(env.fns.subsGuidePendingId, "req-1");
  });

  it("本文が null の JSON でも例外にせず無視する", () => {
    const env = waiting();
    deliver(env, "null");
    assert.equal(env.fns.subsGuidePendingId, "req-1");
  });

  it("本文がオブジェクトでない JSON（数値）は無視する", () => {
    const env = waiting();
    deliver(env, "123");
    assert.equal(env.fns.subsGuidePendingId, "req-1");
  });

  it("未知の type は要求も応答も起こさない", () => {
    const env = waiting();
    deliver(env, JSON.stringify({ ...good, type: "request" }));
    assert.deepEqual([env.fns.subsGuidePendingId, env.posted.length], ["req-1", 0]);
  });

  it("個別 OFF のときは id が合う応答でも受理しない", () => {
    const env = waiting({ features: { subsLeftnavInjectAll: false } });
    deliver(env, JSON.stringify(withEntries));
    assert.deepEqual([env.fns.subsGuidePendingId, env.fns.subsGuideSectionIndex], ["req-1", 7]);
  });

  it("受理した応答は待機中の要求を消し、応答が示す添字を覚える", async () => {
    const env = waiting();
    deliver(env, JSON.stringify(withEntries));
    await settle();
    assert.deepEqual([env.fns.subsGuidePendingId, env.fns.subsGuideSectionIndex], [null, 2]);
  });

  it("新しい guide の応答を受理すると、添字が折りたたみ欄を指すことを覚える", async () => {
    const env = waiting();
    deliver(env, JSON.stringify({ ...withEntries, container: "collapsible", sort: "GUIDE_SORT_UNKNOWN" }));
    await settle();
    assert.equal(env.fns.subsGuideContainer, "collapsible");
  });

  it("折りたたみ欄を覚えた後に旧 guide の応答を受理すると、section に戻す", async () => {
    const env = waiting();
    env.fns.subsGuideContainer = "collapsible";
    deliver(env, JSON.stringify(withEntries));
    await settle();
    assert.equal(env.fns.subsGuideContainer, "section");
  });

  it("entries が空の応答では、覚えていた添字を -1 に戻す", () => {
    const env = waiting();
    deliver(env, JSON.stringify(good));
    assert.equal(env.fns.subsGuideSectionIndex, -1);
  });

  it("形が不正な応答（未知の sort）でも、覚えていた添字を -1 に戻す", () => {
    const env = waiting();
    deliver(env, JSON.stringify({ ...withEntries, sort: "UNKNOWN" }));
    assert.equal(env.fns.subsGuideSectionIndex, -1);
  });
});

describe("withSubsItemsObserverPaused", () => {
  const watching = (observer) => {
    const env = setup();
    const items = itemsOf();
    const watched = section(items);
    env.fns.leftnavInjectObserver = observer;
    env.fns.leftnavSectionWatched = watched;
    return { ...env, items, watched };
  };

  it("observer が無ければ、書き込みだけを行う", () => {
    const { fns } = setup();
    const ran = [];
    fns.withSubsItemsObserverPaused(() => { ran.push("write"); });
    assert.deepEqual(ran, ["write"]);
  });

  it("observer を切断して書き込み、蓄積分を捨ててから #items を観察し直す", () => {
    const log = [];
    const { fns, items } = watching(loggingObserver(log));
    fns.withSubsItemsObserverPaused(() => { log.push("write"); });
    assert.deepEqual(log, ["disconnect", "write", "takeRecords", ["observe", items, { childList: true }]]);
  });

  it("新しい guide の折りたたみ欄では #section-items を観察し直す", () => {
    const log = [];
    const { fns } = setup();
    const subs = collapsibleOf(null, "/@a");
    fns.leftnavInjectObserver = loggingObserver(log);
    fns.leftnavSectionWatched = subs;
    fns.withSubsItemsObserverPaused(() => {});
    assert.deepEqual(log, ["disconnect", "takeRecords", ["observe", subs.querySelector("#section-items"), { childList: true }]]);
  });

  it("書き込みが例外でも observer を観察し直し、例外はそのまま投げる", () => {
    const log = [];
    const { fns, items } = watching(loggingObserver(log));
    assert.throws(() => fns.withSubsItemsObserverPaused(() => { throw new Error("write failed"); }), /write failed/);
    assert.deepEqual(log.at(-1), ["observe", items, { childList: true }]);
  });

  it("書き込み中に observer が差し替わったら、古い observer は観察し直さない", () => {
    const oldLog = [];
    const env = watching(loggingObserver(oldLog));
    env.fns.withSubsItemsObserverPaused(() => { env.fns.leftnavInjectObserver = loggingObserver([]); });
    assert.deepEqual(oldLog, ["disconnect"]);
  });

  it("観察中の欄に #items が無ければ観察し直さない", () => {
    const log = [];
    const env = watching(loggingObserver(log));
    env.fns.leftnavSectionWatched = section();
    env.fns.withSubsItemsObserverPaused(() => {});
    assert.deepEqual(log, ["disconnect", "takeRecords"]);
  });

  it("観察中の欄が無ければ観察し直さない", () => {
    const log = [];
    const env = watching(loggingObserver(log));
    env.fns.leftnavSectionWatched = null;
    env.fns.withSubsItemsObserverPaused(() => {});
    assert.deepEqual(log, ["disconnect", "takeRecords"]);
  });

  it("disconnect が例外でも書き込みは行う", () => {
    const ran = [];
    const { fns } = watching(loggingObserver([], { throwOn: ["disconnect"] }));
    fns.withSubsItemsObserverPaused(() => { ran.push("write"); });
    assert.deepEqual(ran, ["write"]);
  });

  it("takeRecords が例外でも observe は行う", () => {
    const log = [];
    const { fns, items } = watching(loggingObserver(log, { throwOn: ["takeRecords"] }));
    fns.withSubsItemsObserverPaused(() => {});
    assert.deepEqual(log, ["disconnect", "takeRecords", ["observe", items, { childList: true }]]);
  });

  it("observe が例外でも呼び出し元へ投げない", () => {
    const log = [];
    const { fns, items } = watching(loggingObserver(log, { throwOn: ["observe"] }));
    const result = fns.withSubsItemsObserverPaused(() => {});
    assert.deepEqual([result, log], [undefined, ["disconnect", "takeRecords", ["observe", items, { childList: true }]]]);
  });
});

describe("reconcileSubsEntries", () => {
  const plan = (key, extra = {}) => ({ key, handle: `@${key}`, name: key, href: `/@${key}`, avatarUrl: "https://yt3.example/a.jpg", live: false, fresh: false, ...extra });
  const keysOf = (box) => box.children.map((child) => child.getAttribute("data-cpa-key"));
  const create = () => {
    const env = setup();
    return { ...env, box: make("div") };
  };

  it("既存の 2 項目の間に新しい項目を差し込み、既存の要素は再利用する", () => {
    const { fns, box } = create();
    fns.reconcileSubsEntries(box, [plan("a"), plan("c")]);
    const [first, last] = box.children;
    fns.reconcileSubsEntries(box, [plan("a"), plan("b"), plan("c")]);
    assert.deepEqual([keysOf(box), box.children[0] === first, box.children[2] === last], [["a", "b", "c"], true, true]);
  });

  it("同じ key の要素が重複していたら 1 つだけ残す", () => {
    const { fns, box } = create();
    fns.reconcileSubsEntries(box, [plan("a")]);
    const original = box.children[0];
    const twin = make("a", { "data-cpa-key": "a", "data-cpa-sig": original.getAttribute("data-cpa-sig") });
    box.append(twin);
    fns.reconcileSubsEntries(box, [plan("a")]);
    assert.equal(box.children.length, 1);
  });

  it("key 属性を持たない子は撤去する", () => {
    const { fns, box } = create();
    box.append(make("a"));
    fns.reconcileSubsEntries(box, [plan("a")]);
    assert.deepEqual(keysOf(box), ["a"]);
  });

  it("plan が空なら箱の中身をすべて撤去する", () => {
    const { fns, box } = create();
    fns.reconcileSubsEntries(box, [plan("a"), plan("b")]);
    fns.reconcileSubsEntries(box, []);
    assert.equal(box.children.length, 0);
  });

  it("avatarUrl が undefined の項目は、空文字へ変わっても同じ要素を再利用する", () => {
    const { fns, box } = create();
    fns.reconcileSubsEntries(box, [plan("a", { avatarUrl: undefined })]);
    const original = box.children[0];
    fns.reconcileSubsEntries(box, [plan("a", { avatarUrl: "" })]);
    assert.equal(box.children[0], original);
  });
});

describe("ensureLeftnavObservers", () => {
  const BOTH_OFF = { subsLeftnavInjectAll: false, subsAllShortcut: false };

  it("両機能が OFF なら body 監視を外す", () => {
    const log = [];
    const { fns } = setup({ features: BOTH_OFF });
    fns.leftnavBodyObserver = loggingObserver(log);
    fns.ensureLeftnavObservers();
    assert.deepEqual([log, fns.leftnavBodyObserver], [["disconnect"], null]);
  });

  it("登録欄の描画が OFF でもショートカットが ON なら、登録欄の出現を待つ", () => {
    const { fns, observerList } = setup({ features: { subsLeftnavInjectAll: false, subsAllShortcut: true } });
    fns.ensureLeftnavObservers();
    assert.equal(observerList.length, 1);
  });

  it("登録欄が未出現なら、body 全体の childList を subtree で監視する", () => {
    const { fns, observerList, document } = setup();
    fns.ensureLeftnavObservers();
    assert.deepEqual(observerList[0].observed, [{ target: document.body, options: { subtree: true, childList: true } }]);
  });

  it("document.body が無ければ documentElement を監視する", () => {
    const { fns, observerList, document } = setup();
    document.body = null;
    fns.ensureLeftnavObservers();
    assert.equal(observerList[0].observed[0].target, document.documentElement);
  });

  it("body 監視が既にあれば作り直さない", () => {
    const { fns, observerList } = setup();
    fns.ensureLeftnavObservers();
    fns.ensureLeftnavObservers();
    assert.equal(observerList.length, 1);
  });

  it("登録欄が既にあれば body 監視は作らず、その欄の #items を観察する", () => {
    const { fns, observerList, mount } = setup();
    const subs = nativeSubs();
    mount(subs);
    fns.subsGuideSectionIndex = 0;
    fns.ensureLeftnavObservers();
    assert.deepEqual([fns.leftnavBodyObserver, observerList.length, fns.leftnavSectionWatched === subs],
      [null, 1, true]);
  });

  describe("body 監視の通知", () => {
    it("拡張 context が失効していれば全監視を止めて、待機タイマーは張らない", () => {
      const { fns, observerList, chrome, timer } = setup();
      fns.ensureLeftnavObservers();
      chrome.runtime.id = undefined;
      observerList[0].callback();
      assert.deepEqual([fns.orphanCleanupRan, timer(100)], [true, undefined]);
    });

    it("100ms の待機タイマーを 1 つだけ張る", () => {
      const { fns, observerList, timers } = setup();
      fns.ensureLeftnavObservers();
      observerList[0].callback();
      observerList[0].callback();
      assert.equal(timers.filter((t) => t.ms === 100).length, 1);
    });

    it("待機後に登録欄が見つかれば、body 監視を外して破棄する", () => {
      const { fns, observerList, mount, timer } = setup();
      fns.subsGuideSectionIndex = 0;
      fns.ensureLeftnavObservers();
      observerList[0].callback();
      mount(nativeSubs());
      timer(100).fn();
      assert.deepEqual([fns.leftnavBodyObserver, observerList[0].disconnects], [null, 1]);
    });

    it("待機後に登録欄が見つかれば、その欄の #items の観察と再注入の予約を始める", () => {
      const { fns, observerList, mount, timer } = setup();
      const subs = nativeSubs();
      fns.subsGuideSectionIndex = 0;
      fns.ensureLeftnavObservers();
      observerList[0].callback();
      mount(subs);
      timer(100).fn();
      assert.deepEqual([fns.leftnavSectionWatched === subs, timer(80) !== undefined], [true, true]);
    });

    it("待機後も登録欄が無ければ body 監視を続け、次の通知で待機できるよう印を戻す", () => {
      const { fns, observerList, timer } = setup();
      fns.ensureLeftnavObservers();
      const body = fns.leftnavBodyObserver;
      observerList[0].callback();
      timer(100).fn();
      assert.deepEqual([fns.leftnavBodyObserver === body, fns.leftnavBodyScanTimer], [true, 0]);
    });
  });
});

describe("attachItemsObserver", () => {
  it("同じ欄を観察中なら何もしない", () => {
    const { fns, observerList } = setup();
    const subs = nativeSubs();
    fns.attachItemsObserver(subs);
    fns.attachItemsObserver(subs);
    assert.deepEqual([observerList.length, observerList[0].disconnects], [1, 0]);
  });

  it("別の欄へ切り替えると前の observer を外し、新しい欄の #items を観察する", () => {
    const { fns, observerList } = setup();
    const next = nativeSubs();
    fns.attachItemsObserver(nativeSubs());
    fns.attachItemsObserver(next);
    assert.deepEqual([observerList[0].disconnects, observerList[1].observed],
      [1, [{ target: next.querySelector("#items"), options: { childList: true } }]]);
  });

  it("新しい guide の折りたたみ欄では #section-items を観察する", () => {
    const { fns, observerList } = setup();
    const subs = collapsibleOf(null, "/@a");
    fns.attachItemsObserver(subs);
    assert.deepEqual(observerList[0].observed, [{ target: subs.querySelector("#section-items"), options: { childList: true } }]);
  });

  it("#items が無い欄では、観察対象の欄だけ更新して observer は作らない", () => {
    const { fns, observerList } = setup();
    const bare = section();
    fns.attachItemsObserver(bare);
    assert.deepEqual([observerList.length, fns.leftnavSectionWatched === bare], [0, true]);
  });

  it("前の observer の disconnect が例外でも、新しい欄の観察は始める", () => {
    const { fns, observerList } = setup();
    fns.leftnavInjectObserver = loggingObserver([], { throwOn: ["disconnect"] });
    fns.attachItemsObserver(nativeSubs());
    assert.equal(observerList.length, 1);
  });

  describe("#items の通知", () => {
    const attached = (options) => {
      const env = setup(options);
      env.fns.attachItemsObserver(nativeSubs());
      return env;
    };

    it("拡張 context が失効していれば全監視を止め、再注入は予約しない", () => {
      const env = attached();
      env.chrome.runtime.id = undefined;
      env.observerList[0].callback();
      assert.deepEqual([env.fns.orphanCleanupRan, env.timer(80)], [true, undefined]);
    });

    it("両機能が OFF なら再注入を予約しない", () => {
      const env = attached({ features: { subsLeftnavInjectAll: false, subsAllShortcut: false } });
      env.observerList[0].callback();
      assert.equal(env.timer(80), undefined);
    });

    it("どちらかの機能が ON なら 80ms の再注入を予約する", () => {
      const env = attached({ features: { subsLeftnavInjectAll: false, subsAllShortcut: true } });
      env.observerList[0].callback();
      assert.notEqual(env.timer(80), undefined);
    });
  });
});

describe("detachLeftnavObservers", () => {
  it("body 監視を外して null に戻す", () => {
    const log = [];
    const { fns } = setup();
    fns.leftnavBodyObserver = loggingObserver(log);
    fns.detachLeftnavObservers();
    assert.deepEqual([log, fns.leftnavBodyObserver], [["disconnect"], null]);
  });

  it("#items 監視を外して null に戻す", () => {
    const log = [];
    const { fns } = setup();
    fns.leftnavInjectObserver = loggingObserver(log);
    fns.detachLeftnavObservers();
    assert.deepEqual([log, fns.leftnavInjectObserver], [["disconnect"], null]);
  });

  it("観察中の欄の記憶を消す", () => {
    const { fns } = setup();
    fns.leftnavSectionWatched = nativeSubs();
    fns.detachLeftnavObservers();
    assert.equal(fns.leftnavSectionWatched, null);
  });

  it("再注入の待機タイマーを取り消して 0 に戻す", () => {
    const { fns, timers } = setup();
    fns.leftnavReinjectTimer = 1;
    timers.push({ fn() {}, ms: 80, kind: "timeout" });
    fns.detachLeftnavObservers();
    assert.deepEqual([timers[0].cancelled, fns.leftnavReinjectTimer], [true, 0]);
  });

  it("body 走査の待機タイマーを取り消して 0 に戻す", () => {
    const { fns, timers } = setup();
    fns.leftnavBodyScanTimer = 1;
    timers.push({ fn() {}, ms: 100, kind: "timeout" });
    fns.detachLeftnavObservers();
    assert.deepEqual([timers[0].cancelled, fns.leftnavBodyScanTimer], [true, 0]);
  });

  it("body 監視の disconnect が例外でも、残りの監視と記憶を片付ける", () => {
    const log = [];
    const { fns } = setup();
    fns.leftnavBodyObserver = loggingObserver([], { throwOn: ["disconnect"] });
    fns.leftnavInjectObserver = loggingObserver(log);
    fns.detachLeftnavObservers();
    assert.deepEqual([log, fns.leftnavBodyObserver, fns.leftnavInjectObserver], [["disconnect"], null, null]);
  });

  it("#items 監視の disconnect が例外でも、記憶とタイマーは片付ける", () => {
    const { fns } = setup();
    fns.leftnavInjectObserver = loggingObserver([], { throwOn: ["disconnect"] });
    fns.leftnavSectionWatched = nativeSubs();
    fns.detachLeftnavObservers();
    assert.deepEqual([fns.leftnavInjectObserver, fns.leftnavSectionWatched], [null, null]);
  });

  it("何も設定されていなくても例外にしない", () => {
    const { fns } = setup();
    fns.detachLeftnavObservers();
    assert.deepEqual(
      [fns.leftnavBodyObserver, fns.leftnavInjectObserver, fns.leftnavSectionWatched, fns.leftnavReinjectTimer, fns.leftnavBodyScanTimer],
      [null, null, null, 0, 0],
    );
  });
});

describe("scheduleLeftnavReinject", () => {
  it("80ms のタイマーを予約する", () => {
    const { fns, timer } = setup();
    fns.scheduleLeftnavReinject();
    assert.equal(timer(80).kind, "timeout");
  });

  it("予約済みなら重ねて予約しない", () => {
    const { fns, timers } = setup();
    fns.scheduleLeftnavReinject();
    fns.scheduleLeftnavReinject();
    assert.equal(timers.filter((t) => t.ms === 80).length, 1);
  });

  describe("タイマーの発火", () => {
    const fire = (env) => env.timer(80).fn();

    it("予約の印を 0 に戻し、次の通知で再び予約できるようにする", () => {
      const env = setup();
      env.fns.scheduleLeftnavReinject();
      fire(env);
      assert.equal(env.fns.leftnavReinjectTimer, 0);
    });

    it("observer を切断して再注入し、蓄積分を捨ててから新しい #items を観察し直す", () => {
      const log = [];
      const env = setup();
      const items = itemsOf();
      env.fns.leftnavInjectObserver = loggingObserver(log);
      env.fns.leftnavSectionWatched = section(items);
      env.window.postMessage = () => { log.push("inject"); };
      env.fns.scheduleLeftnavReinject();
      fire(env);
      assert.deepEqual(log, ["disconnect", "inject", "takeRecords", ["observe", items, { childList: true }]]);
    });

    it("新しい guide の折りたたみ欄では #section-items を観察し直す", () => {
      const log = [];
      const env = setup();
      const subs = collapsibleOf(null, "/@a");
      env.fns.leftnavInjectObserver = loggingObserver(log);
      env.fns.leftnavSectionWatched = subs;
      env.fns.scheduleLeftnavReinject();
      fire(env);
      assert.deepEqual(log, ["disconnect", "takeRecords", ["observe", subs.querySelector("#section-items"), { childList: true }]]);
    });

    it("observer が無くても再注入だけは行う", () => {
      const env = setup();
      env.fns.scheduleLeftnavReinject();
      fire(env);
      assert.equal(env.posted.length, 1);
    });

    it("再注入が例外でも observer を観察し直し、例外は投げる", () => {
      const log = [];
      const env = setup();
      const items = itemsOf();
      env.fns.leftnavInjectObserver = loggingObserver(log);
      env.fns.leftnavSectionWatched = section(items);
      env.window.addEventListener = () => { throw new Error("inject failed"); };
      env.fns.scheduleLeftnavReinject();
      assert.throws(() => fire(env), /inject failed/);
      assert.deepEqual(log.at(-1), ["observe", items, { childList: true }]);
    });

    it("再注入の途中で observer と欄が差し替わったら、差し替え後の組へ観察し直す", () => {
      const oldLog = [];
      const newLog = [];
      const env = setup();
      const newItems = itemsOf();
      env.fns.leftnavInjectObserver = loggingObserver(oldLog);
      env.fns.leftnavSectionWatched = section(itemsOf());
      env.window.postMessage = () => {
        env.fns.leftnavInjectObserver = loggingObserver(newLog);
        env.fns.leftnavSectionWatched = section(newItems);
      };
      env.fns.scheduleLeftnavReinject();
      fire(env);
      assert.deepEqual([oldLog, newLog], [["disconnect"], ["takeRecords", ["observe", newItems, { childList: true }]]]);
    });

    it("観察中の欄に #items が無ければ観察し直さない", () => {
      const log = [];
      const env = setup();
      env.fns.leftnavInjectObserver = loggingObserver(log);
      env.fns.leftnavSectionWatched = section();
      env.fns.scheduleLeftnavReinject();
      fire(env);
      assert.deepEqual(log, ["disconnect"]);
    });

    it("observer の disconnect が例外でも再注入は行う", () => {
      const env = setup();
      env.fns.leftnavInjectObserver = loggingObserver([], { throwOn: ["disconnect"] });
      env.fns.scheduleLeftnavReinject();
      fire(env);
      assert.equal(env.posted.length, 1);
    });

    it("takeRecords が例外でも observe は行う", () => {
      const log = [];
      const env = setup();
      const items = itemsOf();
      env.fns.leftnavInjectObserver = loggingObserver(log, { throwOn: ["takeRecords"] });
      env.fns.leftnavSectionWatched = section(items);
      env.fns.scheduleLeftnavReinject();
      fire(env);
      assert.deepEqual(log, ["disconnect", "takeRecords", ["observe", items, { childList: true }]]);
    });

    it("observe が例外でも投げない", () => {
      const log = [];
      const env = setup();
      const items = itemsOf();
      env.fns.leftnavInjectObserver = loggingObserver(log, { throwOn: ["observe"] });
      env.fns.leftnavSectionWatched = section(items);
      env.fns.scheduleLeftnavReinject();
      const result = fire(env);
      assert.deepEqual([result, log], [undefined, ["disconnect", "takeRecords", ["observe", items, { childList: true }]]]);
    });
  });
});

describe("paintSubsLeftnav", () => {
  const guide = (n, extra = {}) => ({ id: uc(n), url: `/channel/${uc(n)}`, name: `ch${n}`, avatar: "", live: false, fresh: false, ...extra });
  const mountSubs = ({ withExpander = true } = {}) => {
    const env = setup();
    const items = itemsOf("/@native");
    const expander = make("ytd-guide-collapsible-entry-renderer");
    if (withExpander) items.append(expander);
    env.mount(section(itemsOf("/feed/subscriptions")), section(items));
    env.fns.subsGuideSectionIndex = 1;
    return { ...env, items, expander, boxes: () => env.document.querySelectorAll(`.${LIST_CLASS}`) };
  };

  it("描画できる項目が 1 つも無ければ、描画済みのコンテナを撤去する", () => {
    const env = mountSubs();
    env.fns.paintSubsLeftnav([guide(1)], []);
    env.fns.paintSubsLeftnav([guide(1, { url: "https://evil.example/x" })], []);
    assert.equal(env.boxes().length, 0);
  });

  it("名前が空の項目は描画しない", () => {
    const env = mountSubs();
    env.fns.paintSubsLeftnav([guide(1, { name: "" })], []);
    assert.equal(env.boxes().length, 0);
  });

  it("もっと見るが無い欄では、コンテナを #items の末尾に置く", () => {
    const env = mountSubs({ withExpander: false });
    env.fns.paintSubsLeftnav([guide(1)], []);
    assert.equal(env.items.children.at(-1), env.boxes()[0]);
  });

  it("もっと見るがある欄では、コンテナをその直前に置く", () => {
    const env = mountSubs();
    env.fns.paintSubsLeftnav([guide(1)], []);
    assert.deepEqual(env.items.children, [env.items.children[0], env.boxes()[0], env.expander]);
  });

  it("2 回目の描画では、同じコンテナを使い回す", () => {
    const env = mountSubs();
    env.fns.paintSubsLeftnav([guide(1)], []);
    const box = env.boxes()[0];
    env.fns.paintSubsLeftnav([guide(1), guide(2)], []);
    assert.deepEqual([env.boxes(), box.children.length], [[box], 2]);
  });

  it("旧形式の印を持つ項目は #items から外す", () => {
    const env = mountSubs();
    const old = make("a", { href: "/@old" });
    old.classList.add(INJECT_MARKER);
    env.items.append(old);
    env.fns.paintSubsLeftnav([guide(1)], []);
    assert.equal(env.items.children.includes(old), false);
  });

  it("#items の外に残った自前コンテナは撤去する", () => {
    const env = mountSubs();
    const stray = make("div");
    stray.classList.add(LIST_CLASS);
    env.document.body.append(stray);
    env.fns.paintSubsLeftnav([guide(1)], []);
    assert.deepEqual(env.boxes(), [env.items.children.find((c) => c.classList.contains(LIST_CLASS))]);
  });

  it("登録欄が無ければ何も描かない", () => {
    const env = setup();
    env.fns.paintSubsLeftnav([guide(1)], []);
    assert.deepEqual(env.document.querySelectorAll(`.${LIST_CLASS}`), []);
  });
});
