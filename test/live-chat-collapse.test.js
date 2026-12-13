"use strict";
// 押し下げ判定: 折りたたみ本体を本番ソースの該当区間だけ vm で動かしており、タイマー・observer の通知順が入力のため全テスト「残す」。
// Cases 対応表: 試行の間隔 [50, 200, 800]・数え直し・iframe load の 50 ms・二重 listener・observer の対象（document/frame/force/切替）・
// mutation の契機を、同名の describe が覆う（欠落 0）。タイマーは fake で実時間待ちなし。
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../src/content/search-fixer.js"), "utf8");

const createChatPage = () => {
  const classes = new Set();
  const frames = new Map();
  const timers = new Map();
  const timerDelays = [];
  const selectors = [];
  const observed = [];
  let nextId = 0;
  let clicks = 0;
  const frame = {
    collapsed: false,
    hasAttribute: () => frame.collapsed,
    querySelector: () => iframe,
  };
  // クリックすると YouTube と同じく frame が collapsed になるボタン（disabled のボタンは押しても何も起きない）。
  const makeButton = (extra = {}) => ({ disabled: false, ownerDocument: { defaultView: null }, textContent: "", closest: () => null,
    click() { if (this.disabled) return; clicks++; frame.collapsed = true; }, ...extra });
  const closeButton = makeButton();
  // 探索の入力。iframe 内のボタン・動画下のボタン・engagement panel を差し替えられる。
  const state = { idocButton: closeButton, buttons: [], panels: [] };
  const iframe = Object.assign(new EventTarget(), {
    contentDocument: { readyState: "complete", querySelector: (selector) => { selectors.push(selector); return state.idocButton; } },
  });
  const document = Object.assign(new EventTarget(), {
    readyState: "complete",
    documentElement: { classList: {
      add: (name) => classes.add(name), remove: (name) => classes.delete(name),
    } },
    querySelector: (selector) => selector.includes(" iframe") ? iframe : frame,
    querySelectorAll: (selector) => {
      selectors.push(selector);
      if (selector === "button") return state.buttons;
      return selector.includes("ytd-engagement-panel") ? state.panels : [];
    },
  });
  const context = vm.createContext({
    document, window: {}, chrome: { runtime: { id: "test" } },
    active: true, enabled: true, orphanCleanupRan: false, commentsRevealed: false,
    CLASS_PROCESSED: "cpa-sfx-processed",
    f: () => context.active && context.enabled && !context.orphanCleanupRan,
    isWatchPage: () => true,
    stopSubsSortLabelRepair() {}, removeCommentsToggle() {},
    MutationObserver: class {
      // vm 内のオブジェクトは prototype が異なるため、options は JSON でホスト側へ写して残す。
      observe(target, options) { observed.push({ target, options: JSON.parse(JSON.stringify(options)) }); }
      disconnect() {} takeRecords() { return []; }
    },
    requestAnimationFrame(callback) { frames.set(++nextId, callback); return nextId; },
    cancelAnimationFrame(id) { frames.delete(id); },
    setTimeout(callback, delay) { timers.set(++nextId, callback); timerDelays.push(delay); return nextId; },
    clearTimeout(id) { timers.delete(id); },
  });
  const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
  // 状態・イベント購読・折りたたみ本体を本番ソースから実行し、YouTube の通知順だけを再現する。
  vm.runInContext(section("  let liveChatObserver = null;", "  // 注入する <style>"), context);
  vm.runInContext(section("  function syncLiveChatCollapse()", "  let scanScheduled = false;"), context);
  vm.runInContext("function onSettingsChanged() { syncLiveChatCollapse(); }", context);
  vm.runInContext(section("  // ---------- ナビゲーション・初期化", "  function onSettingsChanged()"), context);

  const run = (code) => vm.runInContext(code, context);
  const flush = (queue) => {
    for (let steps = 0; queue.size; steps++) {
      if (steps >= 100) assert.fail("処理が有限回で止まる");
      const [id, callback] = queue.entries().next().value;
      queue.delete(id);
      callback();
    }
  };
  return { frame, iframe, context, run, state, makeButton, timerDelays, selectors, observed, frames, timers,
    emit: (type) => document.dispatchEvent(new Event(type)),
    // 先頭の rAF だけを 1 つ実行する（後続のフレームで起きることを分けて確かめる用）。
    stepFrame: () => { const [id, callback] = frames.entries().next().value; frames.delete(id); callback(); },
    flushFrames: () => flush(frames), flushTimers: () => flush(timers),
    get clicks() { return clicks; },
    get hidden() { return classes.has("__cpa-sfx-hide-live-chat-pre"); },
  };
};

