"use strict";
// popup.js の画面を組み立てる関数のうち、DOM を作って保存の操作を結び付けるもの
// （チャンネルブロック一覧の描画・YouTube プレーヤー詳細設定・Wikipedia の設定）を偽の DOM で確かめる。
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const G = require("./_load-actions");
const { loadPopupFunctions } = require("./_popup-source");
const { createPopupDocument } = require("./_popup-ui-env");

const K = G.StorageKeys;
const copy = (value) => JSON.parse(JSON.stringify(value));
const flush = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  const d = {};
  d.promise = new Promise((resolve, reject) => { d.resolve = resolve; d.reject = reject; });
  return d;
};
/** getMessage は「キー」か「キー(置換値,…)」を返す。 */
const getMessage = (key, subs) => (subs === undefined ? key : `${key}(${[].concat(subs).join(",")})`);
/** id で探す。getElementById は無い id を作ってしまうので、存在確認には使わない。 */
const find = (document, selector) => document.documentElement.querySelector(selector);

describe("the boxes owned by a video filter toggle", () => {
  for (const [key, boxChild] of [["ngWords", "#ngWordsInput"], ["channelBlocklist", "#blockedChannelsList"]]) {
    it(`sits right below the ${key} toggle`, () => {
      const document = createPopupDocument();
      const context = loadPopupFunctions(
        ["_buildCatList", "_buildFeatureRow", "_buildNgWordsEditor", "_buildBlockedChannelsManager", "i18n"],
        { document, chrome: { i18n: { getMessage } }, _buildFeatureMore: () => null },
      );
      const items = G.SearchFixer.FEATURES.filter((f) => f.category === "video_filter");
      const list = context._buildCatList({ id: "video_filter" }, items, new Map(), "p-", "feat_sf_");
      const at = list.children.findIndex((el) => el.querySelector(boxChild));
      assert.ok(list.children[at - 1]?.querySelector(`#p-${key}`));
    });
  }
});

describe("a feature toggle row", () => {
  const build = (messages) => {
    const document = createPopupDocument();
    const context = loadPopupFunctions(["_buildFeatureRow", "i18n"], {
      document, chrome: { i18n: { getMessage: (key) => messages[key] ?? "" } },
    });
    const inputs = new Map();
    const row = context._buildFeatureRow({ key: "demo" }, inputs, "p-", "feat_x_");
    return { row, input: inputs.get("demo"), find: (selector) => row.querySelector(selector) };
  };

  it("names the checkbox by the label only and describes it by the description", () => {
    const s = build({ feat_x_demo_label: "Name", feat_x_demo_desc: "Long description" });
    assert.deepEqual(
      [s.input.getAttribute("aria-labelledby"), s.find(".fr-name").id, s.input.getAttribute("aria-describedby"), s.find(".fr-desc").id],
      ["p-demo-name", "p-demo-name", "p-demo-desc", "p-demo-desc"],
    );
  });

  it("has no description link when the row has no description", () => {
    const s = build({ feat_x_demo_label: "Name" });
    assert.deepEqual([s.input.getAttribute("aria-labelledby"), s.input.getAttribute("aria-describedby"), s.find(".fr-desc")], ["p-demo-name", null, null]);
  });

  it("keeps the whole row as one clickable label", () => {
    assert.equal(build({ feat_x_demo_label: "Name" }).row.tagName, "LABEL");
  });
});

describe("feature dependency notes", () => {
  const setup = () => {
    const document = createPopupDocument();
    const context = loadPopupFunctions(["_buildFeatureRow", "_buildFeatureDependencyNotes", "_updateFeatureDependencies", "i18n"], {
      document, chrome: { i18n: { getMessage: (key, subs) => (subs === undefined ? key : `${key}(${subs})`) } },
    });
    const inputs = new Map();
    for (const key of ["parent", "child"]) document.body.append(context._buildFeatureRow({ key }, inputs, "t-", "feat_t_"));
    const deps = [{ parent: "parent", children: ["child"] }];
    const notes = new Map();
    context._buildFeatureDependencyNotes(deps, inputs, notes, "feat_t_", "t-");
    return { inputs, notes, update: () => context._updateFeatureDependencies(deps, inputs, notes) };
  };

  it("disables the child and adds the note to its description while the parent is on", () => {
    const s = setup();
    s.inputs.get("parent").checked = true;
    s.update();
    const child = s.inputs.get("child");
    assert.deepEqual(
      [child.disabled, s.notes.get("child").hidden, child.getAttribute("aria-describedby"), s.notes.get("child").textContent],
      [true, false, "t-child-desc t-child-dep", "featureIncludedIn(feat_t_parent_label)"],
    );
  });

  it("restores the child and its description link when the parent is off", () => {
    const s = setup();
    s.inputs.get("parent").checked = true;
    s.update();
    s.inputs.get("parent").checked = false;
    s.update();
    const child = s.inputs.get("child");
    assert.deepEqual([child.disabled, s.notes.get("child").hidden, child.getAttribute("aria-describedby")], [false, true, "t-child-desc"]);
  });
});

