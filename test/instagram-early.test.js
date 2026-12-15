"use strict";

// instagram-early.js（document_start）: 先制リダイレクトと、コメント欄 wrapper の先制非表示・復元。
// 設定の評価は __cpaEarlyFramework の偽物が受け取る onEvaluate を直接呼び、MutationObserver は callback を直接呼ぶ。
// cccc 基準（max <= 5）の restoreWrapper・forceHideParent・offRevert・onApply などは、observer・onEvaluate の結果として確かめる。
// 押し下げ判定: 対象は IIFE 内のクロージャで、DOM・storage の非同期応答・MutationObserver に依存するため純粋関数へ移せない。
// 全 describe を「残す（src は取り出し不可）」とする。取り出し候補は src/content/instagram-early.js の
// リダイレクト判定の then 内（:94、設定値の検証）と MutationObserver の callback（:161、追加・削除ノードの分岐）。

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadContentScript } = require("./_content-harness.js");
const { createDocument, createObserverClass, tree } = require("./_instagram-dom.js");

const PRE_CLASS = "__cpa-ig-comments-pre";
const FORCE_HIDE_ATTR = "data-cpa-ig-force-hide";
const ENABLED = { instagramCleanerEnabled: true, instagramCleanerFeatures: { comments: true, reels: true, explore: true, storiesAll: true } };

const flush = () => new Promise((resolve) => setImmediate(resolve));

const createEnv = ({ pathname = "/", top = true, guard = false, runtimeId = "extension-id", initialSession = {} } = {}) => {
  const document = createDocument();
  const window = {};
  window.top = top ? window : {};
  if (guard) window.__cpaIgEarlyRunning = true;
  const redirects = [];
  const hrefs = [];
  const location = {
    pathname,
    replace: (value) => redirects.push(value),
    set href(value) { hrefs.push(value); },
  };
  const session = new Map(Object.entries(initialSession));
  const sessionStorage = {
    getItem: (key) => (session.has(key) ? session.get(key) : null),
    setItem: (key, value) => session.set(key, String(value)),
  };
  const changeListeners = [];
  const removedListeners = [];
  let settle = { resolve: () => {}, reject: () => {} };
  const chrome = {
    runtime: { id: runtimeId },
    storage: {
      local: { get: () => new Promise((resolve, reject) => { settle = { resolve, reject }; }) },
      onChanged: {
        addListener: (listener) => changeListeners.push(listener),
        removeListener: (listener) => removedListeners.push(listener),
      },
    },
  };
  const observers = [];
  const setups = [];
  loadContentScript("instagram-early.js", {
    window, document, chrome, location, sessionStorage,
    MutationObserver: createObserverClass(observers),
    __cpaEarlyFramework: { setup: (config) => setups.push(config) },
  });
  return {
    document, window, chrome, redirects, hrefs, setups, observers, location, removedListeners, session,
    root: document.documentElement,
    observer: observers[0],
    evaluate: (stored) => setups[0].onEvaluate(stored),
    mutate: (mutation) => observers[0].callback([{ removedNodes: [], addedNodes: [], ...mutation }]),
    change: (changes, area = "local") => { for (const listener of changeListeners) listener(changes, area); },
    async stored(value) { settle.resolve(value); await flush(); },
    async failStorage() { settle.reject(new Error("storage")); await flush(); },
  };
};

const commentWrapper = (display) => {
  const ul = tree("ul", { class: "_a9ym" });
  const wrapper = tree("div", {}, [ul]);
  if (display) wrapper.style.setProperty("display", display, "");
  return { ul, wrapper };
};
const isForced = (wrapper) => wrapper.style.getPropertyValue("display") === "none"
  && wrapper.style.getPropertyPriority("display") === "important"
  && wrapper.getAttribute(FORCE_HIDE_ATTR) === "1";
const isRestored = (wrapper) => wrapper.style.getPropertyValue("display") === ""
  && wrapper.getAttribute(FORCE_HIDE_ATTR) === null;

describe("startup guards", () => {
  it("an iframe registers nothing", () => {
    assert.deepStrictEqual(createEnv({ top: false }).setups, []);
  });

  it("a second load in the same window registers nothing", () => {
    assert.deepStrictEqual(createEnv({ guard: true }).setups, []);
  });

  it("the top frame registers the settings evaluation once", () => {
    assert.equal(createEnv().setups.length, 1);
  });

  it("the stylesheet hides only the parent of the per-comment list", () => {
    const config = createEnv().setups[0];
    assert.deepStrictEqual([config.cssText, config.preClasses], [`html.${PRE_CLASS} div:has(> ul._a9ym) { display: none !important; }`, [PRE_CLASS]]);
  });
});

