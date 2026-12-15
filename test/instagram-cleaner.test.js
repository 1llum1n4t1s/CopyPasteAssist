"use strict";

// instagram-cleaner.js: IIFE 内の関数を seam 経由で直接呼び、設定の購読（CleanerCore）は偽物で捕まえて駆動する。
// DOM は _instagram-dom.js の最小実装（本番のセレクターだけを解釈する）。
// cccc 基準（max <= 5・正規表現なし）の関数（applyBodyClasses・syncBlockVideoPlaybackGuard など）は直接テストせず、
// 呼び出し元の onSettingsChanged / sweepOnce の結果として確かめる。
// 押し下げ判定: 対象は IIFE 内のクロージャで、DOM の走査・タイマー・購読状態に依存するため純粋関数へ移せない。
// 全 describe を「残す（src は取り出し不可）」とする。取り出し候補は src/content/instagram-cleaner.js の
// markCommentElements の判定部（コンテナ条件 :436 付近）・isCounterText（:567）で、取り出せれば純粋関数テストへ移せる。

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const G = require("./_load-actions.js");
const { loadContentScript } = require("./_content-harness.js");
const { createDocument, createObserverClass, tree } = require("./_instagram-dom.js");

const C = G.InstagramCleaner;
const SEAM = `{ checkI18nWatchdog, sweepOnce, getPublicCommentId, isConfirmedCommentItem, isEmptyCommentLoader,
  markCommentElements, markCounterButtons, checkUrlRedirect }`;

const createEnv = ({ pathname = "/", runtimeId = "extension-id", initialSession = {}, messages = {} } = {}) => {
  const document = createDocument();
  const window = {};
  window.top = window;
  const session = new Map(Object.entries(initialSession));
  window.sessionStorage = {
    getItem: (key) => (session.has(key) ? session.get(key) : null),
    setItem: (key, value) => session.set(key, String(value)),
    removeItem: (key) => session.delete(key),
  };
  const windowListeners = [];
  window.addEventListener = (type, listener) => windowListeners.push({ type, listener });
  const chrome = {
    runtime: { id: runtimeId },
    i18n: { getMessage: (key, substitution) => (messages[key] ? messages[key].replace("$1", substitution ?? "") : "") },
  };
  const redirects = [];
  const hrefs = [];
  const assigns = [];
  const location = {
    pathname,
    replace: (value) => redirects.push(value),
    assign: (value) => assigns.push(value),
    set href(value) { hrefs.push(value); },
  };
  window.location = location;
  const warnings = [];
  const observers = [];
  const timeouts = new Map();
  const intervals = new Map();
  let nextId = 1;
  let subscription = null;
  const seam = loadContentScript("instagram-cleaner.js", {
    window, document, chrome, location,
    console: { warn: (message) => warnings.push(message) },
    InstagramCleaner: C,
    StorageKeys: G.StorageKeys,
    Actions: G.Actions,
    CleanerCore: { subscribe: (config) => { subscription = config; } },
    MutationObserver: createObserverClass(observers),
    setTimeout: (callback, delay) => { const id = nextId++; timeouts.set(id, { callback, delay }); return id; },
    clearTimeout: (id) => timeouts.delete(id),
    setInterval: (callback, delay) => { const id = nextId++; intervals.set(id, { callback, delay }); return id; },
    clearInterval: (id) => intervals.delete(id),
  }, SEAM);
  const delays = (map) => [...map.values()].map((timer) => timer.delay);
  return {
    ...seam,
    window, document, chrome, location, redirects, hrefs, assigns, session, warnings, observers, intervals, timeouts,
    pagehide: () => windowListeners.filter((item) => item.type === "pagehide").forEach((item) => item.listener()),
    root: document.documentElement,
    mount: (...nodes) => document.body.append(...nodes),
    update: (active, features = {}) => subscription.onUpdate({ active, features: C.mergeFeatures(features) }),
    timeoutDelays: () => delays(timeouts),
    intervalDelays: () => delays(intervals),
    runTimeout(delay) {
      const [id, timer] = [...timeouts].find(([, item]) => item.delay === delay);
      timeouts.delete(id);
      timer.callback();
    },
    runIntervals() { for (const timer of [...intervals.values()]) timer.callback(); },
  };
};

// ---------- DOM 部品 ----------
const link = (href, children = [], text = "") => tree("a", { href }, children, text);
const profile = (handle) => link(`/${handle}/`);
const permalink = (shortcode, id) => link(`/p/${shortcode}/c/${id}/`, [tree("time")]);
const commentItem = (handle, { shortcode = "SC", id = `${handle}-id`, tag = "div" } = {}) =>
  tree(tag, {}, [profile(handle), permalink(shortcode, id)]);
const handlesOf = (count) => Array.from({ length: count }, (_, index) => `user${index}`);
const commentsContainer = (handles, options) => tree("div", {}, handles.map((handle) => commentItem(handle, options)));
const commentInput = () => tree("textarea", { "aria-label": "Add a comment…" });
const dialogOf = (...children) => tree("div", { role: "dialog" }, [commentInput(), ...children]);
const mainOf = (...children) => tree("main", { role: "main" }, children);
const articleWith = (...children) => tree("article", {}, children);
const isMarked = (el) => el.classList.contains(C.COMMENT_LIST_CLASS);
const isHidden = (el) => el.classList.contains(C.VANITY_HIDE_CLASS);
const button = (text) => tree("button", {}, [], text);

