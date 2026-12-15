"use strict";

// instagram-video-controls.js: シークバーの挿入・撤去と Space 再生切替。
// 設定の購読（CleanerCore）は偽物で捕まえ、起動は onUpdate、再走査は MutationObserver の callback と rAF の実行で駆動する。
// cccc 基準（max <= 5）の start・stop・syncControl・pickVideo などは、挿入された DOM とキー操作の結果として確かめる。
// 押し下げ判定: 対象は IIFE 内のクロージャで、DOM・キーイベント・タイマー・observer に依存するため純粋関数へ移せない。
// 全 describe を「残す（src は取り出し不可）」とする。取り出し候補は src/content/instagram-video-controls.js の
// findPlayerOverlay（:201、位置・サイズの許容差判定）と onKeyDown（:321、キー判定の分岐）。
// 重複として消した「the master OFF with the feature ON stops everything」は、
// 「disabling removes the listeners, ...」が同じ手順で覆い、stop の keydown 撤去を外すと赤くなることを確認済み。

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const G = require("./_load-actions.js");
const { loadContentScript } = require("./_content-harness.js");
const { FakeElement, createDocument, createObserverClass, tree } = require("./_instagram-dom.js");

const C = G.InstagramCleaner;
const CONTROL = "." + C.VIDEO_CONTROL_CLASS;
const SEAM = "{ findPlayerOverlay }";

const makeVideo = () => {
  const video = new FakeElement("video");
  video.duration = 120;
  video.currentTime = 10;
  video.paused = false;
  video.ended = false;
  video.playCalls = 0;
  video.pause = () => { video.paused = true; };
  video.play = () => { video.paused = false; video.playCalls++; return Promise.resolve(); };
  return video;
};

const createEnv = ({ runtimeId = "extension-id", messages = () => "" } = {}) => {
  const document = createDocument();
  const parent = new FakeElement("div");
  const video = makeVideo();
  parent.append(video);
  document.body.append(parent);
  const windowListeners = new Map();
  const window = {
    addEventListener(type, listener) { windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener]); },
    removeEventListener(type, listener) { windowListeners.set(type, (windowListeners.get(type) ?? []).filter((item) => item !== listener)); },
  };
  window.top = window;
  const chrome = { runtime: { id: runtimeId }, i18n: { getMessage: messages } };
  const observers = [];
  const frames = [];
  const intervals = new Map();
  const timeouts = new Map();
  let timeoutSeq = 1;
  let subscription = null;
  const seam = loadContentScript("instagram-video-controls.js", {
    window, document, chrome,
    Element: FakeElement,
    MutationObserver: createObserverClass(observers),
    CleanerCore: { subscribe: (config) => { subscription = config; } },
    InstagramCleaner: C,
    StorageKeys: G.StorageKeys,
    Actions: G.Actions,
    innerWidth: 1280,
    innerHeight: 720,
    getComputedStyle: (el) => ({
      display: el.display ?? "block", visibility: "visible", opacity: "1", position: el.position ?? "relative",
    }),
    requestAnimationFrame: (callback) => { frames.push(callback); return frames.length; },
    cancelAnimationFrame: () => { frames.length = 0; },
    setInterval: (callback, delay) => { const id = intervals.size + 1; intervals.set(id, { callback, delay }); return id; },
    clearInterval: (id) => intervals.delete(id),
    setTimeout: (callback, delay) => { const id = timeoutSeq++; timeouts.set(id, { callback, delay }); return id; },
    clearTimeout: (id) => timeouts.delete(id),
  }, SEAM);
  const fireTimeouts = () => { for (const [id, timer] of [...timeouts]) { timeouts.delete(id); timer.callback(); } };
  const flushFrame = () => { const callback = frames.shift(); if (callback) callback(); };
  const env = {
    ...seam,
    document, parent, video, chrome, windowListeners, observers, intervals, timeouts, fireTimeouts, flushFrame,
    control: () => parent.querySelector(CONTROL),
    controlsIn: (el) => el.querySelectorAll(CONTROL),
    enable(extra = {}) {
      subscription.onUpdate({ active: true, features: C.mergeFeatures({ videoControls: true, ...extra }) });
      flushFrame();
    },
    disable() { subscription.onUpdate({ active: false }); },
    rescan() { observers[0].callback([]); flushFrame(); },
    key(type, overrides = {}) {
      const event = {
        key: " ", code: "Space", target: new FakeElement("div"), repeat: false,
        isComposing: false, ctrlKey: false, altKey: false, metaKey: false,
        defaultPrevented: false, propagationStopped: false,
        preventDefault() { this.defaultPrevented = true; },
        stopImmediatePropagation() { this.propagationStopped = true; },
        ...overrides,
      };
      for (const listener of windowListeners.get(type) ?? []) listener(event);
      return event;
    },
  };
  return env;
};