// 遷移を 1 回進め、finish 後も旧動画の collapsed が残り旧 iframe の load 通知が遅れて届く状況を作る。
const navigateToNextVideo = (page) => {
  page.emit("yt-navigate-start");
  page.emit("yt-navigate-finish");
  page.iframe.dispatchEvent(new Event("load"));
  page.flushTimers();
  page.flushFrames();
};

// 初回のチャットを閉じた後の状態を作る。
const createClosedPage = () => {
  const page = createChatPage();
  page.run("syncLiveChatCollapse()");
  page.flushFrames();
  return page;
};

// 折りたたみを 1 回試す（rAF 1 回分）。
const attempt = (page) => {
  page.run("syncLiveChatCollapse()");
  page.flushFrames();
};
const panel = (targetId, button) => ({
  getAttribute: (name) => (name === "target-id" ? targetId : null),
  querySelector: () => button,
});

describe("close button の探索", () => {
  it("iframe 内のボタンを最優先で使う", () => {
    const page = createChatPage();
    const other = page.makeButton({ textContent: "パネルを閉じる" });
    page.state.buttons = [other];
    attempt(page);
    assert.equal(page.clicks, 1);
    assert.equal(page.state.idocButton.disabled, false);
  });

  it("iframe 内のボタンは日本語・英語・どちらでもない aria-label の順に探す", () => {
    const page = createChatPage();
    attempt(page);
    const selector = page.selectors[0];
    assert.deepEqual(selector.split(",").map((s) => s.trim()), [
      'yt-live-chat-header-renderer #close-button button[aria-label="閉じる"]',
      'yt-live-chat-header-renderer #close-button button[aria-label="Close"]',
      "yt-live-chat-header-renderer #close-button button",
    ]);
  });

  it("iframe 内のボタンが disabled なら使わず、動画下のボタンへ進む", () => {
    const page = createChatPage();
    page.state.idocButton = page.makeButton({ disabled: true });
    page.state.buttons = [page.makeButton({ textContent: "Close panel" })];
    attempt(page);
    assert.equal(page.clicks, 1);
  });

  it("iframe 内にボタンが無ければ動画下の「パネルを閉じる」を押す", () => {
    const page = createChatPage();
    page.state.idocButton = null;
    page.state.buttons = [page.makeButton({ textContent: "パネルを閉じる" })];
    attempt(page);
    assert.equal(page.clicks, 1);
  });

  it("動画下の Close panel は前後の空白を無視して押す", () => {
    const page = createChatPage();
    page.state.idocButton = null;
    page.state.buttons = [page.makeButton({ textContent: "  Close panel \n" })];
    attempt(page);
    assert.equal(page.clicks, 1);
  });

  it("動画下のボタンは disabled や別の文言を飛ばして、条件に合う最初の 1 つを押す", () => {
    const page = createChatPage();
    page.state.idocButton = null;
    page.state.buttons = [
      page.makeButton({ textContent: "パネルを閉じる", disabled: true }),
      page.makeButton({ textContent: "閉じる" }),
      page.makeButton({ textContent: "" }),
      page.makeButton({ textContent: "Close panel" }),
    ];
    attempt(page);
    assert.equal(page.clicks, 1);
  });

  it("contentDocument が読めなければ動画下のボタンへ進む", () => {
    const page = createChatPage();
    Object.defineProperty(page.iframe, "contentDocument", { get() { throw new Error("cross-origin"); } });
    page.state.buttons = [page.makeButton({ textContent: "Close panel" })];
    attempt(page);
    assert.equal(page.clicks, 1);
  });

  describe("engagement panel", () => {
    const withoutOthers = () => {
      const page = createChatPage();
      page.state.idocButton = null;
      return page;
    };

    it("展開中の panel だけを探す", () => {
      const page = withoutOthers();
      attempt(page);
      assert.deepEqual(page.selectors.filter((s) => s.includes("EXPANDED")),
        ['ytd-engagement-panel-section-list-renderer[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]']);
    });

    it("target-id が live-chat の panel の閉じるボタンを押す", () => {
      const page = withoutOthers();
      page.state.panels = [panel("engagement-panel-live-chat", page.makeButton())];
      attempt(page);
      assert.equal(page.clicks, 1);
    });

    it("target-id の live-chat は大文字小文字を区別しない", () => {
      const page = withoutOthers();
      page.state.panels = [panel("ENGAGEMENT-PANEL-LIVE-CHAT", page.makeButton())];
      attempt(page);
      assert.equal(page.clicks, 1);
    });

    it("live-chat でない panel は押さない", () => {
      const page = withoutOthers();
      page.state.panels = [panel("engagement-panel-comments", page.makeButton())];
      attempt(page);
      assert.equal(page.clicks, 0);
    });

    it("YouTube の「質問」(PAyouchat) panel は閉じない", () => {
      const page = withoutOthers();
      page.state.panels = [panel("PAyouchat", page.makeButton())];
      attempt(page);
      assert.equal(page.clicks, 0);
    });

    it("ライブチャット以外の panel 内の「パネルを閉じる」は押さない", () => {
      const page = withoutOthers();
      page.state.buttons = [page.makeButton({ textContent: "パネルを閉じる", closest: () => panel("PAyouchat", null) })];
      attempt(page);
      assert.equal(page.clicks, 0);
    });

    it("target-id が無い panel は押さない", () => {
      const page = withoutOthers();
      page.state.panels = [panel(null, page.makeButton())];
      attempt(page);
      assert.equal(page.clicks, 0);
    });

    it("閉じるボタンが disabled の panel は飛ばして次の panel を使う", () => {
      const page = withoutOthers();
      page.state.panels = [panel("live-chat-a", page.makeButton({ disabled: true })), panel("live-chat-b", page.makeButton())];
      attempt(page);
      assert.equal(page.clicks, 1);
    });

    it("閉じるボタンが disabled の panel だけなら何も押さない", () => {
      const page = withoutOthers();
      page.state.panels = [panel("engagement-panel-live-chat", page.makeButton({ disabled: true }))];
      attempt(page);
      assert.equal(page.clicks, 0);
    });

    it("閉じるボタンが無い panel は飛ばして次の panel を使う", () => {
      const page = withoutOthers();
      page.state.panels = [panel("live-chat-a", null), panel("live-chat-b", page.makeButton())];
      attempt(page);
      assert.equal(page.clicks, 1);
    });

    it("閉じるボタンは日本語・英語の aria-label の部分一致で探す", () => {
      const page = withoutOthers();
      const selectors = [];
      page.state.panels = [{ getAttribute: () => "live-chat", querySelector: (s) => { selectors.push(s); return null; } }];
      attempt(page);
      assert.deepEqual(selectors, ['button[aria-label*="閉じる"], button[aria-label*="Close"]']);
    });
  });
});