describe("onSettingsChanged", () => {
  it("master ON with a sweep feature starts the observer and both timers", () => {
    const env = createEnv();
    env.update(true, { vanity: true });
    assert.deepStrictEqual(
      { target: env.observers[0].targets[0].target, connected: env.observers[0].connected, intervals: env.intervalDelays() },
      { target: env.root, connected: true, intervals: [5000, 300] }
    );
  });

  it("master ON with only a redirect feature keeps the observer off and the URL guard on", () => {
    const env = createEnv();
    env.update(true, { reels: true });
    assert.deepStrictEqual(env.observers, []);
    assert.deepStrictEqual(env.intervalDelays(), [300]);
  });

  it("the last sweep feature turned off stops the observer but keeps the URL guard", () => {
    const env = createEnv();
    env.update(true, { vanity: true, reels: true });
    env.update(true, { reels: true });
    assert.deepStrictEqual(
      { connected: env.observers[0].connected, intervals: env.intervalDelays() },
      { connected: false, intervals: [300] }
    );
  });

  it("master OFF stops every timer and the observer", () => {
    const env = createEnv();
    env.update(true, { vanity: true });
    env.update(false);
    assert.deepStrictEqual(
      { connected: env.observers[0].connected, intervals: env.intervalDelays() },
      { connected: false, intervals: [] }
    );
  });

  it("master OFF removes every marker class it added", () => {
    const env = createEnv();
    const like = button("12");
    env.mount(articleWith(like));
    env.update(true, { vanity: true });
    env.markCounterButtons();
    env.update(false);
    assert.deepStrictEqual([...like.classList.values], []);
  });

  it("master OFF removes the feature classes from the root", () => {
    const env = createEnv();
    env.update(true, { reels: true });
    env.update(false);
    assert.deepStrictEqual([...env.root.classList.values], []);
  });

  it("master ON adds the feature class to the root", () => {
    const env = createEnv();
    env.update(true, { explore: true });
    assert.deepStrictEqual([...env.root.classList.values], [C.BODY_CLASS.explore]);
  });

  it("comments turned off clears the public comment list marker", () => {
    const env = createEnv({ pathname: "/p/SC/" });
    const list = commentsContainer(["a", "b"]);
    env.mount(mainOf(list));
    env.update(true, { comments: true });
    env.markCommentElements();
    env.update(true, { vanity: true });
    assert.equal(isMarked(list), false);
  });

  it("master ON when the context is already invalid creates no timer and no class", () => {
    const env = createEnv({ runtimeId: null });
    env.update(true, { reels: true });
    assert.deepStrictEqual(
      { intervals: env.intervalDelays(), rootClasses: [...env.root.classList.values] },
      { intervals: [], rootClasses: [] }
    );
  });

  it("blockVideos ON pauses a video already playing in a post", () => {
    const env = createEnv();
    const video = tree("video");
    video.paused = false;
    video.pause = () => { video.paused = true; };
    env.mount(articleWith(video));
    env.update(true, { blockVideos: true });
    assert.equal(video.paused, true);
  });

  it("blockVideos ON pauses a later play event of a post video", () => {
    const env = createEnv();
    const video = tree("video");
    video.pause = () => { video.paused = true; };
    env.mount(articleWith(video));
    env.update(true, { blockVideos: true });
    video.paused = false;
    env.document.dispatch("play", { target: video });
    assert.equal(video.paused, true);
  });

  it("blockVideos ON ignores a play event of a video outside any post", () => {
    const env = createEnv();
    const video = tree("video");
    video.pause = () => { video.paused = true; };
    video.paused = false;
    env.mount(video);
    env.update(true, { blockVideos: true });
    env.document.dispatch("play", { target: video });
    assert.equal(video.paused, false);
  });

  it("blockVideos ON registers the play listener once for repeated updates", () => {
    const env = createEnv();
    env.update(true, { blockVideos: true });
    env.update(true, { blockVideos: true });
    assert.equal(env.document.listenerCount("play"), 1);
  });

  it("blockVideos OFF removes the play listener", () => {
    const env = createEnv();
    env.update(true, { blockVideos: true });
    env.update(true, {});
    assert.equal(env.document.listenerCount("play"), 0);
  });

  it("blockVideos ON with a pause that throws still finishes the update", () => {
    const env = createEnv();
    const video = tree("video");
    video.pause = () => { throw new Error("detached"); };
    env.mount(articleWith(video));
    env.update(true, { blockVideos: true });
    assert.equal(env.document.listenerCount("play"), 1);
  });

  it("a master ON again after OFF judges a button with the same text once more", () => {
    const env = createEnv();
    const like = button("567");
    env.mount(articleWith(like));
    env.update(true, { vanity: true });
    env.markCounterButtons();
    env.update(false);
    env.update(true, { vanity: true });
    env.markCounterButtons();
    assert.equal(isHidden(like), true);
  });
});

describe("checkI18nWatchdog", () => {
  const prepare = (features) => {
    const env = createEnv();
    env.mount(tree("div"));
    env.update(true, features);
    return env;
  };
  /** 警告文から機能キーだけを取り出す（本文はセレクターを含み長いため）。 */
  const warnedKeys = (env) => env.warnings.map((message) => /機能 "(\w+)" のセレクタ/.exec(message)?.[1]);

  it("master OFF stays silent", () => {
    const env = createEnv();
    env.mount(tree("div"));
    env.update(true, { reels: true });
    env.update(false);
    env.checkI18nWatchdog();
    assert.deepStrictEqual(env.warnings, []);
  });

  it("an empty body stays silent", () => {
    const env = createEnv();
    env.update(true, { reels: true });
    env.checkI18nWatchdog();
    assert.deepStrictEqual(env.warnings, []);
  });

  it("a feature that is off stays silent", () => {
    const env = prepare({ vanity: true });
    env.checkI18nWatchdog();
    assert.deepStrictEqual(env.warnings, []);
  });

  it("a feature whose link is on the page stays silent", () => {
    const env = prepare({ reels: true });
    env.mount(link("/reels/"));
    env.checkI18nWatchdog();
    assert.deepStrictEqual(env.warnings, []);
  });

  it("a Japanese aria-label alone also counts as present", () => {
    const env = prepare({ reels: true });
    env.mount(tree("div", { "aria-label": "リール" }));
    env.checkI18nWatchdog();
    assert.deepStrictEqual(env.warnings, []);
  });

  it("a feature whose selector matches nothing warns with the key", () => {
    const env = prepare({ reels: true });
    env.checkI18nWatchdog();
    assert.deepStrictEqual(warnedKeys(env), ["reels"]);
  });

  it("the same feature warns only once", () => {
    const env = prepare({ reels: true });
    env.checkI18nWatchdog();
    env.checkI18nWatchdog();
    assert.deepStrictEqual(warnedKeys(env), ["reels"]);
  });

  it("two features without links warn separately", () => {
    const env = prepare({ reels: true, explore: true });
    env.checkI18nWatchdog();
    assert.deepStrictEqual(warnedKeys(env), ["reels", "explore"]);
  });

  it("master ON schedules the check 1.5 seconds later and it warns", () => {
    const env = prepare({ reels: true });
    env.runTimeout(1500);
    assert.deepStrictEqual(warnedKeys(env), ["reels"]);
  });

  it("master OFF cancels the scheduled check", () => {
    const env = prepare({ reels: true });
    env.update(false);
    assert.deepStrictEqual(env.timeoutDelays(), []);
  });

  it("a context that became invalid before the scheduled check stays silent", () => {
    const env = prepare({ reels: true });
    env.chrome.runtime.id = undefined;
    env.runTimeout(1500);
    assert.deepStrictEqual(env.warnings, []);
  });
});

