"use strict";
// 押し下げ判定: IIFE が何も公開せず、全テストが postMessage 経由のため「残す（IIFE 非公開で押し下げ不可）」。fake document だけで速い。
// Cases 対応表（欠落 0）: onMessage=describe「onMessage（要求の検証）」（形式・channel・type・id・source・origin・512/513 境界）、
// read=「read」（null・先頭 CHANNEL_・非文字列 sort・例外・新 guide の折りたたみ欄）、collect=「collect」（折りたたみ・FEchannels・UC・重複・500/501・深さ 10/11・走査 20000 境界）、
// toEntry=「toEntry」（全項目・live/fresh・runs・title・url 代替）、avatarOf=「avatarOf」（最大幅・同幅・幅なし・空 url・空配列・非配列）。
// 省いた low 関数: str(1)、textOf(4)、toEntry(4) は read 経由で全分岐を通している。
// 登録チャンネル一覧リーダー（MAIN world）を、guide データを模した fake の document で検証する。
// リーダーは IIFE で何も公開しないため、判断ロジック（avatarOf / toEntry / collect / read）も
// postMessage の要求と応答を通して確かめる（公開面を広げて直接呼ばない）。
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "../src/content/youtube-guide-subs-main.js"), "utf8");
const CHANNEL = "__cpa_youtube_guide_subs_v1";
const ORIGIN = "https://www.youtube.com";
const ID = "123e4567-e89b-42d3-a456-426614174000";
const NEW_CONTENT = "GUIDE_ENTRY_PRESENTATION_STYLE_NEW_CONTENT";

const channel = (id, extra = {}) => ({
  guideEntryRenderer: {
    navigationEndpoint: { browseEndpoint: { browseId: id, canonicalBaseUrl: `/@${id}` } },
    formattedTitle: { simpleText: `name-${id}` },
    thumbnail: { thumbnails: [{ url: "small", width: 24 }, { url: "large", width: 88 }] },
    ...extra,
  },
});
const feChannels = { guideEntryRenderer: { navigationEndpoint: { browseEndpoint: { browseId: "FEchannels" } } } };
const section = (items, sort = "CHANNEL_ACTIVITY") => ({ data: { sort, items } });
/** 新しい guide の折りたたみ欄（ytd-guide-collapsible-section-entry-renderer）。header は見出しの guideEntryRenderer。 */
const collapsible = (sectionItems, header = { entryData: { guideEntryData: { guideEntryId: "subscriptions-channels-header" } } }) =>
  ({ data: { headerEntry: { guideEntryRenderer: header }, sectionItems } });
// 見た目に出る項目（id と名前だけで足りる最小の guideEntryRenderer）
const bare = (id, extra = {}) => ({ guideEntryRenderer: { navigationEndpoint: { browseEndpoint: { browseId: id } }, ...extra } });

const load = ({ sections = [], collapsibles = [], top = true, queryThrows = false, collapsibleThrows = false, times = 1 } = {}) => {
  const listeners = [];
  const posted = [];
  let writes = 0;
  const guard = (value) => new Proxy(value, { set() { writes++; return true; } });
  const document = {
    querySelectorAll: (selector) => {
      if (queryThrows) throw new Error("文書破棄中");
      if (selector === "ytd-guide-section-renderer") return sections.map(guard);
      if (selector !== "ytd-guide-collapsible-section-entry-renderer") return [];
      if (collapsibleThrows) throw new Error("文書破棄中");
      return collapsibles.map(guard);
    },
  };
  const window = {
    document,
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => { if (type === "message") listeners.push(fn); },
    postMessage: (data) => posted.push(JSON.parse(data)),
    JSON, Array, Number, Set, Object, Proxy,
  };
  window.window = window;
  window.top = top ? window : {};
  const context = vm.createContext(window);
  for (let i = 0; i < times; i++) vm.runInContext(SOURCE, context);
  const self = vm.runInContext("window", context);
  const send = (data, event = {}) => {
    for (const fn of listeners) fn({ source: self, origin: ORIGIN, data: typeof data === "string" ? data : JSON.stringify(data), ...event });
  };
  return { posted, send, writes: () => writes, listeners };
};

const request = (extra = {}) => ({ channel: CHANNEL, type: "request", id: ID, ...extra });