describe("ボタンの押し方", () => {
  const eventLog = () => {
    const log = [];
    class Pointer { constructor(type, init) { this.type = type; this.init = init; } }
    class Mouse { constructor(type, init) { this.type = type; this.init = init; } }
    const view = { PointerEvent: Pointer, MouseEvent: Mouse };
    return { log, view };
  };

  it("ボタンの window があれば pointerdown から click までを順に発火する", () => {
    const page = createChatPage();
    const { log, view } = eventLog();
    page.state.idocButton = page.makeButton({ ownerDocument: { defaultView: view },
      dispatchEvent: (ev) => { log.push(ev.type); }, click() { log.push("click"); } });
    attempt(page);
    assert.deepEqual(log, ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]);
  });

  it("イベントはバブルしてキャンセルでき、ボタン自身の window を view に持つ", () => {
    const page = createChatPage();
    const { view } = eventLog();
    const inits = [];
    page.state.idocButton = page.makeButton({ ownerDocument: { defaultView: view },
      dispatchEvent: (ev) => { inits.push(ev.init); }, click() {} });
    attempt(page);
    // vm 内で作られたオブジェクトは prototype が異なるため、ホスト側へ写してから比べる。
    assert.deepEqual({ ...inits[0] }, { bubbles: true, cancelable: true, view, button: 0 });
  });

  it("途中のイベント発火が例外でも click まで進む", () => {
    const page = createChatPage();
    const { view } = eventLog();
    let clicked = 0;
    page.state.idocButton = page.makeButton({ ownerDocument: { defaultView: view },
      dispatchEvent: () => { throw new Error("blocked"); }, click() { clicked++; } });
    attempt(page);
    assert.equal(clicked, 1);
  });

  it("window が取れないボタンは click だけを呼ぶ", () => {
    const page = createChatPage();
    attempt(page);
    assert.equal(page.clicks, 1);
  });
});