describe("sweepOnce", () => {
  it("an invalid context removes the root classes", () => {
    const env = createEnv();
    env.update(true, { vanity: true, explore: true });
    env.chrome.runtime.id = undefined;
    env.sweepOnce();
    assert.deepStrictEqual([...env.root.classList.values], []);
  });

  it("a hidden tab marks nothing", () => {
    const env = createEnv();
    const like = button("12");
    env.mount(articleWith(like));
    env.update(true, { vanity: true });
    env.document.hidden = true;
    env.sweepOnce();
    assert.equal(isHidden(like), false);
  });

  it("only redirect features marks nothing", () => {
    const env = createEnv();
    const like = button("12");
    env.mount(articleWith(like));
    env.update(true, { explore: true });
    env.sweepOnce();
    assert.equal(isHidden(like), false);
  });

  it("blockVideos pauses a video again and marks its post", () => {
    const env = createEnv();
    const video = tree("video");
    video.pause = () => { video.paused = true; };
    const post = articleWith(video);
    env.mount(post);
    env.update(true, { blockVideos: true });
    video.paused = false;
    post.classList.remove(C.ARTICLE_VIDEO_CLASS);
    env.sweepOnce();
    assert.deepStrictEqual([video.paused, post.classList.contains(C.ARTICLE_VIDEO_CLASS)], [true, true]);
  });

  it("vanity hides a counter button", () => {
    const env = createEnv();
    const like = button("12");
    env.mount(articleWith(like));
    env.update(true, { vanity: true });
    env.sweepOnce();
    assert.equal(isHidden(like), true);
  });

  it("comments marks the comment input form", () => {
    const env = createEnv();
    const form = tree("form", {}, [commentInput()]);
    env.mount(form);
    env.update(true, { comments: true });
    env.sweepOnce();
    assert.equal(form.classList.contains(C.COMMENT_INPUT_CLASS), true);
  });

  it("comments alone does not touch a counter button", () => {
    const env = createEnv();
    const like = button("12");
    env.mount(articleWith(like));
    env.update(true, { comments: true });
    env.sweepOnce();
    assert.equal(isHidden(like), false);
  });
});

describe("isConfirmedCommentItem", () => {
  const confirmed = (el) => {
    const env = createEnv();
    return env.isConfirmedCommentItem(el);
  };

  it("an item whose only time sits in a comment permalink", () => {
    assert.equal(confirmed(commentItem("alice")), true);
  });

  it("an item with a reels permalink", () => {
    assert.equal(confirmed(tree("div", {}, [link("/reels/SC/c/1/", [tree("time")])])), true);
  });

  it("an item with a tv permalink", () => {
    assert.equal(confirmed(tree("div", {}, [link("/tv/SC/c/1/", [tree("time")])])), true);
  });

  it("an item without any comment link", () => {
    assert.equal(confirmed(tree("div", {}, [profile("alice"), tree("time")])), false);
  });

  it("an item whose comment link is not a post permalink", () => {
    assert.equal(confirmed(tree("div", {}, [link("/stories/SC/c/1/", [tree("time")])])), false);
  });

  it("an item whose permalink has no comment id", () => {
    assert.equal(confirmed(tree("div", {}, [link("/p/SC/c/", [tree("time")])])), false);
  });

  it("an item with a permalink but no time", () => {
    assert.equal(confirmed(tree("div", {}, [link("/p/SC/c/1/")])), false);
  });

  it("an item with a time outside the permalink", () => {
    assert.equal(confirmed(tree("div", {}, [permalink("SC", "1"), tree("time")])), false);
  });
});

describe("getPublicCommentId", () => {
  const idOf = (el, shortcode = "SC") => createEnv().getPublicCommentId(el, shortcode);

  it("an item of the same post", () => {
    assert.equal(idOf(commentItem("alice", { id: "c1" })), "c1");
  });

  it("an item with a query string on the permalink", () => {
    assert.equal(idOf(tree("div", {}, [link("/p/SC/c/c1/?hl=ja", [tree("time")])])), "c1");
  });

  it("an item with a reels permalink of the same shortcode", () => {
    assert.equal(idOf(tree("div", {}, [link("/reels/SC/c/c1/", [tree("time")])])), "c1");
  });

  it("an item of another post", () => {
    assert.equal(idOf(commentItem("alice", { shortcode: "OTHER" })), null);
  });

  it("an item that is not a confirmed comment", () => {
    assert.equal(idOf(tree("div", {}, [profile("alice"), tree("time")])), null);
  });

  it("an item with two permalinks of the same comment", () => {
    const item = tree("div", {}, [permalink("SC", "c1"), permalink("SC", "c1")]);
    assert.equal(idOf(item), "c1");
  });

  it("an item with permalinks of two different comments", () => {
    const item = tree("div", {}, [permalink("SC", "c1"), permalink("SC", "c2")]);
    assert.equal(idOf(item), null);
  });

  it("an item whose second permalink is of another post", () => {
    const item = tree("div", {}, [permalink("SC", "c1"), permalink("OTHER", "c1")]);
    assert.equal(idOf(item), null);
  });

  it("an item whose comment link has a malformed path", () => {
    const item = tree("div", {}, [permalink("SC", "c1"), link("/p/SC/c/c1/extra/", [tree("time")])]);
    assert.equal(idOf(item), null);
  });
});

describe("isEmptyCommentLoader", () => {
  const spinner = () => tree("div", { "data-visualcompletion": "loading-state", role: "progressbar" });
  const isLoader = (el) => createEnv().isEmptyCommentLoader(el);

  it("a bare spinner", () => {
    assert.equal(isLoader(spinner()), true);
  });

  it("a spinner wrapped in two single-child divs", () => {
    assert.equal(isLoader(tree("div", {}, [tree("div", {}, [spinner()])])), true);
  });

  it("an element with text", () => {
    assert.equal(isLoader(tree("div", {}, [spinner()], "loading")), false);
  });

  it("a spinner next to a link", () => {
    assert.equal(isLoader(tree("div", {}, [spinner(), link("/x/")])), false);
  });

  it("a spinner next to an image", () => {
    assert.equal(isLoader(tree("div", {}, [spinner(), tree("img")])), false);
  });

  it("a wrapper with two children", () => {
    assert.equal(isLoader(tree("div", {}, [spinner(), tree("div")])), false);
  });

  it("a wrapper with an svg between the divs", () => {
    assert.equal(isLoader(tree("div", {}, [tree("svg", {}, [spinner()])])), false);
  });

  it("an empty div without the spinner attributes", () => {
    assert.equal(isLoader(tree("div")), false);
  });

  it("a div whose role is not progressbar", () => {
    assert.equal(isLoader(tree("div", { "data-visualcompletion": "loading-state", role: "status" })), false);
  });

  it("a span instead of a div", () => {
    assert.equal(isLoader(tree("span", { "data-visualcompletion": "loading-state", role: "progressbar" })), false);
  });
});