describe("redirect at document start", () => {
  const settled = async (pathname, stored, options) => {
    const env = createEnv({ pathname, ...options });
    await env.stored(stored);
    return env;
  };

  it("a page that is not reels, explore or stories reads nothing", async () => {
    const env = createEnv({ pathname: "/p/SC/" });
    assert.deepStrictEqual([env.removedListeners.length, env.redirects], [0, []]);
  });

  it("a path that only starts with reels reads nothing", async () => {
    const env = createEnv({ pathname: "/reelsfoo/" });
    assert.deepStrictEqual([env.removedListeners.length, env.redirects], [0, []]);
  });

  for (const [pathname, key] of [
    ["/reels/", "reels"], ["/reels", "reels"],
    ["/explore/", "explore"], ["/explore", "explore"],
    ["/stories/a/1/", "storiesAll"], ["/stories", "storiesAll"],
  ]) {
    it(`${pathname} with ${key} ON`, async () => {
      const env = await settled(pathname, { instagramCleanerEnabled: true, instagramCleanerFeatures: { [key]: true } });
      assert.deepStrictEqual(env.redirects, ["/"]);
    });
  }

  for (const pathname of ["/reels/SC/", "/reel/SC/", "/explore/tags/cat/", "/explore/locations/1/x/", "/explore/search/"]) {
    it(`${pathname} is not redirected`, async () => {
      const env = createEnv({ pathname });
      assert.deepStrictEqual([env.removedListeners.length, env.redirects], [0, []]);
    });
  }

  it("the redirect saves the feature, the path and the time for the notice", async () => {
    const before = Date.now();
    const env = await settled("/stories/a/1/", ENABLED);
    const flag = JSON.parse(env.session.get("__cpaIgRedirect"));
    assert.deepStrictEqual([flag.feature, flag.path, flag.time >= before], ["storiesAll", "/stories/a/1/", true]);
  });

  it("an allowance that is still valid skips the redirect", async () => {
    const env = createEnv({ pathname: "/reels/", initialSession: { __cpaIgRedirectAllow: JSON.stringify({ reels: Date.now() + 60000 }) } });
    await env.stored(ENABLED);
    assert.deepStrictEqual([env.redirects, env.removedListeners.length], [[], 0]);
  });

  it("an expired allowance redirects again", async () => {
    const env = createEnv({ pathname: "/reels/", initialSession: { __cpaIgRedirectAllow: JSON.stringify({ reels: Date.now() - 1 }) } });
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.redirects, ["/"]);
  });

  it("an allowance for another feature does not skip the redirect", async () => {
    const env = createEnv({ pathname: "/reels/", initialSession: { __cpaIgRedirectAllow: JSON.stringify({ explore: Date.now() + 60000 }) } });
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.redirects, ["/"]);
  });

  it("a broken allowance redirects", async () => {
    const env = createEnv({ pathname: "/reels/", initialSession: { __cpaIgRedirectAllow: "{" } });
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.redirects, ["/"]);
  });

  it("session storage that throws still redirects", async () => {
    const env = createEnv({ pathname: "/reels/" });
    env.session.set = () => { throw new Error("quota"); };
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.redirects, ["/"]);
  });

  it("the master OFF", async () => {
    const env = await settled("/reels/", { instagramCleanerEnabled: false, instagramCleanerFeatures: { reels: true } });
    assert.deepStrictEqual(env.redirects, []);
  });

  it("no stored features", async () => {
    const env = await settled("/reels/", { instagramCleanerEnabled: true });
    assert.deepStrictEqual(env.redirects, []);
  });

  it("stored features that are not an object", async () => {
    const env = await settled("/reels/", { instagramCleanerEnabled: true, instagramCleanerFeatures: "reels" });
    assert.deepStrictEqual(env.redirects, []);
  });

  it("another feature ON on the reels page", async () => {
    const env = await settled("/reels/", { instagramCleanerEnabled: true, instagramCleanerFeatures: { explore: true } });
    assert.deepStrictEqual(env.redirects, []);
  });

  it("a context that became invalid before the answer", async () => {
    const env = createEnv({ pathname: "/reels/" });
    env.chrome.runtime.id = undefined;
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.redirects, []);
  });

  it("a change to OFF that arrives before the answer", async () => {
    const env = createEnv({ pathname: "/reels/" });
    env.change({ instagramCleanerEnabled: { newValue: false } });
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.redirects, []);
  });

  it("a change that removes the feature before the answer", async () => {
    const env = createEnv({ pathname: "/reels/" });
    env.change({ instagramCleanerFeatures: { newValue: { reels: false } } });
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.redirects, []);
  });

  it("a change in another storage area is ignored", async () => {
    const env = createEnv({ pathname: "/reels/" });
    env.change({ instagramCleanerEnabled: { newValue: false } }, "sync");
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.redirects, ["/"]);
  });

  it("a change that is unrelated to Instagram is ignored", async () => {
    const env = createEnv({ pathname: "/reels/" });
    env.change({ somethingElse: { newValue: false } });
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.redirects, ["/"]);
  });

  it("replace that throws falls back to the href", async () => {
    const env = createEnv({ pathname: "/reels/" });
    env.location.replace = () => { throw new Error("blocked"); };
    await env.stored(ENABLED);
    assert.deepStrictEqual(env.hrefs, ["/"]);
  });

  it("a storage read that fails redirects nothing", async () => {
    const env = createEnv({ pathname: "/reels/" });
    await env.failStorage();
    assert.deepStrictEqual(env.redirects, []);
  });

  it("the change listener is removed after the answer", async () => {
    const env = await settled("/reels/", ENABLED);
    assert.equal(env.removedListeners.length, 1);
  });

  it("the change listener is removed after a failed read", async () => {
    const env = createEnv({ pathname: "/reels/" });
    await env.failStorage();
    assert.equal(env.removedListeners.length, 1);
  });
});