/** 読込直後の available を捨て、要求 1 回分の応答を返す。 */
const replyTo = (options, message = request()) => {
  const h = load(options);
  h.posted.length = 0;
  h.send(message);
  return h.posted;
};
const entriesOf = (sections) => replyTo({ sections })[0].entries;
const ids = (entries) => entries.map((e) => e.id);

describe("読込", () => {
  it("top frame で available を 1 回だけ送る", () => {
    assert.deepEqual(load().posted, [{ channel: CHANNEL, type: "available" }]);
  });

  it("top frame 以外では available を送らない", () => {
    assert.deepEqual(load({ top: false }).posted, []);
  });

  it("top frame 以外では listener を付けない", () => {
    assert.deepEqual(load({ top: false }).listeners, []);
  });

  it("2 回読み込んでも listener は 1 つだけ", () => {
    assert.deepEqual(load({ times: 2 }).listeners.map((fn) => typeof fn), ["function"]);
  });

  it("2 回読み込んでも available は 1 回だけ", () => {
    assert.deepEqual(load({ times: 2 }).posted, [{ channel: CHANNEL, type: "available" }]);
  });
});

describe("onMessage（要求の検証）", () => {
  const ignored = (message, event) => {
    const h = load({ sections: [section([])] });
    h.posted.length = 0;
    h.send(message, event);
    return h.posted;
  };

  it("JSON でない文字列は無視する", () => {
    assert.deepEqual(ignored("not json"), []);
  });

  it("別チャンネルの要求は無視する", () => {
    assert.deepEqual(ignored(request({ channel: "other" })), []);
  });

  it("type が request でない要求は無視する", () => {
    assert.deepEqual(ignored(request({ type: "guide-subs" })), []);
  });

  it("UUID でない id は無視する", () => {
    assert.deepEqual(ignored(request({ id: "not-a-uuid" })), []);
  });

  it("id が無い要求は無視する", () => {
    assert.deepEqual(ignored(request({ id: undefined })), []);
  });

  it("文字列でない id は無視する", () => {
    assert.deepEqual(ignored({ channel: CHANNEL, type: "request", id: 5 }), []);
  });

  it("送信元が window でないメッセージは無視する", () => {
    assert.deepEqual(ignored(request(), { source: {} }), []);
  });

  it("別オリジンのメッセージは無視する", () => {
    assert.deepEqual(ignored(request(), { origin: "https://evil.example" }), []);
  });

  it("文字列でない data は無視する", () => {
    assert.deepEqual(ignored(request(), { data: request() }), []);
  });

  it("512 文字ちょうどの要求は受理する", () => {
    const base = JSON.stringify(request({ pad: "" }));
    const padded = JSON.stringify(request({ pad: "x".repeat(512 - base.length) }));
    assert.equal(padded.length, 512);
    assert.deepEqual(ignored(padded), [{ channel: CHANNEL, type: "guide-subs", id: ID, container: "section", sectionIndex: 0, sort: "CHANNEL_ACTIVITY", entries: [] }]);
  });

  it("513 文字の要求は無視する", () => {
    const base = JSON.stringify(request({ pad: "" }));
    const padded = JSON.stringify(request({ pad: "x".repeat(513 - base.length) }));
    assert.equal(padded.length, 513);
    assert.deepEqual(ignored(padded), []);
  });
});