describe("markCommentElements", () => {
  const run = (...nodes) => {
    const env = createEnv();
    env.mount(...nodes);
    env.markCommentElements();
    return env;
  };

  describe("comment input form", () => {
    it("a textarea labelled comment", () => {
      const form = tree("form", {}, [commentInput()]);
      run(form);
      assert.equal(form.classList.contains(C.COMMENT_INPUT_CLASS), true);
    });

    it("a textarea whose placeholder is Japanese", () => {
      const form = tree("form", {}, [tree("textarea", { placeholder: "コメントを追加…" })]);
      run(form);
      assert.equal(form.classList.contains(C.COMMENT_INPUT_CLASS), true);
    });

    it("a textarea labelled something else", () => {
      const form = tree("form", {}, [tree("textarea", { "aria-label": "Message" })]);
      run(form);
      assert.equal(form.classList.contains(C.COMMENT_INPUT_CLASS), false);
    });

    it("a comment textarea outside any form", () => {
      const textarea = commentInput();
      assert.doesNotThrow(() => run(textarea));
    });
  });

  describe("view-all link", () => {
    const marks = (text, children = []) => {
      // 文言だけで判定する経路を確かめるため、コメント一覧ページの href は持たせない。
      const a = link("/p/SC/", children, text);
      run(articleWith(a));
      return a.classList.contains(C.COMMENT_VIEW_CLASS);
    };

    for (const text of [
      "View all 12 comments", "View 3 replies", "12 comments", "See all comments", "View previous comments",
      "コメント12件をすべて表示", "返信を表示", "12件のコメント",
    ]) {
      it(`the link text "${text}"`, () => {
        assert.equal(marks(text), true);
      });
    }

    it("a link with unrelated text", () => {
      assert.equal(marks("Follow"), false);
    });

    it("a link with empty text", () => {
      assert.equal(marks(""), false);
    });

    it("a link whose text is exactly 60 characters", () => {
      assert.equal(marks("View all 12 comments" + "x".repeat(40)), true);
    });

    it("a link whose text is 61 characters", () => {
      assert.equal(marks("View all 12 comments" + "x".repeat(41)), false);
    });

    it("a link with three child elements", () => {
      assert.equal(marks("View all 12 comments", [tree("i"), tree("i"), tree("i")]), true);
    });

    it("a link with four child elements", () => {
      assert.equal(marks("View all 12 comments", [tree("i"), tree("i"), tree("i"), tree("i")]), false);
    });

    it("a link outside any post", () => {
      const a = link("/p/SC/comments/", [], "View all 12 comments");
      run(a);
      assert.equal(a.classList.contains(C.COMMENT_VIEW_CLASS), false);
    });
  });

  describe("feed comment list", () => {
    const feedList = (items, className = "") => tree("ul", className ? { class: className } : {}, items);
    const marksList = (list) => {
      run(articleWith(list));
      return isMarked(list);
    };
    const plainComment = (handle) => commentItem(handle, { tag: "li" });
    const withoutProfile = (handle) => tree("li", {}, [permalink("SC", `${handle}-id`)]);

    it("three comments with profile links", () => {
      assert.equal(marksList(feedList(["alice", "bob", "carol"].map(plainComment))), true);
    });

    it("an empty list", () => {
      assert.equal(marksList(feedList([])), false);
    });

    it("fifteen comments", () => {
      assert.equal(marksList(feedList(handlesOf(15).map(plainComment))), true);
    });

    it("sixteen comments", () => {
      assert.equal(marksList(feedList(handlesOf(16).map(plainComment))), false);
    });

    it("a list where one item has no comment permalink", () => {
      const caption = tree("li", {}, [profile("author")]);
      assert.equal(marksList(feedList([plainComment("alice"), caption])), false);
    });

    it("a list that also holds the caption class", () => {
      assert.equal(marksList(feedList(["alice", "bob"].map(plainComment), "_a9z6")), false);
    });

    it("four of five items with a profile link", () => {
      const items = [...["alice", "bob", "carol", "dave"].map(plainComment), withoutProfile("erin")];
      assert.equal(marksList(feedList(items)), true);
    });

    it("three of five items with a profile link", () => {
      const items = [...["alice", "bob", "carol"].map(plainComment), withoutProfile("dave"), withoutProfile("erin")];
      assert.equal(marksList(feedList(items)), false);
    });
  });

  describe("comment container", () => {
    it("two comments from different users under a dialog with an input", () => {
      const list = commentsContainer(["a", "b"]);
      run(dialogOf(list));
      assert.equal(isMarked(list), true);
    });

    it("a single comment", () => {
      const list = commentsContainer(["a"]);
      run(dialogOf(list));
      assert.equal(isMarked(list), false);
    });

    it("two comments from the same user", () => {
      const list = tree("div", {}, [commentItem("a", { id: "1" }), commentItem("a", { id: "2" })]);
      run(dialogOf(list));
      assert.equal(isMarked(list), false);
    });

    it("fifty comments", () => {
      const list = commentsContainer(handlesOf(50));
      run(dialogOf(list));
      assert.equal(isMarked(list), true);
    });

    it("fifty-one comments", () => {
      const list = commentsContainer(handlesOf(51));
      run(dialogOf(list));
      assert.equal(isMarked(list), false);
    });

    it("a container that also holds the caption class", () => {
      const list = commentsContainer(["a", "b"]);
      list.classList.add("_a9z6");
      run(dialogOf(list));
      assert.equal(isMarked(list), false);
    });

    it("a container with a caption child that has no comment permalink", () => {
      const list = tree("div", {}, [tree("div", {}, [profile("author")]), commentItem("a"), commentItem("b")]);
      run(dialogOf(list));
      assert.equal(isMarked(list), false);
    });

    it("three of four comments with a profile link", () => {
      const list = tree("div", {}, [...["alice", "bob", "carol"].map((h) => commentItem(h)), tree("div", {}, [permalink("SC", "dave-id")])]);
      run(dialogOf(list));
      assert.equal(isMarked(list), true);
    });

    it("two of three comments with a profile link", () => {
      const list = tree("div", {}, [commentItem("alice"), commentItem("bob"), tree("div", {}, [permalink("SC", "carol-id")])]);
      run(dialogOf(list));
      assert.equal(isMarked(list), false);
    });

    it("a list that contains an article", () => {
      const first = commentItem("a");
      first.append(tree("article"));
      const list = tree("div", {}, [first, commentItem("b")]);
      run(dialogOf(list));
      assert.equal(isMarked(list), false);
    });

    it("a list that contains the caption class below", () => {
      const first = commentItem("a");
      first.append(tree("span", { class: "_a9z6" }));
      const list = tree("div", {}, [first, commentItem("b")]);
      run(dialogOf(list));
      assert.equal(isMarked(list), false);
    });

    it("an outer wrapper and its inner lists both qualify", () => {
      const inner1 = tree("div", {}, [commentItem("alice", { id: "1" }), commentItem("bob", { id: "2" })]);
      const inner2 = tree("div", {}, [commentItem("carol", { id: "3" }), commentItem("dave", { id: "4" })]);
      const outer = tree("div", {}, [inner1, inner2]);
      run(dialogOf(outer));
      assert.deepStrictEqual([isMarked(outer), isMarked(inner1), isMarked(inner2)], [false, true, true]);
    });

    it("a first dialog without an input before the post dialog", () => {
      const list = commentsContainer(["a", "b"]);
      run(tree("div", { role: "dialog" }, [tree("div")]), dialogOf(list));
      assert.equal(isMarked(list), true);
    });

    it("a post detail path with the input in main", () => {
      const env = createEnv({ pathname: "/p/SC/" });
      const list = commentsContainer(["a", "b"]);
      env.mount(mainOf(commentInput(), list));
      env.markCommentElements();
      assert.equal(isMarked(list), true);
    });

    it("a feed path with the input in main and no dialog", () => {
      const env = createEnv({ pathname: "/" });
      const list = commentsContainer(["a", "b"]);
      env.mount(mainOf(commentInput(), list));
      env.markCommentElements();
      assert.equal(isMarked(list), false);
    });

    it("a post path with extra segments and an input in main", () => {
      const env = createEnv({ pathname: "/p/SC/liked_by/" });
      const list = commentsContainer(["a", "b"]);
      env.mount(mainOf(commentInput(), list));
      env.markCommentElements();
      assert.equal(isMarked(list), true);
    });

    it("a document whose query throws is skipped silently", () => {
      const env = createEnv();
      env.document.querySelectorAll = () => { throw new Error("sub frame"); };
      assert.doesNotThrow(() => env.markCommentElements());
    });
  });

  describe("public detail comment container", () => {
    const publicEnv = (pathname, ...children) => {
      const env = createEnv({ pathname });
      env.mount(mainOf(...children));
      env.markCommentElements();
      return env;
    };

    it("two comments of the post with distinct ids", () => {
      const list = commentsContainer(["a", "b"]);
      publicEnv("/p/SC/", list);
      assert.equal(isMarked(list), true);
    });

    it("a reels path with a username prefix", () => {
      const list = commentsContainer(["a", "b"]);
      publicEnv("/someone/reels/SC/", list);
      assert.equal(isMarked(list), true);
    });

    it("comments that belong to another post", () => {
      const list = commentsContainer(["a", "b"], { shortcode: "OTHER" });
      publicEnv("/p/SC/", list);
      assert.equal(isMarked(list), false);
    });

    it("two comments sharing one comment id", () => {
      const list = tree("div", {}, [commentItem("a", { id: "same" }), commentItem("b", { id: "same" })]);
      publicEnv("/p/SC/", list);
      assert.equal(isMarked(list), false);
    });

    it("two comments plus an empty loader child", () => {
      const spinner = tree("div", { "data-visualcompletion": "loading-state", role: "progressbar" });
      const list = tree("div", {}, [commentItem("a"), commentItem("b"), tree("div", {}, [spinner])]);
      publicEnv("/p/SC/", list);
      assert.equal(isMarked(list), true);
    });

    it("one comment plus an empty loader child", () => {
      const spinner = tree("div", { "data-visualcompletion": "loading-state", role: "progressbar" });
      const list = tree("div", {}, [commentItem("a"), spinner]);
      publicEnv("/p/SC/", list);
      assert.equal(isMarked(list), false);
    });

    it("a sign-up dialog without an input in front of the page", () => {
      const env = createEnv({ pathname: "/p/SC/" });
      const list = commentsContainer(["a", "b"]);
      env.mount(tree("div", { role: "dialog" }, [tree("div")]), mainOf(list));
      env.markCommentElements();
      assert.equal(isMarked(list), true);
    });

    it("a profile path without an input", () => {
      const list = commentsContainer(["a", "b"]);
      publicEnv("/someone/", list);
      assert.equal(isMarked(list), false);
    });

    it("a list that no longer qualifies on the next call", () => {
      const list = commentsContainer(["a", "b"]);
      const env = publicEnv("/p/SC/", list);
      list.children[1].remove();
      env.markCommentElements();
      assert.equal(isMarked(list), false);
    });
  });
});