describe("onEvaluate", () => {
  it("master ON and comments ON adds the pre class and starts the observer", () => {
    const env = createEnv();
    env.evaluate({ instagramCleanerEnabled: true, instagramCleanerFeatures: { comments: true } });
    assert.deepStrictEqual([env.root.classList.contains(PRE_CLASS), env.observer.connected], [true, true]);
  });

  it("master ON and comments ON hides a wrapper that already exists", () => {
    const env = createEnv();
    const { wrapper } = commentWrapper();
    env.document.body.append(wrapper);
    env.evaluate({ instagramCleanerEnabled: true, instagramCleanerFeatures: { comments: true } });
    assert.equal(isForced(wrapper), true);
  });

  it("master ON with comments OFF restores everything", () => {
    const env = createEnv();
    env.evaluate({ instagramCleanerEnabled: true, instagramCleanerFeatures: { comments: true } });
    env.evaluate({ instagramCleanerEnabled: true, instagramCleanerFeatures: { comments: false } });
    assert.deepStrictEqual([env.root.classList.contains(PRE_CLASS), env.observer.connected], [false, false]);
  });

  it("master OFF with comments ON restores a hidden wrapper", () => {
    const env = createEnv();
    const { wrapper } = commentWrapper();
    env.document.body.append(wrapper);
    env.evaluate({ instagramCleanerEnabled: true, instagramCleanerFeatures: { comments: true } });
    env.evaluate({ instagramCleanerEnabled: false, instagramCleanerFeatures: { comments: true } });
    assert.equal(isRestored(wrapper), true);
  });

  it("no stored features", () => {
    const env = createEnv();
    env.evaluate({ instagramCleanerEnabled: true });
    assert.equal(env.observer.connected, false);
  });

  it("a master value that is not true", () => {
    const env = createEnv();
    env.evaluate({ instagramCleanerEnabled: "true", instagramCleanerFeatures: { comments: true } });
    assert.equal(env.observer.connected, false);
  });

  it("a comments value that is not true", () => {
    const env = createEnv();
    env.evaluate({ instagramCleanerEnabled: true, instagramCleanerFeatures: { comments: 1 } });
    assert.equal(env.observer.connected, false);
  });

  it("turning ON again after OFF hides a wrapper added meanwhile", () => {
    const env = createEnv();
    env.evaluate(ENABLED);
    env.evaluate({ instagramCleanerEnabled: false });
    const { wrapper } = commentWrapper();
    env.document.body.append(wrapper);
    env.evaluate(ENABLED);
    assert.equal(isForced(wrapper), true);
  });

  it("evaluating ON twice observes only once", () => {
    const env = createEnv();
    env.evaluate(ENABLED);
    env.evaluate(ENABLED);
    assert.equal(env.observer.targets.length, 1);
  });
});