describe("close button が見つからないときの再試行", () => {
  const withoutButton = () => {
    const page = createChatPage();
    page.state.idocButton = null;
    page.iframe.contentDocument.readyState = "loading";
    return page;
  };

  it("50・200・800 ms の指数バックオフで 3 回だけ再試行する", () => {
    const page = withoutButton();
    attempt(page);
    page.flushTimers();
    assert.deepEqual(page.timerDelays, [50, 200, 800]);
  });

  it("再試行が尽きたら先制非表示を剥がす", () => {
    const page = withoutButton();
    attempt(page);
    assert.equal(page.hidden, true);
    page.flushTimers();
    assert.equal(page.hidden, false);
  });

  it("再試行の途中で close button が現れたら押して止める", () => {
    const page = withoutButton();
    attempt(page);
    page.state.idocButton = page.makeButton();
    page.flushTimers();
    assert.equal(page.clicks, 1);
    assert.deepEqual(page.timerDelays, [50]);
  });

  it("再試行の待ち中に機能が無効になったら、その再試行では何もしない", () => {
    const page = withoutButton();
    attempt(page);
    page.context.enabled = false;
    page.state.idocButton = page.makeButton();
    page.flushTimers();
    assert.equal(page.clicks, 0);
  });

  it("新しい mutation の契機で試行回数を 0 から数え直す", () => {
    const page = withoutButton();
    attempt(page);
    page.flushTimers();
    page.timerDelays.length = 0;
    page.run("scheduleLiveChatCollapse()");
    page.flushFrames();
    page.flushTimers();
    assert.deepEqual(page.timerDelays, [50, 200, 800]);
  });
});