const overlayOf = (attributes = {}) => {
  const overlay = tree("div", { role: "group", "aria-label": "Video player" });
  overlay.position = "absolute";
  Object.assign(overlay, attributes);
  return overlay;
};
const rectOf = (delta = {}) => {
  const base = { left: 0, top: 0, right: 640, bottom: 360, width: 640, height: 360 };
  return { ...base, ...delta };
};

describe("scan", () => {
  it("a video present at start gets a control", () => {
    const env = createEnv();
    env.enable();
    assert.notEqual(env.control(), null);
  });

  it("a video that appears later gets a control", () => {
    const env = createEnv();
    env.enable();
    const second = makeVideo();
    const parent2 = new FakeElement("div");
    parent2.append(second);
    env.document.body.append(parent2);
    env.rescan();
    assert.notEqual(parent2.querySelector(CONTROL), null);
  });

  it("scanning again keeps a single control", () => {
    const env = createEnv();
    env.enable();
    env.rescan();
    assert.equal(env.controlsIn(env.parent).length, 1);
  });

  it("a scan after the feature is off does nothing", () => {
    const env = createEnv();
    env.enable();
    env.disable();
    env.observers[0].callback([]);
    env.flushFrame();
    assert.equal(env.control(), null);
  });

  it("a context that became invalid stops everything", () => {
    const env = createEnv();
    env.enable();
    env.chrome.runtime.id = undefined;
    env.rescan();
    assert.deepStrictEqual([env.control(), env.windowListeners.get("keydown").length], [null, 0]);
  });

  it("a video that left the document loses its control", () => {
    const env = createEnv();
    env.enable();
    const root = env.control();
    env.video.remove();
    env.rescan();
    assert.equal(root.isConnected, false);
  });

  it("a video moved to another parent moves its control", () => {
    const env = createEnv();
    env.enable();
    const parent2 = new FakeElement("div");
    env.document.body.append(parent2);
    parent2.append(env.video);
    env.rescan();
    assert.deepStrictEqual([env.control(), parent2.querySelector(CONTROL) !== null], [null, true]);
  });

  it("a video moved to another parent releases the old parent class", () => {
    const env = createEnv();
    env.enable();
    const parent2 = new FakeElement("div");
    env.document.body.append(parent2);
    parent2.append(env.video);
    env.rescan();
    assert.equal(env.parent.classList.contains(C.VIDEO_CONTROL_PARENT_CLASS), false);
  });

  it("a control taken out of its container is attached again", () => {
    const env = createEnv();
    env.enable();
    const first = env.control();
    first.remove();
    env.rescan();
    assert.deepStrictEqual([env.controlsIn(env.parent).length, env.control() === first], [1, false]);
  });

  it("an overlay container removed from the document falls back to the parent", () => {
    const env = createEnv();
    const overlay = overlayOf();
    env.parent.append(overlay);
    env.enable();
    overlay.remove();
    env.rescan();
    assert.deepStrictEqual([env.control() !== null, env.parent.classList.contains(C.VIDEO_CONTROL_PARENT_CLASS)], [true, true]);
  });

  it("an overlay that appears after a fallback control takes the control over", () => {
    const env = createEnv();
    env.enable();
    const overlay = overlayOf();
    env.parent.append(overlay);
    env.rescan();
    assert.deepStrictEqual([overlay.querySelector(CONTROL) !== null, env.parent.classList.contains(C.VIDEO_CONTROL_PARENT_CLASS)], [true, false]);
  });

  it("a post video turned blocked loses its control", () => {
    const env = createEnv();
    env.parent.localName = "article";
    env.enable();
    env.enable({ blockVideos: true });
    assert.equal(env.control(), null);
  });
});