describe("read（登録チャンネル section の選択）", () => {
  it("該当 section が無いときは null を返す", () => {
    const [reply] = replyTo({ sections: [{ data: { sort: "OTHER" } }, { data: {} }] });
    assert.deepEqual(reply, { channel: CHANNEL, type: "guide-subs", id: ID, container: null, sectionIndex: null, sort: null, entries: null });
  });

  it("section が 1 つも無いときは null を返す", () => {
    const [reply] = replyTo({ sections: [] });
    assert.deepEqual(reply, { channel: CHANNEL, type: "guide-subs", id: ID, container: null, sectionIndex: null, sort: null, entries: null });
  });

  it("CHANNEL_ で始まる最初の section の添字と sort を返す", () => {
    const [reply] = replyTo({ sections: [{ data: { sort: "OTHER" } }, section([], "CHANNEL_RELEVANCE"), section([], "CHANNEL_ACTIVITY")] });
    assert.deepEqual([reply.sectionIndex, reply.sort], [1, "CHANNEL_RELEVANCE"]);
  });

  it("CHANNEL_ で始まらない sort は読み飛ばす", () => {
    const [reply] = replyTo({ sections: [section([], "XCHANNEL_ACTIVITY"), section([], "CHANNEL_ALPHABETICAL")] });
    assert.equal(reply.sectionIndex, 1);
  });

  it("文字列でない sort は読み飛ばす", () => {
    const [reply] = replyTo({ sections: [section([], 5), section([], "CHANNEL_ALPHABETICAL")] });
    assert.equal(reply.sectionIndex, 1);
  });

  it("data を持たない section は読み飛ばす", () => {
    const [reply] = replyTo({ sections: [{}, section([], "CHANNEL_ALPHABETICAL")] });
    assert.equal(reply.sectionIndex, 1);
  });

  it("section の取得が例外でも null を返す", () => {
    const [reply] = replyTo({ queryThrows: true });
    assert.deepEqual([reply.sectionIndex, reply.sort, reply.entries], [null, null, null]);
  });

  it("項目の走査が例外でも null を返す", () => {
    const data = { sort: "CHANNEL_ACTIVITY", get items() { throw new Error("壊れた guide データ"); } };
    const [reply] = replyTo({ sections: [{ data }] });
    assert.deepEqual([reply.sectionIndex, reply.sort, reply.entries], [null, null, null]);
  });

  it("要求の id をそのまま返す", () => {
    const [reply] = replyTo({ sections: [section([])] });
    assert.deepEqual([reply.type, reply.id], ["guide-subs", ID]);
  });
});

describe("read（新しい guide の折りたたみ欄）", () => {
  const feSubs = { navigationEndpoint: { browseEndpoint: { browseId: "FEsubscriptions" } } };

  it("見出しの guideEntryId が登録チャンネルの欄の添字・不明の sort・項目を返す", () => {
    const [reply] = replyTo({ sections: [{ data: { items: [] } }],
      collapsibles: [collapsible([channel("UCyou")], { entryData: { guideEntryData: { guideEntryId: "you" } } }), collapsible([channel("UCaaa"), channel("UCbbb")])] });
    assert.deepEqual([reply.container, reply.sectionIndex, reply.sort, reply.entries.map((e) => e.id)],
      ["collapsible", 1, "GUIDE_SORT_UNKNOWN", ["UCaaa", "UCbbb"]]);
  });

  it("見出しの遷移先が FEsubscriptions の欄も登録チャンネルとみなす", () => {
    const [reply] = replyTo({ collapsibles: [collapsible([channel("UCaaa")], feSubs)] });
    assert.deepEqual([reply.container, reply.sectionIndex], ["collapsible", 0]);
  });

  it("「もっと見る」内の項目も集める", () => {
    const more = { guideCollapsibleEntryRenderer: { expanderItem: bare("FEchannels"), expandableItems: [channel("UCccc")] } };
    const [reply] = replyTo({ collapsibles: [collapsible([channel("UCaaa"), more], { ...feSubs, entryData: { guideEntryData: { guideEntryId: "subscriptions-channels-header" } } })] });
    assert.deepEqual(reply.entries.map((e) => e.id), ["UCaaa", "UCccc"]);
  });

  it("旧 guide の CHANNEL_ section があればそちらを先に返す", () => {
    const [reply] = replyTo({ sections: [section([channel("UCold")])], collapsibles: [collapsible([channel("UCnew")])] });
    assert.deepEqual([reply.container, reply.sort, reply.entries.map((e) => e.id)], ["section", "CHANNEL_ACTIVITY", ["UCold"]]);
  });

  it("見出しが登録チャンネルでない欄だけなら null を返す", () => {
    const [reply] = replyTo({ collapsibles: [collapsible([channel("UCaaa")], { entryData: { guideEntryData: { guideEntryId: "you" } } })] });
    assert.deepEqual([reply.container, reply.sectionIndex, reply.sort, reply.entries], [null, null, null, null]);
  });

  it("data を持たない欄は読み飛ばす", () => {
    const [reply] = replyTo({ collapsibles: [{}, collapsible([channel("UCaaa")])] });
    assert.equal(reply.sectionIndex, 1);
  });

  it("headerEntry に guideEntryRenderer が無い欄は読み飛ばす", () => {
    const [reply] = replyTo({ collapsibles: [{ data: { headerEntry: {} } }, collapsible([channel("UCaaa")])] });
    assert.equal(reply.sectionIndex, 1);
  });

  it("折りたたみ欄の取得が例外でも null を返す", () => {
    const [reply] = replyTo({ collapsibleThrows: true });
    assert.deepEqual([reply.container, reply.sectionIndex, reply.entries], [null, null, null]);
  });

  it("項目の走査が例外でも null を返す", () => {
    const data = { headerEntry: { guideEntryRenderer: feSubs }, get sectionItems() { throw new Error("壊れた guide データ"); } };
    const [reply] = replyTo({ collapsibles: [{ data }] });
    assert.deepEqual([reply.container, reply.sectionIndex, reply.entries], [null, null, null]);
  });
});