describe("the NG word editor", () => {
  const setup = ({ save = async () => {} } = {}) => {
    const document = createPopupDocument();
    const saved = [];
    const context = loadPopupFunctions(
      ["_buildNgWordsEditor", "checkNgWords", "refreshNgWordsEditor", "applyStoredNgWords", "saveNgWords", "i18n"],
      {
        document, StorageKeys: K, SearchFixer: G.SearchFixer, chrome: { i18n: { getMessage } },
        savedNgWords: [], ngWordsBaseText: "", ngWordsRevision: 0, ngWordsSaving: false,
        savePopupStorage: async (data) => { saved.push(copy(data)); await save(); },
        logStorageError: () => () => {},
      },
    );
    const root = document.createElement("div");
    context._buildNgWordsEditor(root);
    // 偽の getElementById は自分で作った要素しか返さないので、組み立てた要素を引けるようにする
    const byId = (id) => root.querySelector(`#${id}`);
    document.getElementById = byId;
    const input = byId("ngWordsInput");
    input.value = "";
    const type = (value) => { input.value = value; input.dispatch("input"); };
    return {
      document, context, saved, input, type,
      button: byId("ngWordsSave"), status: byId("ngWordsStatus"), count: byId("ngWordsCount"),
    };
  };

  it("counts unique trimmed lines and enables save only for a change", () => {
    const s = setup();
    s.context.applyStoredNgWords(["APEX"]);
    const before = [s.input.value, s.button.disabled];
    s.type(" APEX \n\n/valo(rant)?/\nAPEX");
    assert.deepEqual([before, s.count.textContent, s.button.disabled], [["APEX", true], "sfNgWordsCount(2,1)", false]);
  });

  it("blocks save and names the reason", () => {
    const s = setup();
    const cases = [
      ["ok\n/(/", "sfNgWordsErrInvalid(2)"],
      ["/(a+)+/", "sfNgWordsErrUnsafe(1)"],
      [`\n${"a".repeat(201)}`, "sfNgWordsErrTooLong(2)"],
      [Array.from({ length: 301 }, (_, i) => `w${i}`).join("\n"), "sfNgWordsErrTooMany(300)"],
      [Array.from({ length: 40 }, (_, i) => `${i}${"あ".repeat(60)}`).join("\n"), "sfNgWordsErrBytes"],
    ];
    for (const [text, message] of cases) {
      s.type(text);
      assert.deepEqual([s.status.textContent, s.button.disabled], [message, true]);
    }
  });

  it("a stored change keeps unsaved input", () => {
    const s = setup();
    s.context.applyStoredNgWords(["APEX"]);
    s.type("APEX\nAPEX");
    s.context.applyStoredNgWords(["Splatoon"]);
    assert.deepEqual([s.input.value, s.button.disabled], ["APEX\nAPEX", false]);
  });

  it("a double click saves once", async () => {
    const gate = deferred();
    const s = setup({ save: () => gate.promise });
    s.type(" APEX \n\nVALORANT");
    const first = s.context.saveNgWords();
    const second = s.context.saveNgWords();
    gate.resolve();
    await Promise.all([first, second]);
    assert.deepEqual([s.saved, s.status.textContent, s.button.disabled],
      [[{ [K.SEARCH_FIXER_NG_WORDS]: ["APEX", "VALORANT"] }], "sfNgWordsSaved", true]);
  });

  it("a failed save keeps the input and allows a retry", async () => {
    const s = setup({ save: async () => { throw new Error("down"); } });
    s.type("APEX");
    await s.context.saveNgWords();
    assert.deepEqual([s.input.value, s.status.textContent, s.button.disabled], ["APEX", "applyError", false]);
  });
});