describe("attach", () => {
  it("a fallback parent gets the parent class", () => {
    const env = createEnv();
    env.enable();
    assert.equal(env.parent.classList.contains(C.VIDEO_CONTROL_PARENT_CLASS), true);
  });

  it("an overlay container does not get the parent class", () => {
    const env = createEnv();
    const overlay = overlayOf();
    env.parent.append(overlay);
    env.enable();
    assert.deepStrictEqual([overlay.querySelector(CONTROL) !== null, overlay.classList.contains(C.VIDEO_CONTROL_PARENT_CLASS)], [true, false]);
  });

  it("a video directly under the body is skipped", () => {
    const env = createEnv();
    env.document.body.append(env.video);
    env.enable();
    assert.equal(env.control(), null);
  });

  it("a video without any positioned container of its size is skipped", () => {
    const env = createEnv();
    env.parent.position = "static";
    env.enable();
    assert.equal(env.control(), null);
  });

  it("a post video with blockVideos ON is skipped", () => {
    const env = createEnv();
    env.parent.localName = "article";
    env.enable({ blockVideos: true });
    assert.equal(env.control(), null);
  });

  it("a stale control left by an older script is removed", () => {
    const env = createEnv();
    const stale = tree("div", { class: C.VIDEO_CONTROL_CLASS });
    env.parent.append(stale);
    env.enable();
    assert.deepStrictEqual([stale.isConnected, env.controlsIn(env.parent).length], [false, 1]);
  });

  it("the control is hidden until the duration is known", () => {
    const env = createEnv();
    env.video.duration = NaN;
    env.enable();
    assert.equal(env.control().hidden, true);
  });

  it("the control shows the position and duration of a ready video", () => {
    const env = createEnv();
    env.enable();
    const range = env.control().children[0];
    assert.deepStrictEqual([env.control().hidden, range.max, range.value, env.control().children[1].textContent, range.getAttribute("aria-valuetext")], [false, "120", "10", "0:10 / 2:00", "0:10 / 2:00"]);
  });

  it("labels fall back to English when the message is empty", () => {
    const env = createEnv();
    env.enable();
    assert.deepStrictEqual(
      [env.control().getAttribute("aria-label"), env.control().children[0].getAttribute("aria-label")],
      ["Video seek controls", "Video position"],
    );
  });

  it("labels use the localized message", () => {
    const env = createEnv({ messages: (key) => `msg:${key}` });
    env.enable();
    assert.deepStrictEqual(
      [env.control().getAttribute("aria-label"), env.control().children[0].getAttribute("aria-label")],
      ["msg:instagramVideoControlsAria", "msg:instagramVideoSeekAria"],
    );
  });

  it("labels fall back to English when the message lookup throws", () => {
    const env = createEnv({ messages: () => { throw new Error("invalidated"); } });
    env.enable();
    assert.equal(env.control().getAttribute("aria-label"), "Video seek controls");
  });

  it("a time update moves the range and the label", () => {
    const env = createEnv();
    env.enable();
    env.video.currentTime = 30;
    env.video.dispatch("timeupdate");
    assert.deepStrictEqual([env.control().children[0].value, env.control().children[1].textContent], ["30", "0:30 / 2:00"]);
  });

  it("a duration that becomes unknown hides the control again", () => {
    const env = createEnv();
    env.enable();
    env.video.duration = NaN;
    env.video.dispatch("emptied");
    assert.equal(env.control().hidden, true);
  });

  it("a time update after the context became invalid stops everything", () => {
    const env = createEnv();
    env.enable();
    env.chrome.runtime.id = undefined;
    env.video.dispatch("timeupdate");
    assert.equal(env.control(), null);
  });

  it("an input on the range seeks the video", () => {
    const env = createEnv();
    env.enable();
    const range = env.control().children[0];
    range.value = "50";
    range.dispatch("input");
    assert.deepStrictEqual([env.video.currentTime, env.control().children[1].textContent], [50, "0:50 / 2:00"]);
  });

  it("an input above the duration seeks to the end", () => {
    const env = createEnv();
    env.enable();
    const range = env.control().children[0];
    range.value = "999";
    range.dispatch("input");
    assert.equal(env.video.currentTime, 120);
  });

  it("an input below zero seeks to the start", () => {
    const env = createEnv();
    env.enable();
    const range = env.control().children[0];
    range.value = "-5";
    range.dispatch("input");
    assert.equal(env.video.currentTime, 0);
  });

  it("an input while the duration is unknown does not seek", () => {
    const env = createEnv();
    env.enable();
    const range = env.control().children[0];
    env.video.duration = NaN;
    range.value = "50";
    range.dispatch("input");
    assert.equal(env.video.currentTime, 10);
  });

  it("a time update while dragging keeps the range value", () => {
    const env = createEnv();
    env.enable();
    const range = env.control().children[0];
    range.dispatch("pointerdown", { pointerId: 1 });
    env.video.currentTime = 70;
    env.video.dispatch("timeupdate");
    assert.equal(range.value, "10");
  });

  it("releasing the pointer after dragging syncs the range", () => {
    const env = createEnv();
    env.enable();
    const range = env.control().children[0];
    range.dispatch("pointerdown", { pointerId: 1 });
    env.video.currentTime = 70;
    env.video.dispatch("timeupdate");
    range.dispatch("pointerup");
    assert.equal(range.value, "70");
  });

  it("a pointer capture that throws is ignored", () => {
    const env = createEnv();
    env.enable();
    const range = env.control().children[0];
    range.setPointerCapture = () => { throw new Error("no pointer"); };
    assert.doesNotThrow(() => range.dispatch("pointerdown", { pointerId: 1 }));
  });

  for (const type of ["click", "dblclick", "pointerdown", "mouseup", "touchstart"]) {
    it(`a ${type} on the control does not bubble to the page`, () => {
      const env = createEnv();
      env.enable();
      let stopped = false;
      env.control().dispatch(type, { stopPropagation() { stopped = true; } });
      assert.equal(stopped, true);
    });
  }
});