describe("再試行の予約", () => {
  const withoutButton = () => {
    const page = createChatPage();
    page.state.idocButton = null;
    page.iframe.contentDocument.readyState = "loading";
    return page;
  };

  it("予約済みの再試行があれば二重に予約しない", () => {
    const page = withoutButton();
    page.run("scheduleLiveChatCollapseRetry(); scheduleLiveChatCollapseRetry()");
    assert.deepEqual(page.timerDelays, [50]);
  });

  it("成功経路に入ったら、待機中の再試行を取り消す", () => {
    const page = withoutButton();
    attempt(page);
    assert.equal(page.timers.size, 1);
    page.state.idocButton = page.makeButton();
    page.run("collapseLiveChatIfNeeded()");
    assert.equal(page.timers.size, 0);
  });

  it("機能が無効なら、待機中の再試行を取り消して何もしない", () => {
    const page = withoutButton();
    attempt(page);
    page.context.enabled = false;
    page.run("collapseLiveChatIfNeeded()");
    assert.equal(page.timers.size, 0);
  });

  it("再試行が尽きた後でも、iframe の load でバックオフを 0 番から数え直す", () => {
    const page = withoutButton();
    attempt(page);
    page.flushTimers();
    page.timerDelays.length = 0;
    page.run("attachLiveChatIframeLoadListener()");
    page.iframe.dispatchEvent(new Event("load"));
    page.flushTimers();
    assert.deepEqual(page.timerDelays, [50, 50, 200, 800]);
  });
});

describe("折りたたみの完了判定", () => {
  it("初めから折りたたまれていれば押さず、完了として先制非表示を剥がす", () => {
    const page = createChatPage();
    page.frame.collapsed = true;
    attempt(page);
    assert.deepEqual([page.clicks, page.context.window.__cpaLiveChatCollapseHandled, page.hidden], [0, true, false]);
  });

  it("押した直後は collapsed の反映を待ち、完了扱いにしない", () => {
    const page = createChatPage();
    page.run("syncLiveChatCollapse()");
    page.stepFrame();
    assert.deepEqual([page.clicks, page.context.window.__cpaLiveChatCollapseHandled, page.hidden], [1, undefined, true]);
  });

  it("反映を待つ間に再度呼ばれても、完了扱いにも再クリックにもならない", () => {
    const page = createChatPage();
    page.run("syncLiveChatCollapse()");
    page.stepFrame();
    page.run("collapseLiveChatIfNeeded()");
    assert.deepEqual([page.clicks, page.context.window.__cpaLiveChatCollapseHandled], [1, undefined]);
  });

  it("collapsed が反映されたら完了にして先制非表示を剥がす", () => {
    const page = createChatPage();
    attempt(page);
    page.flushFrames();
    assert.deepEqual([page.context.window.__cpaLiveChatCollapseHandled, page.hidden], [true, false]);
  });
});

describe("iframe の load", () => {
  it("iframe が load 済みなら、50 ms 後に折りたたみを試す", () => {
    const page = createChatPage();
    page.run("attachLiveChatIframeLoadListener()");
    assert.deepEqual(page.timerDelays, [50]);
  });

  it("load 前の iframe には待ちを入れない", () => {
    const page = createChatPage();
    page.iframe.contentDocument.readyState = "loading";
    page.run("attachLiveChatIframeLoadListener()");
    assert.deepEqual(page.timerDelays, []);
  });

  it("同じ iframe へ listener を二重に付けない", () => {
    const page = createChatPage();
    page.iframe.contentDocument.readyState = "loading";
    page.run("attachLiveChatIframeLoadListener(); attachLiveChatIframeLoadListener()");
    page.iframe.dispatchEvent(new Event("load"));
    assert.deepEqual(page.timerDelays, [50]);
  });

  it("load の通知から 50 ms 後に折りたたみを試す", () => {
    const page = createChatPage();
    page.iframe.contentDocument.readyState = "loading";
    page.run("attachLiveChatIframeLoadListener()");
    page.iframe.dispatchEvent(new Event("load"));
    assert.deepEqual(page.timerDelays, [50]);
    page.flushTimers();
    assert.equal(page.clicks, 1);
  });

  it("contentDocument が読めなくても例外にしない", () => {
    const page = createChatPage();
    Object.defineProperty(page.iframe, "contentDocument", { get() { throw new Error("cross-origin"); } });
    page.run("attachLiveChatIframeLoadListener()");
    assert.deepEqual(page.timerDelays, []);
  });
});