describe("mutation observer", () => {
  const started = () => {
    const env = createEnv();
    env.evaluate(ENABLED);
    return env;
  };

  it("an added per-comment list hides its parent wrapper", () => {
    const env = started();
    const { ul, wrapper } = commentWrapper();
    env.document.body.append(wrapper);
    env.mutate({ addedNodes: [ul] });
    assert.equal(isForced(wrapper), true);
  });

  it("an added container hides the wrapper of a list inside it", () => {
    const env = started();
    const { wrapper } = commentWrapper();
    const container = tree("section", {}, [wrapper]);
    env.document.body.append(container);
    env.mutate({ addedNodes: [container] });
    assert.equal(isForced(wrapper), true);
  });

  it("an added list of another class is left alone", () => {
    const env = started();
    const ul = tree("ul", { class: "other" });
    const wrapper = tree("div", {}, [ul]);
    env.document.body.append(wrapper);
    env.mutate({ addedNodes: [ul] });
    assert.equal(isForced(wrapper), false);
  });

  it("an added text node is skipped", () => {
    const env = started();
    assert.doesNotThrow(() => env.mutate({ addedNodes: [{ nodeType: 3 }] }));
  });

  it("an added node that cannot be queried is skipped", () => {
    const env = started();
    assert.doesNotThrow(() => env.mutate({ addedNodes: [{ nodeType: 1, tagName: "DIV" }] }));
  });

  it("an added list without a parent is skipped", () => {
    const env = started();
    assert.doesNotThrow(() => env.mutate({ addedNodes: [tree("ul", { class: "_a9ym" })] }));
  });

  it("a wrapper added twice keeps its first original display", () => {
    const env = started();
    const { ul, wrapper } = commentWrapper("block");
    env.document.body.append(wrapper);
    env.mutate({ addedNodes: [ul] });
    env.mutate({ addedNodes: [ul] });
    ul.remove();
    env.mutate({ removedNodes: [ul] });
    assert.equal(wrapper.style.getPropertyValue("display"), "block");
  });

  it("a removed list restores its wrapper", () => {
    const env = started();
    const { ul, wrapper } = commentWrapper();
    env.document.body.append(wrapper);
    env.mutate({ addedNodes: [ul] });
    ul.remove();
    env.mutate({ removedNodes: [ul] });
    assert.equal(isRestored(wrapper), true);
  });

  it("a removal elsewhere keeps the wrapper hidden", () => {
    const env = started();
    const { ul, wrapper } = commentWrapper();
    env.document.body.append(wrapper);
    env.mutate({ addedNodes: [ul] });
    env.mutate({ removedNodes: [tree("div")] });
    assert.equal(isForced(wrapper), true);
  });

  it("a wrapper that left the document is restored", () => {
    const env = started();
    const { ul, wrapper } = commentWrapper();
    env.document.body.append(wrapper);
    env.mutate({ addedNodes: [ul] });
    wrapper.remove();
    env.mutate({ removedNodes: [wrapper] });
    assert.equal(isRestored(wrapper), true);
  });

  it("a display the site set after hiding is not overwritten on restore", () => {
    const env = started();
    const { ul, wrapper } = commentWrapper("block");
    env.document.body.append(wrapper);
    env.mutate({ addedNodes: [ul] });
    wrapper.style.setProperty("display", "flex", "");
    ul.remove();
    env.mutate({ removedNodes: [ul] });
    assert.deepStrictEqual([wrapper.style.getPropertyValue("display"), wrapper.getAttribute(FORCE_HIDE_ATTR)], ["flex", null]);
  });

  it("an original important display comes back with its priority", () => {
    const env = started();
    const { ul, wrapper } = commentWrapper();
    wrapper.style.setProperty("display", "grid", "important");
    env.document.body.append(wrapper);
    env.mutate({ addedNodes: [ul] });
    ul.remove();
    env.mutate({ removedNodes: [ul] });
    assert.deepStrictEqual([wrapper.style.getPropertyValue("display"), wrapper.style.getPropertyPriority("display")], ["grid", "important"]);
  });

  it("a context that became invalid restores everything and stops the observer", () => {
    const env = started();
    const { ul, wrapper } = commentWrapper();
    env.document.body.append(wrapper);
    env.mutate({ addedNodes: [ul] });
    env.chrome.runtime.id = undefined;
    env.mutate({ addedNodes: [] });
    assert.deepStrictEqual(
      [isRestored(wrapper), env.root.classList.contains(PRE_CLASS), env.observer.connected],
      [true, false, false],
    );
  });
});