describe("markCounterButtons", () => {
  const post = (...buttons) => articleWith(...buttons);
  const header = (...children) => tree("header", {}, children);
  const run = (...nodes) => {
    const env = createEnv();
    env.mount(...nodes);
    env.markCounterButtons();
    return env;
  };

  describe("post buttons", () => {
    for (const text of ["567", "1,234", "1.2k", "10万", "5 億", " 12 "]) {
      it(`the text "${text}"`, () => {
        const like = button(text);
        run(post(like));
        assert.equal(isHidden(like), true);
      });
    }

    it("the text of exactly 30 digits", () => {
      const like = button("1".repeat(30));
      run(post(like));
      assert.equal(isHidden(like), true);
    });

    for (const text of ["Share", "$5", "いいね 1234", "", "1".repeat(31)]) {
      it(`the text "${text}" is kept`, () => {
        const like = button(text);
        run(post(like));
        assert.equal(isHidden(like), false);
      });
    }

    it("a button outside any post", () => {
      const like = button("12");
      run(like);
      assert.equal(isHidden(like), false);
    });

    it("a button whose number arrives after the first check", () => {
      const like = button("");
      const env = run(post(like));
      like.ownText = "1,234";
      env.markCounterButtons();
      assert.equal(isHidden(like), true);
    });

    it("a hidden button that is no longer a number", () => {
      const like = button("12");
      const env = run(post(like));
      like.ownText = "Follow";
      env.markCounterButtons();
      assert.equal(isHidden(like), false);
    });

    it("a checked button whose text did not change is not judged again", () => {
      const like = button("12");
      const env = run(post(like));
      like.classList.remove(C.VANITY_HIDE_CLASS);
      env.markCounterButtons();
      assert.equal(isHidden(like), false);
    });

    it("a sibling that is not a number stays untouched", () => {
      const share = button("Share");
      run(post(button("12"), share));
      assert.equal(isHidden(share), false);
    });
  });

  describe("profile header", () => {
    for (const text of ["フォロワー7億人", "フォロー中175人", "投稿8425件", "175 following", "1.2M followers", "8,425 posts"]) {
      it(`the link text "${text}"`, () => {
        const a = link("", [], text);
        run(header(a));
        assert.equal(isHidden(a), true);
      });
    }

    it("a link with navigation text", () => {
      const a = link("", [], "Home");
      run(header(a));
      assert.equal(isHidden(a), false);
    });

    it("a link whose text is exactly 30 characters", () => {
      const a = link("", [], "フォロワー" + "1".repeat(24) + "人");
      run(header(a));
      assert.equal(isHidden(a), true);
    });

    it("a link whose text is 31 characters", () => {
      const a = link("", [], "フォロワー" + "1".repeat(25) + "人");
      run(header(a));
      assert.equal(isHidden(a), false);
    });

    it("a span with a counter text", () => {
      const span = tree("span", {}, [], "投稿8425件");
      run(header(span));
      assert.equal(isHidden(span), true);
    });

    it("a span with one child", () => {
      const span = tree("span", {}, [tree("b", {}, [], "posts")], "8,425 ");
      run(header(span));
      assert.equal(isHidden(span), true);
    });

    it("a wrapper span with two children", () => {
      const span = tree("span", {}, [tree("b"), tree("i")], "8,425 posts");
      run(header(span));
      assert.equal(isHidden(span), false);
    });

    it("an empty span", () => {
      const span = tree("span");
      run(header(span));
      assert.equal(isHidden(span), false);
    });

    it("a counter link outside any header", () => {
      const a = link("", [], "175 following");
      run(a);
      assert.equal(isHidden(a), false);
    });
  });

  it("a document whose query throws is skipped silently", () => {
    const env = createEnv();
    env.document.querySelectorAll = () => { throw new Error("sub frame"); };
    assert.doesNotThrow(() => env.markCounterButtons());
  });
});