describe("renderBlockedChannels", () => {
  const A = { key: "@a", name: "Channel A" };
  const B = { key: "@b", name: "Channel B" };
  const C = { key: "@c", name: "Channel C" };

  const setup = ({ channels = [], missingIds = [] } = {}) => {
    const document = createPopupDocument({ missingIds });
    const removed = [];
    const context = loadPopupFunctions(["renderBlockedChannels", "i18n"], {
      document, blockedChannels: channels, chrome: { i18n: { getMessage } },
      removeBlockedChannel: (key) => removed.push(key),
    });
    const list = find(document, "#blockedChannelsList") ?? document.getElementById("blockedChannelsList");
    const count = find(document, "#blockedChannelsCount") ?? document.getElementById("blockedChannelsCount");
    const rows = () => list.querySelectorAll(".blocked-row");
    const buttons = () => list.querySelectorAll(".blocked-remove");
    return { document, context, removed, list, count, rows, buttons };
  };

  it("a page without the list element", () => {
    const s = setup({ channels: [A], missingIds: ["blockedChannelsList"] });
    assert.doesNotThrow(() => s.context.renderBlockedChannels());
  });

  it("a page without the count element", () => {
    const s = setup({ channels: [A], missingIds: ["blockedChannelsCount"] });
    s.list.textContent = "keep";
    s.context.renderBlockedChannels();
    assert.equal(s.list.textContent, "keep");
  });

  it("no blocked channels", () => {
    const s = setup();
    s.context.renderBlockedChannels();
    assert.deepEqual([s.count.textContent, s.list.children.map((c) => [c.className, c.textContent])], ["", [["blocked-empty", "sfBlockedChannelsEmpty"]]]);
  });

  it("two blocked channels", () => {
    const s = setup({ channels: [A, B] });
    s.context.renderBlockedChannels();
    assert.deepEqual(
      [s.count.textContent, s.rows().map((row) => [row.querySelector(".blocked-name").textContent, row.querySelector(".blocked-name").title])],
      ["2", [["Channel A", "@a"], ["Channel B", "@b"]]],
    );
  });

  it("the remove button of a row", () => {
    const s = setup({ channels: [A] });
    s.context.renderBlockedChannels();
    const button = s.buttons()[0];
    assert.deepEqual([button.textContent, button.getAttribute("aria-label")], ["sfBlockedChannelRemove", "sfBlockedChannelRemove: Channel A"]);
  });

  it("clicking a remove button", () => {
    const s = setup({ channels: [A, B] });
    s.context.renderBlockedChannels();
    s.buttons()[1].dispatch("click");
    assert.deepEqual(s.removed, ["@b"]);
  });

  it("a list drawn again replaces the old rows", () => {
    const s = setup({ channels: [A, B] });
    s.context.renderBlockedChannels();
    s.context.blockedChannels = [C];
    s.context.renderBlockedChannels();
    assert.deepEqual([s.count.textContent, s.rows().length], ["1", 1]);
  });

  describe("the keyboard focus on a remove button", () => {
    const focusSecondThenRedraw = (next) => {
      const s = setup({ channels: [A, B, C] });
      s.context.renderBlockedChannels();
      s.buttons()[1].focus();
      s.context.blockedChannels = next;
      s.context.renderBlockedChannels();
      return s;
    };
    const focusedKey = (s) => s.document.activeElement?.closest(".blocked-row").querySelector(".blocked-name").title;

    it("the focused channel is still listed", () => {
      const s = focusSecondThenRedraw([C, B]);
      assert.equal(focusedKey(s), "@b");
    });

    it("the focused channel was removed from the middle", () => {
      const s = focusSecondThenRedraw([A, C]);
      assert.equal(focusedKey(s), "@c");
    });

    it("the focused channel was removed from the end of a shorter list", () => {
      const s = focusSecondThenRedraw([A]);
      assert.equal(focusedKey(s), "@a");
    });

    /** 除外一覧を、開閉見出しのボタンが制御する群（.cat-list）の中へ置く。 */
    const placeInGroup = (s) => {
      const head = s.document.createElement("button");
      head.className = "cat-head cat-head--toggle";
      const group = s.document.createElement("div");
      group.className = "cat-list";
      group.id = "catlist-youtube-video_filter";
      head.setAttribute("aria-controls", group.id);
      const categories = s.document.createElement("div");
      categories.id = "featureCategories";
      group.append(s.list);
      categories.append(head, group);
      s.document.body.append(categories);
      return head;
    };

    it("the last channel was removed", () => {
      const s = setup({ channels: [A] });
      const head = placeInGroup(s);
      s.context.renderBlockedChannels();
      s.buttons()[0].focus();
      s.context.blockedChannels = [];
      s.context.renderBlockedChannels();
      assert.equal(s.document.activeElement, head);
    });

    it("the list became empty while the focus is elsewhere", () => {
      const s = setup({ channels: [A] });
      placeInGroup(s);
      s.context.renderBlockedChannels();
      s.context.blockedChannels = [];
      s.context.renderBlockedChannels();
      assert.equal(s.document.activeElement, null);
    });

    it("the focus is elsewhere", () => {
      const s = setup({ channels: [A, B] });
      s.context.renderBlockedChannels();
      s.context.blockedChannels = [A];
      s.context.renderBlockedChannels();
      assert.equal(s.document.activeElement, null);
    });
  });
});