describe("mutation の契機", () => {
  const mutate = (page, mutations) => {
    page.run(`handleLiveChatMutations(${JSON.stringify(mutations)})`);
    return page.frames.size;
  };

  it("collapsed 属性の変化で次フレームの折りたたみを予約する", () => {
    assert.equal(mutate(createChatPage(), [{ type: "attributes", attributeName: "collapsed" }]), 1);
  });

  it("ノードの追加で次フレームの折りたたみを予約する", () => {
    assert.equal(mutate(createChatPage(), [{ type: "childList", addedNodes: { length: 1 } }]), 1);
  });

  it("ノードの削除だけでは予約しない", () => {
    assert.equal(mutate(createChatPage(), [{ type: "childList", addedNodes: { length: 0 } }]), 0);
  });

  it("collapsed 以外の属性の変化では予約しない", () => {
    assert.equal(mutate(createChatPage(), [{ type: "attributes", attributeName: "class" }]), 0);
  });

  it("関係のない mutation の後ろに関係する mutation があれば予約する", () => {
    assert.equal(mutate(createChatPage(), [
      { type: "attributes", attributeName: "class" },
      { type: "childList", addedNodes: { length: 2 } },
    ]), 1);
  });

  it("予約済みなら重ねて予約しない", () => {
    const page = createChatPage();
    page.run("scheduleLiveChatCollapse(); scheduleLiveChatCollapse()");
    assert.equal(page.frames.size, 1);
  });

  it("予約したフレームで iframe の load を購読する", () => {
    const page = createChatPage();
    page.iframe.contentDocument.readyState = "loading";
    page.run("scheduleLiveChatCollapse()");
    page.flushFrames();
    page.iframe.dispatchEvent(new Event("load"));
    assert.deepEqual(page.timerDelays, [50]);
  });

  it("予約したフレームで、現れた frame へ監視を切り替える", () => {
    const page = createChatPage();
    page.state.idocButton = null;
    const querySelector = page.context.document.querySelector;
    page.run("document.querySelector = () => null");
    page.run("syncLiveChatCollapse()");
    page.context.document.querySelector = querySelector;
    page.flushFrames();
    assert.equal(page.observed.at(-1).target, page.frame);
  });

  it("複数の mutation が来ても予約は 1 回だけ", () => {
    assert.equal(mutate(createChatPage(), [
      { type: "attributes", attributeName: "collapsed" },
      { type: "childList", addedNodes: { length: 2 } },
    ]), 1);
  });

  it("機能が OFF なら予約しない", () => {
    const page = createChatPage();
    page.context.enabled = false;
    assert.equal(mutate(page, [{ type: "attributes", attributeName: "collapsed" }]), 0);
  });

  it("watch ページ以外では予約しない", () => {
    const page = createChatPage();
    page.context.isWatchPage = () => false;
    assert.equal(mutate(page, [{ type: "attributes", attributeName: "collapsed" }]), 0);
  });

  it("拡張 context が失効していたら予約しない", () => {
    const page = createChatPage();
    page.run("chrome.runtime.id = undefined; cleanupAllSearchFixerStateForOrphan = () => {}");
    assert.equal(mutate(page, [{ type: "attributes", attributeName: "collapsed" }]), 0);
  });
});