describe("findPlayerOverlay", () => {
  const placed = (overlay, adjust) => {
    const env = createEnv();
    if (adjust) adjust(env);
    env.parent.append(overlay);
    env.enable();
    return { env, overlay, inOverlay: overlay.querySelector(CONTROL) !== null };
  };

  it("an absolute group with the same size as the video", () => {
    assert.equal(placed(overlayOf()).inOverlay, true);
  });

  it("a group whose position is not absolute", () => {
    assert.equal(placed(overlayOf({ position: "relative" })).inOverlay, false);
  });

  it("a group with a different width", () => {
    assert.equal(placed(overlayOf({ rect: rectOf({ width: 100 }) })).inOverlay, false);
  });

  it("a group that is off by exactly four pixels on every side", () => {
    const rect = rectOf({ left: 4, top: 4, width: 636, height: 356 });
    assert.equal(placed(overlayOf({ rect: { ...rect, width: 644, height: 364 } })).inOverlay, true);
  });

  for (const [name, delta] of [["left", { left: 5 }], ["top", { top: 5 }], ["width", { width: 645 }], ["height", { height: 365 }]]) {
    it(`a group that is off by five pixels in ${name}`, () => {
      assert.equal(placed(overlayOf({ rect: rectOf(delta) })).inOverlay, false);
    });
  }

  it("a group without an aria-label", () => {
    const overlay = overlayOf();
    overlay.removeAttribute("aria-label");
    assert.equal(placed(overlay).inOverlay, false);
  });

  it("a group that holds another video", () => {
    const overlay = overlayOf();
    overlay.append(makeVideo());
    const { env } = placed(overlay);
    assert.equal(env.findPlayerOverlay(env.video), null);
  });

  it("a group that is itself a control", () => {
    const overlay = overlayOf();
    overlay.className = C.VIDEO_CONTROL_CLASS;
    const { env } = placed(overlay);
    assert.equal(env.parent.classList.contains(C.VIDEO_CONTROL_PARENT_CLASS), true);
  });

  it("a group that wraps the video itself", () => {
    const env = createEnv();
    const wrapper = overlayOf();
    const outer = new FakeElement("div");
    wrapper.append(env.video);
    outer.append(wrapper);
    env.document.body.append(outer);
    env.enable();
    assert.equal(wrapper.classList.contains(C.VIDEO_CONTROL_PARENT_CLASS), true);
  });

  it("a video with zero size", () => {
    const { env, overlay } = placed(overlayOf(), (e) => { e.video.rect = rectOf({ width: 0, height: 0 }); });
    assert.deepStrictEqual([overlay.children.length, env.control()], [0, null]);
  });

  it("an overlay found at the thirteenth ancestor", () => {
    const env = createEnv();
    const overlay = overlayOf();
    let top = env.parent;
    for (let depth = 0; depth < 13; depth++) {
      const wrapper = new FakeElement("div");
      wrapper.append(top);
      top = wrapper;
    }
    top.append(overlay);
    env.document.body.append(top);
    assert.equal(env.findPlayerOverlay(env.video), overlay);
  });

  it("an overlay at the fourteenth ancestor is out of reach", () => {
    const env = createEnv();
    const overlay = overlayOf();
    let top = env.parent;
    for (let depth = 0; depth < 14; depth++) {
      const wrapper = new FakeElement("div");
      wrapper.append(top);
      top = wrapper;
    }
    top.append(overlay);
    env.document.body.append(top);
    assert.equal(env.findPlayerOverlay(env.video), null);
  });

  it("an overlay that is a sibling of the parent under the body", () => {
    const env = createEnv();
    env.document.body.append(overlayOf());
    assert.equal(env.findPlayerOverlay(env.video), null);
  });
});