describe("buildPlayerSettings", () => {
  const settingsOf = (patch) => G.SearchFixer.PLAYER_CONTROLS.normalizeSettings(patch);

  /**
   * 機能トグルの行（liveLatency・playerVolume）を載せた画面で詳細設定を組み立てる。
   * send は APPLY_YOUTUBE_PLAYER_SETTINGS への応答を決める。
   */
  const setup = ({ saved, generation = "gen-1", toggles = ["liveLatency", "playerVolume"], send = async () => ({ ok: true }) } = {}) => {
    const document = createPopupDocument();
    const featureInputs = new Map();
    for (const feature of toggles) {
      const row = document.createElement("label");
      row.className = "feature-row";
      const input = document.createElement("input");
      row.append(input);
      document.body.append(row);
      featureInputs.set(feature, input);
    }
    const messages = [];
    const listeners = [];
    const context = loadPopupFunctions(["buildPlayerSettings", "i18n"], {
      document, featureInputs, StorageKeys: K, SearchFixer: G.SearchFixer,
      chrome: {
        i18n: { getMessage },
        runtime: { sendMessage: async (message) => { messages.push(copy(message)); return send(message, messages.length); } },
        storage: { onChanged: { addListener: (fn) => listeners.push(fn) } },
      },
    });
    const stored = { ...(generation ? { [K.SETTINGS_SYNC_APPLIED]: generation } : {}), ...(saved ? { [K.YOUTUBE_PLAYER_SETTINGS]: saved } : {}) };
    context.buildPlayerSettings(stored);
    const detailsAfter = (feature) => document.documentElement.querySelectorAll("details")[toggles.indexOf(feature)] ?? null;
    const rowsOf = (feature) => detailsAfter(feature).querySelectorAll("label.player-settings-row");
    const control = (feature, key) => rowsOf(feature).find((row) => row.children[0].textContent === `yp_${key}`).children[1];
    const status = () => document.documentElement.querySelector("p[role=status]");
    const notify = (changes, area = "local") => listeners.forEach((fn) => fn(changes, area));
    return { document, messages, context, detailsAfter, rowsOf, control, status, notify, featureInputs };
  };

  it("no feature toggle rows", () => {
    const s = setup({ toggles: [] });
    assert.deepEqual([s.document.documentElement.querySelectorAll("details").length, s.status()], [0, null]);
  });

  it("only the latency toggle row", () => {
    const s = setup({ toggles: ["liveLatency"] });
    assert.deepEqual([s.document.documentElement.querySelectorAll("details").length, s.rowsOf("liveLatency").length, s.status()], [1, 12, null]);
  });

  it("the details block of the latency group", () => {
    const s = setup();
    const details = s.detailsAfter("liveLatency");
    assert.deepEqual(
      [details.className, details.children[0].textContent, details.children[1].textContent, s.rowsOf("liveLatency").map((row) => row.children[0].textContent).slice(0, 3)],
      ["player-settings", "yp_details", "yp_latencyNote", ["yp_enabled", "yp_playbackRate", "yp_showPlaybackRate"]],
    );
  });

  it("the details block of the volume group skips the list values", () => {
    const s = setup();
    assert.deepEqual(
      [s.detailsAfter("playerVolume").children[1].textContent, s.rowsOf("playerVolume").map((row) => row.children[0].textContent)],
      ["yp_buttonNote", ["yp_hideSlider", "yp_hideVolumeIcon"]],
    );
  });

  it("the status line follows the volume toggle row", () => {
    const s = setup();
    const row = s.featureInputs.get("playerVolume").closest(".feature-row");
    assert.equal(row.parentElement.children[row.parentElement.children.indexOf(row) + 1], s.status());
  });

  it("a yes-or-no setting becomes a checkbox", () => {
    const s = setup({ saved: { latency: { showLatency: true } } });
    const input = s.control("liveLatency", "showLatency");
    assert.deepEqual([input.tagName, input.type, input.checked], ["INPUT", "checkbox", true]);
  });

  it("a number setting becomes a required select with its choices", () => {
    const s = setup();
    const select = s.control("liveLatency", "playbackRate");
    assert.deepEqual([select.tagName, select.required, select.options.map((o) => o.value), select.value], ["SELECT", true, ["1.05", "1.1", "1.15", "1.2", "1.25", "1.3", "1.5", "1.75", "2"], "1.1"]);
  });

  it("a saved number outside the choices stays selectable", () => {
    const s = setup({ saved: { latency: { smoothThreshold: 7 } } });
    const select = s.control("liveLatency", "smoothThreshold");
    assert.deepEqual([select.options.at(-1).value, select.options.at(-1).textContent, select.value], ["7", "7", "7"]);
  });

  it("a saved playback rate outside the choices is shown with an x", () => {
    const s = setup({ saved: { latency: { playbackRate: 1.35 } } });
    const select = s.control("liveLatency", "playbackRate");
    assert.deepEqual([select.options.at(-1).textContent, select.value], ["1.35x", "1.35"]);
  });

  describe("changing a setting", () => {
    it("a checkbox turned on", async () => {
      const s = setup();
      const input = s.control("liveLatency", "showLatency");
      input.checked = true;
      input.dispatch("change");
      await flush();
      assert.deepEqual(s.messages, [{ action: "APPLY_YOUTUBE_PLAYER_SETTINGS", data: { latency: { showLatency: true } }, syncGeneration: "gen-1" }]);
    });

    it("storage without a sync generation", async () => {
      const s = setup({ generation: null });
      const input = s.control("playerVolume", "hideSlider");
      input.checked = true;
      input.dispatch("change");
      await flush();
      assert.deepEqual(s.messages, [{ action: "APPLY_YOUTUBE_PLAYER_SETTINGS", data: { volume: { hideSlider: true } }, syncGeneration: null }]);
    });

    it("a select sends its value as a number", async () => {
      const s = setup();
      const select = s.control("liveLatency", "playbackRate");
      select.value = "1.5";
      select.dispatch("change");
      await flush();
      assert.deepEqual(s.messages.map((m) => m.data), [{ latency: { playbackRate: 1.5 } }]);
    });

    it("an invalid value is reported and put back", async () => {
      const s = setup();
      const select = s.control("liveLatency", "playbackRate");
      select.value = "1.5";
      select.valid = false;
      select.dispatch("change");
      await flush();
      assert.deepEqual([s.messages, select.reported, select.value], [[], 1, "1.1"]);
    });

    it("a saved change keeps the new value", async () => {
      const s = setup();
      const select = s.control("liveLatency", "playbackRate");
      select.value = "1.5";
      select.dispatch("change");
      await flush();
      assert.deepEqual([select.value, s.status().textContent], ["1.5", ""]);
    });

    it("a refused save puts the old value back and shows an error", async () => {
      const s = setup({ send: async () => ({ ok: false }) });
      const select = s.control("liveLatency", "playbackRate");
      select.value = "1.5";
      select.dispatch("change");
      await flush();
      assert.deepEqual([select.value, s.status().textContent], ["1.1", "applyError"]);
    });

    it("a save that throws shows an error", async () => {
      const s = setup({ send: async () => { throw new Error("gone"); } });
      const input = s.control("liveLatency", "showLatency");
      input.checked = true;
      input.dispatch("change");
      await flush();
      assert.deepEqual([input.checked, s.status().textContent], [false, "applyError"]);
    });

    it("a later save of the same input clears the error", async () => {
      const replies = [{ ok: false }, { ok: true }];
      const s = setup({ send: async () => replies.shift() });
      const input = s.control("liveLatency", "showLatency");
      input.checked = true;
      input.dispatch("change");
      await flush();
      input.checked = true;
      input.dispatch("change");
      await flush();
      assert.deepEqual([s.status().textContent, input.checked], ["", true]);
    });

    it("a save of another input does not hide an earlier error", async () => {
      const replies = [{ ok: false }, { ok: true }];
      const s = setup({ send: async () => replies.shift() });
      const first = s.control("liveLatency", "showLatency");
      const second = s.control("liveLatency", "showHealth");
      first.checked = true;
      first.dispatch("change");
      await flush();
      second.checked = true;
      second.dispatch("change");
      await flush();
      assert.deepEqual([s.status().textContent, second.checked], ["applyError", true]);
    });

    it("an older reply of the same input arriving late is not applied", async () => {
      const first = deferred();
      const second = deferred();
      const replies = [first, second];
      const s = setup({ send: () => replies.shift().promise });
      const select = s.control("liveLatency", "playbackRate");
      select.value = "1.2";
      select.dispatch("change");
      select.value = "1.5";
      select.dispatch("change");
      second.resolve({ ok: true });
      await flush();
      first.resolve({ ok: true });
      await flush();
      assert.equal(select.value, "1.5");
    });

    it("an older failure of the same input arriving late is not shown", async () => {
      const first = deferred();
      const second = deferred();
      const replies = [first, second];
      const s = setup({ send: () => replies.shift().promise });
      const select = s.control("liveLatency", "playbackRate");
      select.value = "1.2";
      select.dispatch("change");
      select.value = "1.5";
      select.dispatch("change");
      second.resolve({ ok: true });
      await flush();
      first.resolve({ ok: false });
      await flush();
      assert.equal(s.status().textContent, "");
    });

    it("a reply that arrives after another window changed the settings", async () => {
      const pending = deferred();
      const s = setup({ send: () => pending.promise });
      const select = s.control("liveLatency", "playbackRate");
      select.value = "1.5";
      select.dispatch("change");
      s.notify({ [K.YOUTUBE_PLAYER_SETTINGS]: { newValue: settingsOf({ latency: { playbackRate: 1.3 } }) } });
      pending.resolve({ ok: true });
      await flush();
      assert.equal(select.value, "1.3");
    });
  });

  describe("a storage change", () => {
    it("the player settings saved elsewhere", () => {
      const s = setup();
      s.notify({ [K.YOUTUBE_PLAYER_SETTINGS]: { newValue: settingsOf({ latency: { showLatency: true, playbackRate: 1.3 } }) } });
      assert.deepEqual([s.control("liveLatency", "showLatency").checked, s.control("liveLatency", "playbackRate").value], [true, "1.3"]);
    });

    it("a change in another storage area", () => {
      const s = setup();
      s.notify({ [K.YOUTUBE_PLAYER_SETTINGS]: { newValue: settingsOf({ latency: { showLatency: true } }) } }, "sync");
      assert.equal(s.control("liveLatency", "showLatency").checked, false);
    });

    it("an unrelated key does not redraw the inputs", () => {
      const s = setup();
      s.control("liveLatency", "showLatency").checked = true;
      s.notify({ somethingElse: { newValue: 1 } });
      assert.equal(s.control("liveLatency", "showLatency").checked, true);
    });
  });
});