describe("checkUrlRedirect", () => {
  const at = (pathname, features) => {
    const env = createEnv();
    env.update(true, features);
    env.location.pathname = pathname;
    env.checkUrlRedirect();
    return env;
  };

  for (const pathname of ["/reels/", "/reels", "/Reels/"]) {
    it(`reels ON at ${pathname}`, () => {
      assert.deepStrictEqual(at(pathname, { reels: true }).redirects, ["/"]);
    });
  }

  for (const pathname of ["/reels/SC/", "/reel/SC/"]) {
    it(`reels ON at the single reel ${pathname} does not redirect`, () => {
      assert.deepStrictEqual(at(pathname, { reels: true }).redirects, []);
    });
  }

  for (const pathname of ["/explore/tags/cat/", "/explore/locations/1/x/", "/explore/search/"]) {
    it(`explore ON at ${pathname} does not redirect`, () => {
      assert.deepStrictEqual(at(pathname, { explore: true }).redirects, []);
    });
  }

  it("the redirect saves a flag with the feature and the path", () => {
    const env = at("/stories/someone/1/", { storiesAll: true });
    const flag = JSON.parse(env.session.get(C.REDIRECT_FLAG_KEY));
    assert.deepStrictEqual([flag.feature, flag.path, typeof flag.time], ["storiesAll", "/stories/someone/1/", "number"]);
  });

  it("a valid allowance for the feature skips the redirect and the flag", () => {
    const env = createEnv({ initialSession: { [C.REDIRECT_ALLOW_KEY]: JSON.stringify({ reels: Date.now() + 60000 }) } });
    env.update(true, { reels: true });
    env.location.pathname = "/reels/";
    env.checkUrlRedirect();
    assert.deepStrictEqual([env.redirects, env.session.has(C.REDIRECT_FLAG_KEY)], [[], false]);
  });

  it("an allowance for another feature does not skip the redirect", () => {
    const env = createEnv({ initialSession: { [C.REDIRECT_ALLOW_KEY]: JSON.stringify({ explore: Date.now() + 60000 }) } });
    env.update(true, { reels: true });
    env.location.pathname = "/reels/";
    env.checkUrlRedirect();
    assert.deepStrictEqual(env.redirects, ["/"]);
  });

  it("session storage that throws still redirects", () => {
    const env = createEnv();
    env.update(true, { reels: true });
    env.location.pathname = "/reels/";
    Object.defineProperty(env.window, "sessionStorage", { get() { throw new Error("denied"); } });
    env.checkUrlRedirect();
    assert.deepStrictEqual(env.redirects, ["/"]);
  });

  it("explore ON at the explore page", () => {
    assert.deepStrictEqual(at("/explore/", { explore: true }).redirects, ["/"]);
  });

  it("storiesAll ON at a story", () => {
    assert.deepStrictEqual(at("/stories/someone/1/", { storiesAll: true }).redirects, ["/"]);
  });

  it("explore ON at the bare explore path", () => {
    assert.deepStrictEqual(at("/explore", { explore: true }).redirects, ["/"]);
  });

  it("storiesAll ON at a path that only starts with stories", () => {
    assert.deepStrictEqual(at("/storiesfoo/", { storiesAll: true }).redirects, []);
  });

  it("no feature at the reels page", () => {
    assert.deepStrictEqual(at("/reels/SC/", {}).redirects, []);
  });

  it("explore ON at the reels page", () => {
    assert.deepStrictEqual(at("/reels/SC/", { explore: true }).redirects, []);
  });

  it("reels ON at a path that only starts with reels", () => {
    assert.deepStrictEqual(at("/reelsfoo/", { reels: true }).redirects, []);
  });

  it("reels ON at a post page", () => {
    assert.deepStrictEqual(at("/p/SC/", { reels: true }).redirects, []);
  });

  it("master OFF at the reels page", () => {
    const env = createEnv();
    env.update(false, { reels: true });
    env.location.pathname = "/reels/";
    env.checkUrlRedirect();
    assert.deepStrictEqual(env.redirects, []);
  });

  it("a hidden tab at the reels page", () => {
    const env = createEnv();
    env.update(true, { reels: true });
    env.location.pathname = "/reels/";
    env.document.hidden = true;
    env.checkUrlRedirect();
    assert.deepStrictEqual(env.redirects, []);
  });

  it("replace that throws falls back to the href", () => {
    const env = createEnv();
    env.update(true, { reels: true });
    env.location.pathname = "/reels/";
    env.location.replace = () => { throw new Error("blocked"); };
    env.checkUrlRedirect();
    assert.deepStrictEqual(env.hrefs, ["/"]);
  });

  it("a context that became invalid removes the classes and timers", () => {
    const env = createEnv();
    env.mount(articleWith());
    env.update(true, { blockVideos: true, comments: true });
    env.chrome.runtime.id = undefined;
    env.runIntervals();
    assert.deepStrictEqual([[...env.root.classList.values], env.document.listenerCount("play"), env.intervalDelays()], [[], 0, []]);
  });

  it("a context that became invalid does not redirect", () => {
    const env = createEnv();
    env.update(true, { reels: true });
    env.location.pathname = "/reels/";
    env.chrome.runtime.id = undefined;
    env.checkUrlRedirect();
    assert.deepStrictEqual(env.redirects, []);
  });
});