describe("observer の観察対象", () => {
  it("frame が無い間は document の childList を監視する", () => {
    const page = createChatPage();
    page.run("document.querySelector = () => null");
    attempt(page);
    assert.deepEqual(page.observed.at(0).options, { childList: true, subtree: true });
  });

  it("同期の処理で監視を始め、次フレームを待たない", () => {
    const page = createChatPage();
    page.run("syncLiveChatCollapse()");
    assert.deepEqual(page.observed.map((o) => o.target), [page.frame]);
  });

  it("同じ対象への再 observe は省く", () => {
    const page = createChatPage();
    page.run("syncLiveChatCollapse()");
    page.run("reAttachLiveChatObserver()");
    assert.deepEqual(page.observed.map((o) => o.target), [page.frame]);
  });

  it("force を付ければ同じ対象でも observe し直す", () => {
    const page = createChatPage();
    page.run("syncLiveChatCollapse()");
    page.run("reAttachLiveChatObserver(true)");
    assert.deepEqual(page.observed.map((o) => o.target), [page.frame, page.frame]);
  });

  it("後から frame が現れたら document の監視から frame の監視へ切り替える", () => {
    const page = createChatPage();
    const querySelector = page.context.document.querySelector;
    page.run("document.querySelector = () => null");
    page.run("syncLiveChatCollapse()");
    page.context.document.querySelector = querySelector;
    page.run("reAttachLiveChatObserver()");
    assert.equal(page.observed.at(-1).target, page.frame);
  });

  it("frame が現れたら frame 配下の childList と collapsed 属性だけを監視する", () => {
    const page = createChatPage();
    attempt(page);
    assert.deepEqual(page.observed.at(-1), { target: page.frame,
      options: { childList: true, subtree: true, attributes: true, attributeFilter: ["collapsed"] } });
  });
});

describe("ライブチャットの折りたたみ", () => {
  describe("再生リストの遷移", () => {
    it("初回のチャットを公式操作で閉じ、先制非表示は残さない", () => {
      const page = createClosedPage();
      assert.equal(page.clicks, 1);
      assert.equal(page.hidden, false);
    });

    it("遷移前の折りたたみ状態を完了扱いせず、次の動画の反映まで先制非表示を維持する", () => {
      const page = createClosedPage();
      navigateToNextVideo(page);
      assert.equal(page.context.window.__cpaLiveChatCollapseHandled, false);
      assert.equal(page.hidden, true);
    });

    it("次の動画のチャットが現れたら閉じて、先制非表示を解く", () => {
      const page = createClosedPage();
      navigateToNextVideo(page);
      page.frame.collapsed = false;
      page.emit("yt-page-data-updated");
      page.flushFrames();
      assert.equal(page.clicks, 2);
      assert.equal(page.frame.collapsed, true);
      assert.equal(page.hidden, false);
    });

    it("同じ動画で手動再表示したチャットは閉じ直さない", () => {
      const page = createClosedPage();
      navigateToNextVideo(page);
      page.frame.collapsed = false;
      page.emit("yt-page-data-updated");
      page.flushFrames();
      page.frame.collapsed = false;
      page.emit("yt-page-data-updated");
      page.emit("yt-navigate-finish");
      page.iframe.dispatchEvent(new Event("load"));
      page.flushTimers();
      page.flushFrames();
      assert.equal(page.frame.collapsed, false);
      assert.equal(page.clicks, 2);
    });

    it("2 本目以降の動画でも同じく閉じる", () => {
      const page = createClosedPage();
      for (let next = 0; next < 2; next++) {
        navigateToNextVideo(page);
        page.frame.collapsed = false;
        page.emit("yt-page-data-updated");
        page.flushFrames();
        page.frame.collapsed = true;
      }
      assert.equal(page.clicks, 3);
    });
  });

  describe("遷移中に機能が無効になる", () => {
    for (const disabled of ["enabled", "active", "orphanCleanupRan"]) {
      it(`${disabled} で非表示を解除し、遅延通知から閉じ直さない`, () => {
        const page = createChatPage();
        page.emit("yt-navigate-start");
        page.context[disabled] = disabled === "orphanCleanupRan";
        page.run("syncLiveChatCollapse()");
        page.emit("yt-page-data-updated");
        page.emit("yt-navigate-finish");
        page.flushFrames();
        page.flushTimers();
        assert.equal(page.hidden, false);
        assert.equal(page.clicks, 0);
      });
    }
  });
});