describe("onKeyDown", () => {
  const ready = (options) => {
    const env = createEnv(options);
    env.enable();
    return env;
  };

  it("a playing video is paused and the key is swallowed", () => {
    const env = ready();
    const event = env.key("keydown");
    assert.deepStrictEqual([env.video.paused, event.defaultPrevented, event.propagationStopped], [true, true, true]);
  });

  it("a paused video is played", () => {
    const env = ready();
    env.video.paused = true;
    env.key("keydown");
    assert.equal(env.video.playCalls, 1);
  });

  it("an ended video is played again", () => {
    const env = ready();
    env.video.ended = true;
    env.key("keydown");
    assert.equal(env.video.playCalls, 1);
  });

  it("a play that rejects is ignored", () => {
    const env = ready();
    env.video.paused = true;
    env.video.play = () => Promise.reject(new Error("blocked"));
    assert.doesNotThrow(() => env.key("keydown"));
  });

  it("a key identified only by its code", () => {
    const env = ready();
    env.key("keydown", { key: "Unidentified", code: "Space" });
    assert.equal(env.video.paused, true);
  });

  it("the legacy Spacebar key name", () => {
    const env = ready();
    env.key("keydown", { key: "Spacebar", code: "" });
    assert.equal(env.video.paused, true);
  });

  it("another key", () => {
    const env = ready();
    const event = env.key("keydown", { key: "Enter", code: "Enter" });
    assert.deepStrictEqual([env.video.paused, event.defaultPrevented], [false, false]);
  });

  for (const modifier of ["isComposing", "ctrlKey", "altKey", "metaKey"]) {
    it(`Space with ${modifier}`, () => {
      const env = ready();
      const event = env.key("keydown", { [modifier]: true });
      assert.deepStrictEqual([env.video.paused, event.defaultPrevented], [false, false]);
    });
  }

  it("a repeated Space is swallowed without toggling", () => {
    const env = ready();
    const event = env.key("keydown", { repeat: true });
    assert.deepStrictEqual([env.video.paused, event.defaultPrevented], [false, true]);
  });

  it("Space typed in a textarea", () => {
    const env = ready();
    const event = env.key("keydown", { target: new FakeElement("textarea") });
    assert.deepStrictEqual([env.video.paused, event.defaultPrevented], [false, false]);
  });

  it("Space typed in a contenteditable element", () => {
    const env = ready();
    const editable = tree("div", { contenteditable: "true" });
    const event = env.key("keydown", { target: editable });
    assert.equal(event.defaultPrevented, false);
  });

  it("Space on an element with contenteditable false", () => {
    const env = ready();
    const event = env.key("keydown", { target: tree("div", { contenteditable: "false" }) });
    assert.equal(event.defaultPrevented, true);
  });

  it("Space on the range of the control itself", () => {
    const env = ready();
    const event = env.key("keydown", { target: env.control().children[0] });
    assert.deepStrictEqual([env.video.paused, event.defaultPrevented], [true, true]);
  });

  it("Space with a target that is not an element", () => {
    const env = ready();
    env.key("keydown", { target: {} });
    assert.equal(env.video.paused, true);
  });

  it("Space while the feature is off", () => {
    const env = ready();
    env.disable();
    const event = env.key("keydown");
    assert.deepStrictEqual([env.video.paused, event.defaultPrevented], [false, false]);
  });

  it("Space with a post video blocked", () => {
    const env = createEnv();
    env.parent.localName = "article";
    env.enable({ blockVideos: true });
    const event = env.key("keydown");
    assert.deepStrictEqual([env.video.paused, event.defaultPrevented], [false, false]);
  });

  it("Space with the only video inside an aria-hidden ancestor", () => {
    const env = ready();
    env.parent.setAttribute("aria-hidden", "true");
    const event = env.key("keydown");
    assert.equal(event.defaultPrevented, false);
  });

  it("Space with the only video not displayed", () => {
    const env = ready();
    env.video.display = "none";
    const event = env.key("keydown");
    assert.equal(event.defaultPrevented, false);
  });

  it("Space with the only video outside the viewport", () => {
    const env = ready();
    env.video.rect = rectOf({ left: 2000, right: 2640 });
    const event = env.key("keydown");
    assert.equal(event.defaultPrevented, false);
  });

  it("Space with the video detached from the document", () => {
    const env = ready();
    env.video.remove();
    const event = env.key("keydown");
    assert.equal(event.defaultPrevented, false);
  });
});