describe("collect（項目の収集）", () => {
  const nested = (depth, leaf) => {
    let node = leaf;
    for (let i = 0; i < depth; i++) node = { wrap: node };
    return node;
  };

  it("通常項目と折りたたみ内項目を出現順に返す", () => {
    const items = [
      { guideSubscriptionsSectionHeading: {} },
      channel("UCaaa"),
      { guideCollapsibleEntryRenderer: { expanderItem: feChannels, expandableItems: [channel("UCbbb"), feChannels], collapserItem: feChannels } },
      channel("UCccc"),
    ];
    assert.deepEqual(ids(entriesOf([section(items)])), ["UCaaa", "UCbbb", "UCccc"]);
  });

  it("expanderItem と collapserItem の中身は走査しない", () => {
    const items = [{ guideCollapsibleEntryRenderer: { expanderItem: channel("UCexp"), collapserItem: channel("UCcol") } }];
    assert.deepEqual(entriesOf([section(items)]), []);
  });

  it("FEchannels は登録チャンネルとして数えない", () => {
    assert.deepEqual(entriesOf([section([feChannels])]), []);
  });

  it("UC で始まらない browseId は除く", () => {
    assert.deepEqual(entriesOf([section([bare("PLabc"), bare("UCok")])]).map((e) => e.id), ["UCok"]);
  });

  it("文字列でない browseId は除く", () => {
    const items = [bare(5), bare("UCok")];
    assert.deepEqual(ids(entriesOf([section(items)])), ["UCok"]);
  });

  it("重複した id は最初の 1 件だけ残す", () => {
    const items = [channel("UCaaa"), channel("UCbbb"), channel("UCaaa")];
    assert.deepEqual(ids(entriesOf([section(items)])), ["UCaaa", "UCbbb"]);
  });

  it("空の items は空配列", () => {
    assert.deepEqual(entriesOf([section([])]), []);
  });

  it("500 件ちょうどはすべて返す", () => {
    const items = Array.from({ length: 500 }, (_, i) => channel(`UC${i}`));
    assert.deepEqual(ids(entriesOf([section(items)])), items.map((_, i) => `UC${i}`));
  });

  it("501 件目以降は切り捨てて 500 件にする", () => {
    const items = Array.from({ length: 501 }, (_, i) => channel(`UC${i}`));
    assert.deepEqual(ids(entriesOf([section(items)])), items.slice(0, 500).map((_, i) => `UC${i}`));
  });

  it("深さ 10 の項目は拾う", () => {
    assert.deepEqual(ids(entriesOf([{ data: { sort: "CHANNEL_ACTIVITY", ...nested(10, channel("UCdeep")) } }])), ["UCdeep"]);
  });

  it("深さ 11 の項目は拾わない", () => {
    assert.deepEqual(entriesOf([{ data: { sort: "CHANNEL_ACTIVITY", ...nested(11, channel("UCdeep")) } }]), []);
  });

  it("走査数が上限（20000）以内の項目は拾う", () => {
    const items = [...new Array(19996).fill(null), channel("UClast")];
    assert.deepEqual(ids(entriesOf([section(items)])), ["UClast"]);
  });

  it("走査数が上限を超えた後の項目は拾わない", () => {
    const items = [...new Array(19997).fill(null), channel("UClast")];
    assert.deepEqual(entriesOf([section(items)]), []);
  });
});