describe("buildWikipediaSettings", () => {
  const FONT_KEYS = G.WikipediaReader.FONTS.map(({ key }) => key);

  const setup = (saved = {}) => {
    const document = createPopupDocument();
    const calls = { apply: [], invalidated: [] };
    const context = loadPopupFunctions(["buildWikipediaSettings", "_buildFeatureRow", "i18n"], {
      document, StorageKeys: K, WikipediaReader: G.WikipediaReader, chrome: { i18n: { getMessage } },
      wikipediaAppearanceSetters: new Map(),
      apply: (patch) => calls.apply.push(copy(patch)),
      invalidateSettingOperation: (...args) => calls.invalidated.push(args),
    });
    context.buildWikipediaSettings(saved);
    const q = (selector) => find(document, selector);
    return { document, calls, context, q, toggle: q("#wikipediaToggle"), options: q("#wikipediaOptions") };
  };
  const setter = (s, key) => s.context.wikipediaAppearanceSetters.get(key);

  describe("the master switch", () => {
    it("saved as on", () => {
      const s = setup({ [K.WIKIPEDIA_ENABLED]: true });
      assert.deepEqual([s.toggle.checked, s.options.disabled], [true, false]);
    });

    it("never saved", () => {
      const s = setup();
      assert.deepEqual([s.toggle.checked, s.options.disabled], [false, true]);
    });

    it("saved as something that is not a boolean", () => {
      const s = setup({ [K.WIKIPEDIA_ENABLED]: "yes" });
      assert.deepEqual([s.toggle.checked, s.options.disabled], [false, true]);
    });

    it("turned on", () => {
      const s = setup();
      s.toggle.checked = true;
      s.toggle.dispatch("change");
      assert.deepEqual([s.options.disabled, s.calls.apply], [false, [{ wikipediaEnabled: true }]]);
    });

    it("turned off", () => {
      const s = setup({ [K.WIKIPEDIA_ENABLED]: true });
      s.toggle.checked = false;
      s.toggle.dispatch("change");
      assert.deepEqual([s.options.disabled, s.calls.apply], [true, [{ wikipediaEnabled: false }]]);
    });
  });

  describe("the feature switches", () => {
    it("one row per feature, with the saved state", () => {
      const s = setup({ [K.WIKIPEDIA_FEATURES]: { hideAppearance: true, readableLayout: false } });
      const inputs = G.WikipediaReader.FEATURES.map(({ key }) => s.q(`#wikipedia-feature-${key}`));
      assert.deepEqual(inputs.map((input) => input.checked), [false, true, true, true, true, false]);
    });

    it("turning a feature off", () => {
      const s = setup();
      const input = s.q("#wikipedia-feature-readableLayout");
      input.checked = false;
      input.dispatch("change");
      assert.deepEqual(s.calls.apply, [{ wikipediaFeatures: { readableLayout: false } }]);
    });

    it("turning a feature on", () => {
      const s = setup();
      const input = s.q("#wikipedia-feature-hideAppearance");
      input.checked = true;
      input.dispatch("change");
      assert.deepEqual(s.calls.apply, [{ wikipediaFeatures: { hideAppearance: true } }]);
    });
  });

  describe("the appearance groups", () => {
    it("three groups with their titles", () => {
      const s = setup();
      const groups = s.q("#wikipediaAppearance").children;
      assert.deepEqual(groups.map((g) => [g.className, g.children[0].textContent, g.querySelectorAll(".wikipedia-option").length]), [
        ["wikipedia-group", "wikipedia_group_typography", 4],
        ["wikipedia-group", "wikipedia_group_layout", 3],
        ["wikipedia-group", "wikipedia_group_display", 1],
      ]);
    });
  });

  describe("a choice shown as radio buttons", () => {
    it("the group around the radio buttons", () => {
      const s = setup();
      const controls = s.q("#wikipedia-linkStyle");
      assert.deepEqual(
        [controls.getAttribute("role"), controls.getAttribute("aria-labelledby"), s.q("#wikipedia-label-linkStyle").textContent, controls.querySelectorAll("input").map((r) => r.value)],
        ["radiogroup", "wikipedia-label-linkStyle", "wikipedia_linkStyle", ["underline", "color"]],
      );
    });

    it("the saved value is selected", () => {
      const s = setup({ [K.WIKIPEDIA_APPEARANCE]: { articleStyle: "text" } });
      assert.deepEqual(s.q("#wikipedia-articleStyle").querySelectorAll("input").map((r) => r.checked), [false, false, true]);
    });

    it("the explanation is linked to the group", () => {
      const s = setup();
      const note = s.q("#wikipedia-note-articleStyle");
      assert.deepEqual([note.textContent, s.q("#wikipedia-articleStyle").getAttribute("aria-describedby")], ["wikipedia_articleStyle_desc", "wikipedia-note-articleStyle"]);
    });

    it("choosing a radio button", () => {
      const s = setup();
      const radio = s.q("#wikipedia-linkStyle").querySelectorAll("input")[0];
      radio.checked = true;
      radio.dispatch("change");
      assert.deepEqual(s.calls.apply, [{ wikipediaAppearance: { linkStyle: "underline" } }]);
    });

    it("a radio button that was unchecked", () => {
      const s = setup();
      const radio = s.q("#wikipedia-linkStyle").querySelectorAll("input")[0];
      radio.checked = false;
      radio.dispatch("change");
      assert.deepEqual(s.calls.apply, []);
    });

    it("the setter selects the matching radio button", () => {
      const s = setup();
      setter(s, "linkStyle")("underline");
      assert.deepEqual(s.q("#wikipedia-linkStyle").querySelectorAll("input").map((r) => r.checked), [true, false]);
    });
  });

  describe("the article width", () => {
    const state = (s) => [s.q("#wikipedia-contentWidth").disabled, s.q("#wikipedia-note-contentWidth").textContent];

    const off = { [K.WIKIPEDIA_FEATURES]: { readableLayout: false, narrowContent: false } };

    it("is disabled with a reason while neither layout nor keep-width is on", () => {
      const s = setup(off);
      assert.deepEqual(state(s), [true, "wikipedia_contentWidth_off"]);
    });

    it("becomes usable and explains the fixed width when keep-width is turned on", () => {
      const s = setup(off);
      const input = s.q("#wikipedia-feature-narrowContent");
      input.checked = true;
      input.dispatch("change");
      assert.deepEqual(state(s), [false, "wikipedia_contentWidth_fixed"]);
    });
  });

  describe("a number shown as a slider", () => {
    it("the range and the saved value", () => {
      const s = setup({ [K.WIKIPEDIA_APPEARANCE]: { fontSize: 20 } });
      const input = s.q("#wikipedia-fontSize");
      assert.deepEqual([input.type, input.min, input.max, input.step, input.value], ["range", "14", "24", "1", "20"]);
    });

    it("the value text in pixels", () => {
      const s = setup({ [K.WIKIPEDIA_APPEARANCE]: { fontSize: 20 } });
      assert.deepEqual([s.q("#wikipedia-fontSize").getAttribute("aria-valuetext"), s.q("#wikipedia-fontSize").parentElement.querySelector("output").textContent], ["20 px", "20 px"]);
    });

    it("the line height value text uses the localized format", () => {
      const s = setup();
      assert.equal(s.q("#wikipedia-lineHeight").getAttribute("aria-valuetext"), "wikipedia_lineHeightValue(1.85)");
    });

    it("the label points to its slider", () => {
      const s = setup();
      assert.equal(s.q("#wikipedia-fontSize").parentElement.parentElement.children[0].htmlFor, "wikipedia-fontSize");
    });

    it("dragging the slider", () => {
      const s = setup();
      const input = s.q("#wikipedia-fontSize");
      input.value = "22";
      input.dispatch("input");
      assert.deepEqual([s.calls.invalidated, input.getAttribute("aria-valuetext"), s.calls.apply], [[["wikipediaAppearance", "fontSize"]], "22 px", []]);
    });

    it("releasing the slider", () => {
      const s = setup();
      const input = s.q("#wikipedia-contentWidth");
      input.value = "700";
      input.dispatch("change");
      assert.deepEqual(s.calls.apply, [{ wikipediaAppearance: { contentWidth: 700 } }]);
    });

    it("the setter moves the slider and its text", () => {
      const s = setup();
      setter(s, "fontSize")(16);
      assert.deepEqual([s.q("#wikipedia-fontSize").value, s.q("#wikipedia-fontSize").getAttribute("aria-valuetext")], ["16", "16 px"]);
    });

    it("a slider without presets", () => {
      const s = setup();
      assert.equal(s.q("#wikipedia-lineHeight").parentElement.querySelector(".wikipedia-presets"), null);
    });

    it("a slider without an explanation", () => {
      const s = setup();
      assert.deepEqual([s.q("#wikipedia-note-fontSize"), s.q("#wikipedia-fontSize").getAttribute("aria-describedby")], [null, null]);
    });

    it("the content width explanation is linked to the slider", () => {
      const s = setup();
      assert.deepEqual([s.q("#wikipedia-note-contentWidth").textContent, s.q("#wikipedia-contentWidth").getAttribute("aria-describedby")], ["wikipedia_contentWidth_desc", "wikipedia-note-contentWidth"]);
    });
  });

  describe("the size presets", () => {
    const presets = (s, key) => s.q(`#wikipedia-${key}`).parentElement.querySelector(".wikipedia-presets").querySelectorAll("button");

    it("the buttons of the font size", () => {
      const s = setup();
      assert.deepEqual(presets(s, "fontSize").map((b) => [b.textContent, b.getAttribute("aria-label")]), [
        ["wikipedia_small", "wikipedia_small: 14 px"], ["wikipedia_medium", "wikipedia_medium: 16 px"], ["wikipedia_large", "wikipedia_large: 18 px"],
      ]);
    });

    it("the button that matches the saved value is pressed", () => {
      const s = setup({ [K.WIKIPEDIA_APPEARANCE]: { fontSize: 16 } });
      assert.deepEqual(presets(s, "fontSize").map((b) => b.getAttribute("aria-pressed")), ["false", "true", "false"]);
    });

    it("no button is pressed for a value between presets", () => {
      const s = setup({ [K.WIKIPEDIA_APPEARANCE]: { fontSize: 15 } });
      assert.deepEqual(presets(s, "fontSize").map((b) => b.getAttribute("aria-pressed")), ["false", "false", "false"]);
    });

    it("clicking a button sets the slider and saves", () => {
      const s = setup();
      presets(s, "fontSize")[0].dispatch("click");
      assert.deepEqual([s.q("#wikipedia-fontSize").value, s.calls.apply], ["14", [{ wikipediaAppearance: { fontSize: 14 } }]]);
    });

    it("the buttons of the content width", () => {
      const s = setup();
      assert.deepEqual(presets(s, "contentWidth").map((b) => b.getAttribute("aria-label")), ["wikipedia_small: 680 px", "wikipedia_medium: 860 px", "wikipedia_large: 1200 px"]);
    });
  });

  describe("a choice shown as a list", () => {
    it("the theme options and the saved theme", () => {
      const s = setup({ [K.WIKIPEDIA_APPEARANCE]: { theme: "nord" } });
      const select = s.q("#wikipedia-theme");
      assert.deepEqual([select.options.map((o) => o.value), select.options[2].textContent, select.value], [G.WikipediaReader.AVAILABLE_THEMES, "wikipedia_one_dark", "nord"]);
    });

    it("a retired theme that is still saved", () => {
      const s = setup({ [K.WIKIPEDIA_APPEARANCE]: { theme: "grey" } });
      const select = s.q("#wikipedia-theme");
      assert.deepEqual([select.options.length, select.options.at(-1).value, select.options.at(-1).textContent, select.value], [G.WikipediaReader.AVAILABLE_THEMES.length + 1, "grey", "wikipedia_legacy_theme(wikipedia_grey)", "grey"]);
    });

    it("a current theme gets no extra option", () => {
      const s = setup();
      assert.equal(s.q("#wikipedia-theme").options.length, G.WikipediaReader.AVAILABLE_THEMES.length);
    });

    it("the heading font starts with the inherited choice", () => {
      const s = setup();
      assert.deepEqual(s.q("#wikipedia-headingFont").options.map((o) => o.value), ["inherit", "sans", "serif", ...FONT_KEYS]);
    });

    it("a font name with hyphens uses an underscore key", () => {
      const s = setup();
      assert.equal(s.q("#wikipedia-font").options.find((o) => o.value === "noto-sans-jp").textContent, "wikipedia_noto_sans_jp");
    });

    it("choosing an option saves the string value", () => {
      const s = setup();
      const select = s.q("#wikipedia-font");
      select.value = "serif";
      select.dispatch("change");
      assert.deepEqual(s.calls.apply, [{ wikipediaAppearance: { font: "serif" } }]);
    });

    it("the setter selects the option", () => {
      const s = setup();
      setter(s, "font")("serif");
      assert.equal(s.q("#wikipedia-font").value, "serif");
    });

    it("a list has no value text", () => {
      const s = setup();
      assert.deepEqual([s.q("#wikipedia-font").getAttribute("aria-valuetext"), s.q("#wikipedia-font").parentElement.querySelector("output")], [null, null]);
    });
  });
});