describe("onKeyDown focus scope", () => {
  const ready = () => {
    const env = createEnv();
    env.enable();
    return env;
  };
  const handled = (env, target) => env.key("keydown", { target }).defaultPrevented;

  for (const [name, target] of [
    ["a button", () => tree("button")],
    ["a link with href", () => tree("a", { href: "/p/x" })],
    ["a div with role button", () => tree("div", { role: "button" })],
    ["a div with role menuitem", () => tree("div", { role: "menuitem" })],
    ["a div with tabindex 0", () => tree("div", { tabindex: "0" })],
    ["a span inside a button", () => tree("button", {}, [tree("span")]).children[0]],
  ]) {
    it(`Space on ${name} is left to the page`, () => {
      const env = ready();
      assert.deepStrictEqual([handled(env, target()), env.video.paused], [false, false]);
    });
  }

  it("Space on an anchor without href is handled", () => {
    assert.equal(handled(ready(), tree("a")), true);
  });

  it("Space on a div with tabindex -1 is handled", () => {
    assert.equal(handled(ready(), tree("div", { tabindex: "-1" })), true);
  });

  it("Space on the body is handled", () => {
    const env = ready();
    assert.equal(handled(env, env.document.body), true);
  });

  it("Space on the video itself is handled", () => {
    const env = ready();
    env.video.setAttribute("tabindex", "0");
    assert.equal(handled(env, env.video), true);
  });

  it("Space on a button that wraps the controlled video is handled", () => {
    const env = createEnv();
    const wrapper = tree("div", { role: "button" });
    env.parent.append(wrapper);
    wrapper.append(env.video);
    env.enable();
    assert.equal(handled(env, wrapper), true);
  });

  it("Space on a focusable player overlay holding the control is handled", () => {
    const env = createEnv();
    const overlay = overlayOf({});
    overlay.setAttribute("tabindex", "0");
    env.parent.append(overlay);
    env.enable();
    assert.equal(handled(env, overlay), true);
  });

  it("Space on a button inside the player overlay is left to the page", () => {
    const env = createEnv();
    const overlay = overlayOf({});
    const mute = tree("button");
    overlay.append(mute);
    env.parent.append(overlay);
    env.enable();
    assert.equal(handled(env, mute), false);
  });
});