describe("toEntry（項目の変換）", () => {
  it("名前・url・avatar・live・fresh を全部埋めた項目を変換する", () => {
    const items = [channel("UCaaa", { badges: { liveBroadcasting: true }, presentationStyle: NEW_CONTENT })];
    assert.deepEqual(entriesOf([section(items)])[0], { id: "UCaaa", url: "/@UCaaa", name: "name-UCaaa", avatar: "large", live: true, fresh: true });
  });

  it("live と fresh が無ければどちらも false", () => {
    assert.deepEqual(entriesOf([section([channel("UCaaa")])]),
      [{ id: "UCaaa", url: "/@UCaaa", name: "name-UCaaa", avatar: "large", live: false, fresh: false }]);
  });

  it("liveBroadcasting が true 以外（文字列 \"true\"）なら live は false", () => {
    assert.deepEqual(entriesOf([section([channel("UCaaa", { badges: { liveBroadcasting: "true" } })])]),
      [{ id: "UCaaa", url: "/@UCaaa", name: "name-UCaaa", avatar: "large", live: false, fresh: false }]);
  });

  it("presentationStyle が NEW_CONTENT 以外なら fresh は false", () => {
    assert.deepEqual(entriesOf([section([channel("UCaaa", { presentationStyle: "OTHER" })])]),
      [{ id: "UCaaa", url: "/@UCaaa", name: "name-UCaaa", avatar: "large", live: false, fresh: false }]);
  });

  it("名前は formattedTitle の runs を連結する", () => {
    const items = [bare("UCrun", { formattedTitle: { runs: [{ text: "a" }, { text: "b" }] } })];
    assert.deepEqual(entriesOf([section(items)]), [{ id: "UCrun", url: "", name: "ab", avatar: "", live: false, fresh: false }]);
  });

  it("runs の text が文字列でない要素は空として連結する", () => {
    const items = [bare("UCrun", { formattedTitle: { runs: [{ text: "a" }, { text: 5 }, null] } })];
    assert.deepEqual(entriesOf([section(items)]), [{ id: "UCrun", url: "", name: "a", avatar: "", live: false, fresh: false }]);
  });

  it("formattedTitle が無ければ title の文字列を名前にする", () => {
    const items = [bare("UCtit", { title: "plain" })];
    assert.deepEqual(entriesOf([section(items)]), [{ id: "UCtit", url: "", name: "plain", avatar: "", live: false, fresh: false }]);
  });

  it("名前の情報が何も無ければ空文字", () => {
    assert.deepEqual(entriesOf([section([bare("UCnone")])]), [{ id: "UCnone", url: "", name: "", avatar: "", live: false, fresh: false }]);
  });

  it("canonicalBaseUrl が無ければ commandMetadata の url を使う", () => {
    const items = [{ guideEntryRenderer: { navigationEndpoint: { browseEndpoint: { browseId: "UCrun" }, commandMetadata: { webCommandMetadata: { url: "/channel/UCrun" } } } } }];
    assert.deepEqual(entriesOf([section(items)]), [{ id: "UCrun", url: "/channel/UCrun", name: "", avatar: "", live: false, fresh: false }]);
  });

  it("url の情報が何も無ければ空文字", () => {
    assert.deepEqual(entriesOf([section([bare("UCnone")])]), [{ id: "UCnone", url: "", name: "", avatar: "", live: false, fresh: false }]);
  });
});

describe("avatarOf（最大幅のサムネイル）", () => {
  const avatarFor = (thumbnails) => entriesOf([section([bare("UCa", { thumbnail: { thumbnails } })])])[0].avatar;

  it("幅が最大のものを選ぶ", () => {
    assert.equal(avatarFor([{ url: "a", width: 88 }, { url: "b", width: 24 }, { url: "c", width: 176 }]), "c");
  });

  it("幅が同じなら先のものを残す", () => {
    assert.equal(avatarFor([{ url: "first", width: 88 }, { url: "second", width: 88 }]), "first");
  });

  it("幅が無いものは 0 として扱い、先の 1 件でも選ぶ", () => {
    assert.equal(avatarFor([{ url: "nowidth" }]), "nowidth");
  });

  it("幅が無いものより幅のあるものを優先する", () => {
    assert.equal(avatarFor([{ url: "nowidth" }, { url: "wide", width: 10 }]), "wide");
  });

  it("url が空のものは飛ばす", () => {
    assert.equal(avatarFor([{ url: "", width: 500 }, { url: "ok", width: 10 }]), "ok");
  });

  it("thumbnails が配列でなければ空文字", () => {
    assert.equal(avatarFor("x"), "");
  });

  it("thumbnails が空なら空文字", () => {
    assert.equal(avatarFor([]), "");
  });

  it("thumbnail 自体が無ければ空文字", () => {
    assert.equal(entriesOf([section([bare("UCa")])])[0].avatar, "");
  });
});

describe("副作用", () => {
  it("要求への応答で DOM・データを書き換えない", () => {
    const { send, writes } = load({ sections: [section([channel("UCaaa")])] });
    send(request());
    assert.equal(writes(), 0);
  });
});