describe("instagram-cleaner.css", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "src", "content", "instagram-cleaner.css"), "utf8");

  it("does not hide every button in a video post at once", () => {
    assert.doesNotMatch(css, /article\.__cpa-ig-article-video\s+button\[type=["']button["']\]/);
  });

  it("hides the play control of a video post by its label, except in an allowed post", () => {
    assert.match(css, /article\.__cpa-ig-article-video:not\(\.__cpa-ig-article-allow\) \[aria-label="Play"\]/);
  });

  it("hides videos only inside posts that are not allowed", () => {
    assert.match(css, /html\.__cpa-ig-block-videos article:not\(\.__cpa-ig-article-allow\) video\s*\{/);
  });

  it("no longer covers the whole post with a pseudo element or an emoji", () => {
    assert.doesNotMatch(css, /article\.__cpa-ig-article-video::after/);
    assert.doesNotMatch(css, /🎬/);
  });

  it("no longer dims the Like, Share and Send buttons of every dialog", () => {
    assert.doesNotMatch(css, /\[role="dialog"\] \[aria-label="Like"\]/);
  });

  it("keeps the notice and the blocked note buttons at 44px with a double focus ring", () => {
    assert.match(css, /\.__cpa-ig-notice-btn\s*\{[^}]*min-height: 44px/);
    assert.match(css, /\.__cpa-ig-notice-btn:focus-visible\s*\{[^}]*outline:[^}]*box-shadow/);
  });

  it("never hides every video on the page", () => {
    assert.doesNotMatch(css, /html\.__cpa-ig-block-videos video\s*\{/);
  });

  it("scopes the unread badge rules to the inbox link", () => {
    const counters = css.split("\n").filter((line) => line.startsWith("html.__cpa-ig-msg-counters"));
    assert.deepStrictEqual(counters.map((line) => line.includes('a[href="/direct/inbox/"] [aria-label')), [true, true, true, false]);
    assert.match(counters[3], /^html\.__cpa-ig-msg-counters \.__cpa-ig-msg-badge/);
  });
});

describe("redirect pure functions", () => {
  for (const [pathname, expected] of [
    ["/reels/", "reels"], ["/reels", "reels"], ["/Reels/", "reels"], ["/reels/SC/", null], ["/reel/SC/", null], ["/reelsfoo/", null],
    ["/explore/", "explore"], ["/explore", "explore"], ["/explore/tags/cat/", null], ["/explore/search/", null], ["/explore/locations/1/x/", null],
    ["/stories/a/1/", "storiesAll"], ["/stories", "storiesAll"], ["/storiesfoo/", null], ["/", null], [undefined, null],
  ]) {
    it(`redirectFeatureForPath(${pathname})`, () => {
      assert.equal(C.redirectFeatureForPath(pathname), expected);
    });
  }

  it("parseRedirectFlag accepts a fresh flag and rejects stale, future, malformed and foreign ones", () => {
    const now = 1_000_000;
    const flag = (value) => C.parseRedirectFlag(JSON.stringify(value), now);
    assert.deepStrictEqual(
      [
        flag({ feature: "reels", path: "/reels/", time: now - 29000 }),
        flag({ feature: "reels", path: "/reels/", time: now - 31000 }),
        flag({ feature: "reels", path: "/reels/", time: now + 5 }),
        flag({ feature: "explore", path: "/reels/", time: now }),
        flag({ feature: "reels", path: "https://x.example/reels/", time: now }),
        C.parseRedirectFlag("not json", now),
        C.parseRedirectFlag(null, now),
      ],
      [{ feature: "reels", path: "/reels/" }, null, null, null, null, null, null]
    );
  });

  it("addRedirectAllow keeps live allowances, drops expired ones and sets a 10 minute expiry", () => {
    const now = 5000;
    const next = JSON.parse(C.addRedirectAllow(JSON.stringify({ explore: now + 1, reels: now - 1 }), "storiesAll", now));
    assert.deepStrictEqual(next, { explore: now + 1, storiesAll: now + 600000 });
  });

  it("isRedirectAllowed is per feature and ends at the expiry", () => {
    const raw = JSON.stringify({ reels: 100 });
    assert.deepStrictEqual(
      [C.isRedirectAllowed(raw, "reels", 99), C.isRedirectAllowed(raw, "reels", 100), C.isRedirectAllowed(raw, "explore", 1), C.isRedirectAllowed("{", "reels", 1)],
      [true, false, false, false]
    );
  });

  it("isMessageBadgeText accepts counts only", () => {
    assert.deepStrictEqual(["3", "99+", " 12 ", "Messages", "1234", ""].map((t) => C.isMessageBadgeText(t)), [true, true, true, false, false, false]);
  });
});

describe("redirect notice", () => {
  const flagFor = (feature, pathname, time = Date.now()) => ({ [C.REDIRECT_FLAG_KEY]: C.buildRedirectFlag(feature, pathname, time) });
  const landed = (feature = "reels", pathname = "/reels/", options = {}) => {
    const env = createEnv({ initialSession: flagFor(feature, pathname), ...options });
    env.update(true, { [feature]: true });
    return env;
  };
  const noticeOf = (env) => env.document.body.children.find((el) => el.classList.contains(C.REDIRECT_NOTICE_CLASS));
  const buttons = (env) => noticeOf(env).querySelectorAll("button");

  it("shows one status message and two real buttons under the body with fallback English text", () => {
    const env = landed("reels");
    const notice = noticeOf(env);
    assert.deepStrictEqual(
      [notice.querySelectorAll('[role="status"]')[0].textContent, buttons(env).map((b) => [b.localName, b.textContent])],
      ["Vuora kept Reels from opening", [["button", "Open this time"], ["button", "Close"]]]
    );
  });

  it("uses the localized messages with the feature name", () => {
    const messages = { instagramRedirectNotice: "Vuora が $1 を開かないようにしました", instagramRedirectNameExplore: "Explore" };
    const env = landed("explore", "/explore/", { messages });
    assert.equal(noticeOf(env).querySelectorAll('[role="status"]')[0].textContent, "Vuora が Explore を開かないようにしました");
  });

  it("consumes the flag so that the notice shows only once", () => {
    const env = landed();
    env.update(true, { reels: true, vanity: true });
    assert.deepStrictEqual([env.session.has(C.REDIRECT_FLAG_KEY), env.document.body.children.length], [false, 1]);
  });

  it("shows nothing without a flag", () => {
    const env = createEnv();
    env.update(true, { reels: true });
    assert.equal(noticeOf(env), undefined);
  });

  it("shows nothing for a flag older than 30 seconds", () => {
    const env = createEnv({ initialSession: flagFor("reels", "/reels/", Date.now() - 31000) });
    env.update(true, { reels: true });
    assert.equal(noticeOf(env), undefined);
  });

  it("shows nothing for a flag whose path does not belong to the feature", () => {
    const env = createEnv({ initialSession: flagFor("reels", "//evil.example/reels/") });
    env.update(true, { reels: true });
    assert.equal(noticeOf(env), undefined);
  });

  it("shows nothing when the feature is off", () => {
    const env = createEnv({ initialSession: flagFor("reels", "/reels/") });
    env.update(true, { explore: true });
    assert.equal(noticeOf(env), undefined);
  });

  it("shows nothing while the master is off and keeps the flag", () => {
    const env = createEnv({ initialSession: flagFor("reels", "/reels/") });
    env.update(false, { reels: true });
    assert.deepStrictEqual([noticeOf(env), env.session.has(C.REDIRECT_FLAG_KEY)], [undefined, true]);
  });

  it("shows nothing on a page that would itself be redirected", () => {
    const env = createEnv({ pathname: "/reels/", initialSession: flagFor("reels", "/reels/") });
    env.update(true, { reels: true });
    assert.equal(noticeOf(env), undefined);
  });

  it("Open this time stores an allowance, removes the notice and opens the original path", () => {
    const env = landed("storiesAll", "/stories/someone/1/");
    buttons(env)[0].dispatch("click");
    const allow = JSON.parse(env.session.get(C.REDIRECT_ALLOW_KEY));
    assert.deepStrictEqual(
      [env.assigns, noticeOf(env), allow.storiesAll > Date.now(), allow.storiesAll <= Date.now() + C.REDIRECT_ALLOW_TTL_MS],
      [["/stories/someone/1/"], undefined, true, true]
    );
  });

  it("Close removes the notice without an allowance", () => {
    const env = landed();
    buttons(env)[1].dispatch("click");
    assert.deepStrictEqual([noticeOf(env), env.session.has(C.REDIRECT_ALLOW_KEY), env.assigns], [undefined, false, []]);
  });

  it("closes itself after 12 seconds", () => {
    const env = landed();
    env.runTimeout(12000);
    assert.equal(noticeOf(env), undefined);
  });

  it("hover or focus keeps it open and leaving restarts the timer", () => {
    const env = landed();
    const notice = noticeOf(env);
    notice.dispatch("mouseenter");
    const paused = env.timeoutDelays().includes(12000);
    notice.dispatch("mouseleave");
    assert.deepStrictEqual([paused, env.timeoutDelays().includes(12000)], [false, true]);
  });

  it("turning the feature off removes the notice and its timer", () => {
    const env = landed();
    env.update(true, { vanity: true });
    assert.deepStrictEqual([noticeOf(env), env.timeoutDelays().includes(12000)], [undefined, false]);
  });

  it("turning the master off removes the notice", () => {
    const env = landed();
    env.update(false);
    assert.equal(noticeOf(env), undefined);
  });

  it("an invalid context removes the notice", () => {
    const env = landed();
    env.chrome.runtime.id = undefined;
    env.runIntervals();
    assert.equal(noticeOf(env), undefined);
  });

  it("pagehide removes the notice", () => {
    const env = landed();
    env.pagehide();
    assert.equal(noticeOf(env), undefined);
  });
});

describe("blocked video note", () => {
  const post = () => {
    const video = tree("video");
    video.pause = () => { video.paused = true; };
    video.play = () => { video.paused = false; return Promise.resolve(); };
    const frame = tree("div", {}, [video]);
    const article = articleWith(frame);
    return { video, frame, article };
  };
  const noteOf = (frame) => frame.children.find((el) => el.classList.contains(C.BLOCKED_NOTE_CLASS));

  it("inserts a note with a label and a real button right after the video, once", () => {
    const env = createEnv();
    const { video, frame, article } = post();
    env.mount(article);
    env.update(true, { blockVideos: true });
    env.sweepOnce();
    const note = noteOf(frame);
    assert.deepStrictEqual(
      [frame.children[1] === note, frame.children.length, note.children.map((el) => [el.localName, el.textContent]), video.paused],
      [true, 2, [["span", "Video blocked by Vuora"], ["button", "Play this video"]], true]
    );
  });

  it("marks the article and leaves the post header and actions untouched", () => {
    const env = createEnv();
    const { article } = post();
    const header = tree("header");
    article.append(header);
    env.mount(article);
    env.update(true, { blockVideos: true });
    assert.deepStrictEqual([article.classList.contains(C.ARTICLE_VIDEO_CLASS), header.children.length], [true, 0]);
  });

  it("Play this video allows only that article, removes the note and plays", () => {
    const env = createEnv();
    const first = post();
    const second = post();
    env.mount(first.article, second.article);
    env.update(true, { blockVideos: true });
    noteOf(first.frame).querySelectorAll("button")[0].dispatch("click");
    assert.deepStrictEqual(
      [first.article.classList.contains(C.ARTICLE_ALLOW_CLASS), noteOf(first.frame), first.video.paused,
        second.article.classList.contains(C.ARTICLE_ALLOW_CLASS), noteOf(second.frame) !== undefined],
      [true, undefined, false, false, true]
    );
  });

  it("an allowed article is neither paused again nor given a new note", () => {
    const env = createEnv();
    const { video, frame, article } = post();
    env.mount(article);
    env.update(true, { blockVideos: true });
    noteOf(frame).querySelectorAll("button")[0].dispatch("click");
    env.sweepOnce();
    env.document.dispatch("play", { target: video });
    assert.deepStrictEqual([video.paused, noteOf(frame)], [false, undefined]);
  });

  it("the click does not reach the host handlers", () => {
    const env = createEnv();
    const { frame, article } = post();
    env.mount(article);
    env.update(true, { blockVideos: true });
    const calls = [];
    noteOf(frame).querySelectorAll("button")[0].dispatch("click", { preventDefault: () => calls.push("prevent"), stopPropagation: () => calls.push("stop") });
    assert.deepStrictEqual(calls, ["prevent", "stop"]);
  });

  it("turning blockVideos off removes the notes, the allowance and the marker", () => {
    const env = createEnv();
    const { frame, article } = post();
    env.mount(article);
    env.update(true, { blockVideos: true });
    noteOf(frame).querySelectorAll("button")[0].dispatch("click");
    env.update(true, { blockVideos: false, vanity: true });
    assert.deepStrictEqual([[...article.classList.values], frame.children.length], [[], 1]);
  });

  it("turning the master off removes the notes", () => {
    const env = createEnv();
    const { frame, article } = post();
    env.mount(article);
    env.update(true, { blockVideos: true });
    env.update(false);
    assert.deepStrictEqual([noteOf(frame), [...article.classList.values]], [undefined, []]);
  });

  it("a play that rejects does not throw", () => {
    const env = createEnv();
    const { video, frame, article } = post();
    video.play = () => Promise.reject(new Error("NotAllowedError"));
    env.mount(article);
    env.update(true, { blockVideos: true });
    assert.doesNotThrow(() => noteOf(frame).querySelectorAll("button")[0].dispatch("click"));
  });
});

describe("message badge and comment link without language labels", () => {
  it("hides a numeric badge in the inbox link and keeps the icon", () => {
    const env = createEnv();
    const icon = tree("svg");
    const badgeText = tree("span", {}, [], "3");
    const badge = tree("div", {}, [badgeText]);
    env.mount(link("/direct/inbox/", [icon, badge]));
    env.update(true, { msgCounters: true });
    env.sweepOnce();
    assert.deepStrictEqual([badge.classList.contains(C.MSG_BADGE_CLASS), icon.classList.contains(C.MSG_BADGE_CLASS)], [true, false]);
  });

  it("does not hide the wrapper that also holds the icon", () => {
    const env = createEnv();
    const wrapper = tree("div", {}, [tree("svg"), tree("span", {}, [], "12")]);
    env.mount(link("/direct/inbox/", [wrapper]));
    env.update(true, { msgCounters: true });
    env.sweepOnce();
    assert.equal(wrapper.classList.contains(C.MSG_BADGE_CLASS), false);
  });

  it("ignores text that is not a count", () => {
    const env = createEnv();
    const label = tree("span", {}, [], "Messages");
    env.mount(link("/direct/inbox/", [label]));
    env.update(true, { msgCounters: true });
    env.sweepOnce();
    assert.equal(label.classList.contains(C.MSG_BADGE_CLASS), false);
  });

  it("master OFF removes the badge marker", () => {
    const env = createEnv();
    const badge = tree("span", {}, [], "3");
    env.mount(link("/direct/inbox/", [badge]));
    env.update(true, { msgCounters: true });
    env.sweepOnce();
    env.update(false);
    assert.equal(badge.classList.contains(C.MSG_BADGE_CLASS), false);
  });

  it("marks the link to a post's comment page whatever its language", () => {
    const env = createEnv();
    const comments = link("/p/SC/comments/", [], "Alle 12 Kommentare ansehen");
    const other = link("/p/SC/", [], "Foto");
    env.mount(articleWith(comments, other));
    env.update(true, { comments: true });
    env.markCommentElements();
    assert.deepStrictEqual([comments.classList.contains(C.COMMENT_VIEW_CLASS), other.classList.contains(C.COMMENT_VIEW_CLASS)], [true, false]);
  });
});