describe("range keyboard", () => {
  const ready = () => {
    const env = createEnv();
    env.enable();
    return { env, range: env.control().children[0] };
  };
  const press = (range, key, extra = {}) => {
    const result = { defaultPrevented: false };
    range.dispatch("keydown", { key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false,
      preventDefault() { result.defaultPrevented = true; }, ...extra });
    return result;
  };

  it("ArrowRight seeks forward five seconds", () => {
    const { env, range } = ready();
    const event = press(range, "ArrowRight");
    assert.deepStrictEqual([env.video.currentTime, range.value, event.defaultPrevented], [15, "15", true]);
  });

  it("ArrowLeft seeks back five seconds", () => {
    const { env, range } = ready();
    press(range, "ArrowLeft");
    assert.equal(env.video.currentTime, 5);
  });

  it("Shift with an arrow seeks ten seconds", () => {
    const { env, range } = ready();
    press(range, "ArrowRight", { shiftKey: true });
    assert.equal(env.video.currentTime, 20);
  });

  it("an arrow near the start clamps at zero", () => {
    const { env, range } = ready();
    env.video.currentTime = 2;
    env.video.dispatch("timeupdate");
    press(range, "ArrowLeft");
    assert.equal(env.video.currentTime, 0);
  });

  it("an arrow near the end clamps at the duration", () => {
    const { env, range } = ready();
    env.video.currentTime = 118;
    env.video.dispatch("timeupdate");
    press(range, "ArrowRight");
    assert.equal(env.video.currentTime, 120);
  });

  it("an arrow with Ctrl is left alone", () => {
    const { env, range } = ready();
    const event = press(range, "ArrowRight", { ctrlKey: true });
    assert.deepStrictEqual([env.video.currentTime, event.defaultPrevented], [10, false]);
  });

  it("an arrow while the duration is unknown does not seek", () => {
    const { env, range } = ready();
    env.video.duration = NaN;
    press(range, "ArrowRight");
    assert.equal(env.video.currentTime, 10);
  });

  it("Home is left to the range", () => {
    const { env, range } = ready();
    const event = press(range, "Home");
    assert.deepStrictEqual([env.video.currentTime, event.defaultPrevented], [10, false]);
  });

  for (const type of ["keydown", "keyup"]) {
    for (const key of ["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]) {
      it(`${key} ${type} on the control does not bubble to the page`, () => {
        const { env } = ready();
        let stopped = false;
        env.control().dispatch(type, { key, stopPropagation() { stopped = true; } });
        assert.equal(stopped, true);
      });
    }
  }

  it("another key keeps bubbling", () => {
    const { env } = ready();
    let stopped = false;
    env.control().dispatch("keydown", { key: "Tab", stopPropagation() { stopped = true; } });
    assert.equal(stopped, false);
  });
});

describe("title, article allow and idle", () => {
  it("the control has a title with the Space hint", () => {
    const env = createEnv();
    env.enable();
    assert.equal(env.control().title, "Space: play / pause");
  });

  it("the title uses the localized hint", () => {
    const env = createEnv({ messages: (key) => `msg:${key}` });
    env.enable();
    assert.equal(env.control().title, "msg:instagramVideoControlsHint");
  });

  it("an article allowed by the user gets a control even with blockVideos ON", () => {
    const env = createEnv();
    env.parent.localName = "article";
    env.parent.classList.add(C.ARTICLE_ALLOW_CLASS);
    env.enable({ blockVideos: true });
    assert.notEqual(env.control(), null);
  });

  it("Space works on an allowed article with blockVideos ON", () => {
    const env = createEnv();
    env.parent.localName = "article";
    env.parent.classList.add(C.ARTICLE_ALLOW_CLASS);
    env.enable({ blockVideos: true });
    env.key("keydown");
    assert.equal(env.video.paused, true);
  });

  const IDLE = C.VIDEO_CONTROL_CLASS + "-idle";

  it("a playing video fades the control after the idle delay", () => {
    const env = createEnv();
    env.enable();
    assert.deepStrictEqual([[...env.timeouts.values()].map((timer) => timer.delay), env.control().classList.contains(IDLE)], [[2500], false]);
    env.fireTimeouts();
    assert.equal(env.control().classList.contains(IDLE), true);
  });

  it("a pause shows the control and starts no timer", () => {
    const env = createEnv();
    env.enable();
    env.fireTimeouts();
    env.video.paused = true;
    env.video.dispatch("pause");
    assert.deepStrictEqual([env.control().classList.contains(IDLE), env.timeouts.size], [false, 0]);
  });

  it("a paused video never fades", () => {
    const env = createEnv();
    env.video.paused = true;
    env.enable();
    assert.equal(env.timeouts.size, 0);
  });

  it("a pointer move over the container shows the control again", () => {
    const env = createEnv();
    env.enable();
    env.fireTimeouts();
    env.parent.dispatch("pointermove");
    assert.deepStrictEqual([env.control().classList.contains(IDLE), env.timeouts.size], [false, 1]);
  });

  it("focus inside the control shows it again", () => {
    const env = createEnv();
    env.enable();
    env.fireTimeouts();
    env.control().dispatch("focusin");
    assert.equal(env.control().classList.contains(IDLE), false);
  });

  it("dragging keeps the control shown", () => {
    const env = createEnv();
    env.enable();
    env.control().children[0].dispatch("pointerdown", { pointerId: 1 });
    assert.deepStrictEqual([env.control().classList.contains(IDLE), env.timeouts.size], [false, 0]);
  });

  it("disabling clears the idle timer and the container listeners", () => {
    const env = createEnv();
    env.enable();
    env.disable();
    assert.deepStrictEqual([env.timeouts.size, env.parent.listenerCount("pointermove")], [0, 0]);
  });
});

describe("onKeyUp", () => {
  it("the release of a Space that was swallowed", () => {
    const env = createEnv();
    env.enable();
    env.key("keydown");
    const event = env.key("keyup");
    assert.deepStrictEqual([event.defaultPrevented, event.propagationStopped], [true, true]);
  });

  it("the release of a Space that was not handled", () => {
    const env = createEnv();
    env.enable();
    env.key("keydown", { target: new FakeElement("textarea") });
    const event = env.key("keyup");
    assert.equal(event.defaultPrevented, false);
  });

  it("a second release after the first", () => {
    const env = createEnv();
    env.enable();
    env.key("keydown");
    env.key("keyup");
    const event = env.key("keyup");
    assert.equal(event.defaultPrevented, false);
  });

  it("the release of another key", () => {
    const env = createEnv();
    env.enable();
    env.key("keydown");
    const event = env.key("keyup", { key: "Enter", code: "Enter" });
    assert.equal(event.defaultPrevented, false);
  });
});

describe("start and stop", () => {
  it("enabling twice registers the key listeners once", () => {
    const env = createEnv();
    env.enable();
    env.enable();
    assert.deepStrictEqual([env.windowListeners.get("keydown").length, env.windowListeners.get("keyup").length], [1, 1]);
  });

  it("enabling starts the context check timer", () => {
    const env = createEnv();
    env.enable();
    assert.deepStrictEqual([...env.intervals.values()].map((timer) => timer.delay), [5000]);
  });

  it("disabling removes the listeners, the control, the parent class, the timer and the observer", () => {
    const env = createEnv();
    env.enable();
    env.disable();
    assert.deepStrictEqual(
      [env.windowListeners.get("keydown").length, env.windowListeners.get("keyup").length, env.control(),
        env.parent.classList.contains(C.VIDEO_CONTROL_PARENT_CLASS), env.intervals.size, env.observers[0].connected],
      [0, 0, null, false, 0, false],
    );
  });

  it("disabling removes a control placed in an overlay", () => {
    const env = createEnv();
    const overlay = overlayOf();
    env.parent.append(overlay);
    env.enable();
    env.disable();
    assert.equal(overlay.children.length, 0);
  });

  it("disabling before ever enabling does nothing", () => {
    const env = createEnv();
    assert.doesNotThrow(() => env.disable());
  });

  it("the context check timer stops everything after the context is lost", () => {
    const env = createEnv();
    env.enable();
    env.chrome.runtime.id = undefined;
    for (const timer of [...env.intervals.values()]) timer.callback();
    assert.deepStrictEqual([env.control(), env.windowListeners.get("keydown").length], [null, 0]);
  });

  it("the context check timer rescans while the context is alive", () => {
    const env = createEnv();
    env.enable();
    env.control().remove();
    for (const timer of [...env.intervals.values()]) timer.callback();
    env.flushFrame();
    assert.equal(env.controlsIn(env.parent).length, 1);
  });
});
