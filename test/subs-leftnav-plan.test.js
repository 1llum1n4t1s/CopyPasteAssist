"use strict";
// 登録チャンネルの guide payload の正規化と、左ナビの並びの決定（どちらも純粋関数）を、入力と出力の例で確かめる。
// 出力は項目まで含めて全体を比べる。

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
require("./_load-actions.js");

const { normalizeGuideSubsPayload: normalize, planSubsLeftnav: plan } = globalThis.SearchFixer;

const uc = (n) => "UC" + String(n).padStart(22, "a");
/** guide から届く生の項目（normalize の入力）。 */
const g = (n, extra = {}) => ({
  id: uc(n), url: `/channel/${uc(n)}`, name: `ch${n}`, avatar: "", live: false, fresh: false, ...extra,
});
const payload = (extra = {}) => ({ sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [], ...extra });
/** g(n) を normalize した後の項目（normalize の出力）。 */
const entryOut = (n, extra = {}) => ({
  id: uc(n), url: `/channel/${uc(n)}`, name: `ch${n}`, avatar: "", live: false, fresh: false, ...extra,
});
/** 項目 1 件だけの payload を normalize した entries。 */
const normalized = (entry) => normalize(payload({ entries: [entry] })).entries;
/** guide 項目 g(n) を plan に通した後の項目。 */
const planned = (n, extra = {}) => ({ key: uc(n), handle: uc(n), name: `ch${n}`, href: `/channel/${uc(n)}`, avatarUrl: "", live: false, fresh: false, ...extra });
/** guide に無い feed 項目を plan に通した後の項目（name・href・avatarUrl 欠落の形）。 */
const extraOut = (key, extra = {}) => ({ key, handle: key, name: "", href: "", avatarUrl: "", live: false, fresh: false, ...extra });
const feedItem = (extra = {}) => ({ shelf: 0, ...extra });

describe("normalizeGuideSubsPayload", () => {
  describe("payload 全体", () => {
    it("null は null", () => { assert.equal(normalize(null), null); });
    it("undefined は null", () => { assert.equal(normalize(undefined), null); });
    it("文字列は null", () => { assert.equal(normalize("CHANNEL_ACTIVITY"), null); });
    it("許可リスト外の sort は null", () => { assert.equal(normalize(payload({ sort: "X" })), null); });
    it("sort が無ければ null", () => { assert.equal(normalize(payload({ sort: undefined })), null); });

    it("CHANNEL_ACTIVITY を受理する", () => {
      assert.deepEqual(normalize(payload({ sort: "CHANNEL_ACTIVITY" })), { container: "section", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
    it("CHANNEL_RELEVANCE を受理する", () => {
      assert.deepEqual(normalize(payload({ sort: "CHANNEL_RELEVANCE" })), { container: "section", sectionIndex: 1, sort: "CHANNEL_RELEVANCE", entries: [] });
    });
    it("CHANNEL_ALPHABETICAL を受理する", () => {
      assert.deepEqual(normalize(payload({ sort: "CHANNEL_ALPHABETICAL" })), { container: "section", sectionIndex: 1, sort: "CHANNEL_ALPHABETICAL", entries: [] });
    });
    it("新しい guide の GUIDE_SORT_UNKNOWN を受理する", () => {
      assert.deepEqual(normalize(payload({ sort: "GUIDE_SORT_UNKNOWN" })), { container: "section", sectionIndex: 1, sort: "GUIDE_SORT_UNKNOWN", entries: [] });
    });

    it("container が collapsible なら collapsible を返す", () => {
      assert.deepEqual(normalize(payload({ container: "collapsible" })), { container: "collapsible", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
    it("container が section なら section を返す", () => {
      assert.deepEqual(normalize(payload({ container: "section" })), { container: "section", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
    it("container が未知の値なら section に倒す", () => {
      assert.deepEqual(normalize(payload({ container: "other" })), { container: "section", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
    it("entries が null でも container を返す", () => {
      assert.deepEqual(normalize(payload({ container: "collapsible", entries: null })), { container: "collapsible", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: null });
    });

    it("整数の sectionIndex はそのまま返す", () => {
      assert.deepEqual(normalize(payload({ sectionIndex: 3 })), { container: "section", sectionIndex: 3, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
    it("0 の sectionIndex はそのまま返す", () => {
      assert.deepEqual(normalize(payload({ sectionIndex: 0 })), { container: "section", sectionIndex: 0, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
    it("整数でない sectionIndex は -1", () => {
      assert.deepEqual(normalize(payload({ sectionIndex: 1.5 })), { container: "section", sectionIndex: -1, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
    it("文字列の sectionIndex は -1", () => {
      assert.deepEqual(normalize(payload({ sectionIndex: "1" })), { container: "section", sectionIndex: -1, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
    it("sectionIndex が無ければ -1", () => {
      assert.deepEqual(normalize(payload({ sectionIndex: undefined })), { container: "section", sectionIndex: -1, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
  });

  describe("entries の形", () => {
    it("entries が null なら section 無しとして entries: null を返す", () => {
      assert.deepEqual(normalize(payload({ entries: null })), { container: "section", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: null });
    });
    it("entries が空配列なら空配列を返す", () => {
      assert.deepEqual(normalize(payload({ entries: [] })), { container: "section", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [] });
    });
    it("entries が配列でなければ null", () => { assert.equal(normalize(payload({ entries: "x" })), null); });
    it("entries が undefined なら null", () => { assert.equal(normalize(payload({ entries: undefined })), null); });
    it("499 件は受理する", () => {
      assert.deepEqual(normalize(payload({ entries: new Array(499).fill(g(1)) })), { container: "section", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: new Array(499).fill(entryOut(1)) });
    });
    it("500 件ちょうどは受理する", () => {
      assert.deepEqual(normalize(payload({ entries: new Array(500).fill(g(1)) })), { container: "section", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: new Array(500).fill(entryOut(1)) });
    });
    it("501 件は null", () => { assert.equal(normalize(payload({ entries: new Array(501).fill(g(1)) })), null); });
  });

  describe("項目の除外", () => {
    it("null の項目は捨てる", () => { assert.deepEqual(normalized(null), []); });
    it("オブジェクトでない項目は捨てる", () => { assert.deepEqual(normalized("UC"), []); });
    it("id が文字列でない項目は捨てる", () => { assert.deepEqual(normalized(g(1, { id: 5 })), []); });
    it("UC で始まらない id の項目は捨てる", () => { assert.deepEqual(normalized(g(1, { id: "XX" + "a".repeat(22) })), []); });
    it("短い id（UC + 21 文字）の項目は捨てる", () => { assert.deepEqual(normalized(g(1, { id: "UC" + "a".repeat(21) })), []); });
    it("長い id（UC + 23 文字）の項目は捨てる", () => { assert.deepEqual(normalized(g(1, { id: "UC" + "a".repeat(23) })), []); });
    it("id に使えない文字を含む項目は捨てる", () => { assert.deepEqual(normalized(g(1, { id: "UC" + "a".repeat(21) + "!" })), []); });
    it("id が配列（文字列へ変換すると形が合う）の項目は捨てる", () => { assert.deepEqual(normalized(g(1, { id: [uc(1)] })), []); });
    it("id の前に余計な文字がある項目は捨てる", () => { assert.deepEqual(normalized(g(1, { id: "x" + uc(1) })), []); });
    it("id に - と _ を含む項目は受理する", () => {
      const id = "UC" + "a-_".repeat(7) + "b";
      assert.deepEqual(normalized(g(1, { id })), [entryOut(1, { id })]);
    });
  });

  describe("url の正規化", () => {
    it("YouTube のチャンネル path はそのまま残す", () => { assert.deepEqual(normalized(g(1, { url: "/@keep" })), [entryOut(1, { url: "/@keep" })]); });
    it("クエリ付きの path はクエリごと残す", () => { assert.deepEqual(normalized(g(1, { url: "/@keep?x=1" })), [entryOut(1, { url: "/@keep?x=1" })]); });
    it("別オリジンの URL は id から作る", () => { assert.deepEqual(normalized(g(1, { url: "https://evil.example/@a" })), [entryOut(1)]); });
    it("/c/ 形式は id から作る", () => { assert.deepEqual(normalized(g(1, { url: "/c/legacy" })), [entryOut(1)]); });
    it("ルート（/）は id から作る", () => { assert.deepEqual(normalized(g(1, { url: "/" })), [entryOut(1)]); });
    it("文字列でない url は id から作る", () => { assert.deepEqual(normalized(g(1, { url: 5 })), [entryOut(1)]); });
    it("空文字の url は id から作る", () => { assert.deepEqual(normalized(g(1, { url: "" })), [entryOut(1)]); });
  });

  describe("name の正規化", () => {
    it("前後の空白を削る", () => { assert.deepEqual(normalized(g(1, { name: "  n  " })), [entryOut(1, { name: "n" })]); });
    it("空白だけなら id で代替する", () => { assert.deepEqual(normalized(g(5, { name: "   " })), [entryOut(5, { name: uc(5) })]); });
    it("空文字なら id で代替する", () => { assert.deepEqual(normalized(g(5, { name: "" })), [entryOut(5, { name: uc(5) })]); });
    it("文字列でなければ id で代替する", () => { assert.deepEqual(normalized(g(6, { name: 7 })), [entryOut(6, { name: uc(6) })]); });
    it("99 文字はそのまま残す", () => { assert.deepEqual(normalized(g(1, { name: "x".repeat(99) })), [entryOut(1, { name: "x".repeat(99) })]); });
    it("100 文字ちょうどはそのまま残す", () => { assert.deepEqual(normalized(g(1, { name: "x".repeat(100) })), [entryOut(1, { name: "x".repeat(100) })]); });
    it("101 文字は 100 文字に切り詰める", () => { assert.deepEqual(normalized(g(7, { name: "x".repeat(101) })), [entryOut(7, { name: "x".repeat(100) })]); });
    it("ASCII 外の文字も数えて切り詰める", () => { assert.deepEqual(normalized(g(1, { name: "あ".repeat(101) })), [entryOut(1, { name: "あ".repeat(100) })]); });
  });

  describe("avatar の正規化", () => {
    it("https の URL はそのまま残す", () => { assert.deepEqual(normalized(g(1, { avatar: "https://yt3.example/a" })), [entryOut(1, { avatar: "https://yt3.example/a" })]); });
    it("http の URL はそのまま残す", () => { assert.deepEqual(normalized(g(1, { avatar: "http://yt3.example/a" })), [entryOut(1, { avatar: "http://yt3.example/a" })]); });
    it("// で始まる URL は https を補う", () => { assert.deepEqual(normalized(g(1, { avatar: "//yt3.example/a" })), [entryOut(1, { avatar: "https://yt3.example/a" })]); });
    it("javascript: は空文字にする", () => { assert.deepEqual(normalized(g(2, { avatar: "javascript:x" })), [entryOut(2)]); });
    it("相対パスは空文字にする", () => { assert.deepEqual(normalized(g(1, { avatar: "/a.jpg" })), [entryOut(1)]); });
    it("文字列でなければ空文字にする", () => { assert.deepEqual(normalized(g(1, { avatar: 5 })), [entryOut(1)]); });
  });

  describe("live と fresh", () => {
    it("true だけを true にする（live）", () => { assert.deepEqual(normalized(g(1, { live: true })), [entryOut(1, { live: true })]); });
    it("true 以外の真値（1）は false にする（live）", () => { assert.deepEqual(normalized(g(1, { live: 1 })), [entryOut(1)]); });
    it("true だけを true にする（fresh）", () => { assert.deepEqual(normalized(g(1, { fresh: true })), [entryOut(1, { fresh: true })]); });
    it("true 以外の真値（\"true\"）は false にする（fresh）", () => { assert.deepEqual(normalized(g(1, { fresh: "true" })), [entryOut(1)]); });
  });

  describe("項目全体", () => {
    it("全フィールドを埋めた項目を同じ形で返す", () => {
      const entry = g(1, { url: "/@a", name: "A", avatar: "https://yt3.example/a", live: true, fresh: true });
      assert.deepEqual(normalize(payload({ entries: [entry] })), {
        container: "section", sectionIndex: 1, sort: "CHANNEL_ACTIVITY",
        entries: [{ id: uc(1), url: "/@a", name: "A", avatar: "https://yt3.example/a", live: true, fresh: true }],
      });
    });
    it("不正な項目を除き、残りの順序を保つ", () => {
      assert.deepEqual(normalize(payload({ entries: [g(1), null, g(2, { id: "UCshort" }), g(3)] })), {
        container: "section", sectionIndex: 1, sort: "CHANNEL_ACTIVITY", entries: [entryOut(1), entryOut(3)],
      });
    });
  });
});

describe("planSubsLeftnav", () => {
  describe("guide の入力", () => {
    it("guide が空配列なら feed があっても空配列", () => { assert.deepEqual(plan([], [feedItem({ channelId: uc(9), handle: "@a" })]), []); });
    it("guide が null なら空配列", () => { assert.deepEqual(plan(null, null), []); });
    it("guide が配列でなければ空配列", () => { assert.deepEqual(plan("x", []), []); });
    it("null の guide 項目は捨てる", () => { assert.deepEqual(plan([null, entryOut(1)], []), [planned(1)]); });
    it("id が文字列でない guide 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1, { id: 5 }), entryOut(2)], []), [planned(2)]); });
    it("同じ id の guide 項目は最初の 1 件だけ残す", () => {
      assert.deepEqual(plan([entryOut(1, { name: "first" }), entryOut(1, { name: "second" })], []), [planned(1, { name: "first" })]);
    });
  });

  describe("guide の並び", () => {
    it("配信中を先頭に、それぞれ guide 順を保つ", () => {
      assert.deepEqual(plan([entryOut(1), entryOut(2, { live: true }), entryOut(3), entryOut(4, { live: true })], []), [
        planned(2, { live: true }), planned(4, { live: true }), planned(1), planned(3),
      ]);
    });
    it("配信中がなければ guide 順のまま", () => { assert.deepEqual(plan([entryOut(3), entryOut(1), entryOut(2)], []), [planned(3), planned(1), planned(2)]); });
    it("live が true 以外（1）なら配信中として扱わない", () => { assert.deepEqual(plan([entryOut(1), entryOut(2, { live: 1 })], []), [planned(1), planned(2)]); });
    it("guide 項目は key・handle・name・href・avatarUrl・live・fresh を持つ", () => {
      const guide = [entryOut(1, { url: "/@Foo", name: "Foo", avatar: "https://yt3.example/a", live: true, fresh: true })];
      assert.deepEqual(plan(guide, []), [{ key: uc(1), handle: "@Foo", name: "Foo", href: "/@Foo", avatarUrl: "https://yt3.example/a", live: true, fresh: true }]);
    });
    it("url に handle が無ければ handle は id で代替する", () => { assert.deepEqual(plan([entryOut(1)], []), [planned(1)]); });
    it("avatar が空なら avatarUrl は空文字", () => { assert.deepEqual(plan([entryOut(1, { avatar: undefined })], []), [planned(1)]); });
    it("fresh が true 以外（1）なら false", () => { assert.deepEqual(plan([entryOut(1, { fresh: 1 })], []), [planned(1)]); });
    it("fresh が true なら true", () => { assert.deepEqual(plan([entryOut(1, { fresh: true })], []), [planned(1, { fresh: true })]); });
  });

  describe("feed の入力", () => {
    it("feed が null でも guide だけを返す", () => { assert.deepEqual(plan([entryOut(1)], null), [planned(1)]); });
    it("feed が配列でなければ guide だけを返す", () => { assert.deepEqual(plan([entryOut(1)], "x"), [planned(1)]); });
    it("null の feed 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1)], [null, feedItem({ handle: "@ok" })]), [planned(1), extraOut("@ok")]); });
    it("name が文字列でない feed 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "@b1", name: { x: 1 } })]), [planned(1)]); });
    it("handle が文字列でない feed 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: ["@b2"], name: "b2" })]), [planned(1)]); });
    it("href が文字列でない feed 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "@b3", name: "b3", href: 3 })]), [planned(1)]); });
    it("avatarUrl が文字列でない feed 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "@b4", name: "b4", avatarUrl: {} })]), [planned(1)]); });
    it("channelId があっても handle が文字列でなければ捨てる", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: uc(2), handle: ["@b"] })]), [planned(1)]); });
    it("channelId が文字列でない feed 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: 5, handle: "@b5", name: "b5" })]), [planned(1)]); });
    it("name が null の feed 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "@b6", name: null })]), [planned(1)]); });
    it("href・avatarUrl・name が欠落した feed 項目は受理する", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "@ok1" })]), [planned(1), extraOut("@ok1")]); });
  });

  describe("guide と feed の照合", () => {
    it("channelId が guide に有れば feed 項目を除く", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: uc(1), handle: "@a" })]), [planned(1)]); });
    it("handle が guide の url と大文字小文字違いで一致すれば feed 項目を除く", () => {
      assert.deepEqual(plan([entryOut(1, { url: "/@Foo" })], [feedItem({ handle: "@foo", name: "dup" })]), [planned(1, { handle: "@Foo", href: "/@Foo" })]);
    });
    it("@ の無い handle でも guide と照合する", () => {
      assert.deepEqual(plan([entryOut(1, { url: "/@foo" })], [feedItem({ handle: "foo" })]), [planned(1, { handle: "@foo", href: "/@foo" })]);
    });
    it("guide の handle は url から取る", () => {
      assert.deepEqual(plan([entryOut(1, { url: "/@Foo" })], []), [planned(1, { handle: "@Foo", href: "/@Foo" })]);
    });
    it("guide に無い channelId・handle の feed 項目を末尾に足す", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: uc(2), handle: "@b" })]), [planned(1), extraOut(uc(2), { handle: "@b" })]);
    });
  });

  describe("feed 項目の key と重複除去", () => {
    it("channelId があれば key は channelId", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: uc(2), handle: "@b" })]), [planned(1), extraOut(uc(2), { handle: "@b" })]);
    });
    it("channelId が無ければ key は小文字の handle", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "@BaR" })]), [planned(1), extraOut("@bar", { handle: "@BaR" })]);
    });
    it("@ の無い handle は @ を補って key にする", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "bar" })]), [planned(1), extraOut("@bar", { handle: "bar" })]);
    });
    it("channelId も handle も無い feed 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ name: "nokey" })]), [planned(1)]); });
    it("空文字の handle だけの feed 項目は捨てる", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "" })]), [planned(1)]); });
    it("同じ channelId の feed 項目は最初の 1 件だけ残す", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: uc(3), name: "first" }), feedItem({ channelId: uc(3), name: "second" })]), [planned(1), extraOut(uc(3), { name: "first" })]);
    });
    it("同じ handle の feed 項目は最初の 1 件だけ残す", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "@c" }), feedItem({ handle: "@C" })]), [planned(1), extraOut("@c", { handle: "@c" })]);
    });
    it("channelId で追加済みの項目と同じ handle の項目は除く", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: uc(2), handle: "@b" }), feedItem({ handle: "@b" })]), [planned(1), extraOut(uc(2), { handle: "@b" })]);
    });
    it("handle で追加済みの項目と同じ channelId を持つ項目は除く", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "@b" }), feedItem({ channelId: uc(2), handle: "@b" })]), [planned(1), extraOut("@b", { handle: "@b" })]);
    });
    it("channelId だけで追加済みの項目と同じ channelId・別 handle の項目は除く", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: uc(2) }), feedItem({ channelId: uc(2), handle: "@other" })]), [planned(1), extraOut(uc(2))]);
    });
    it("channelId・handle の両方を持つ項目は、その handle だけの項目も重複として除く", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: uc(2), handle: "@b" }), feedItem({ handle: "@B" })]), [planned(1), extraOut(uc(2), { handle: "@b" })]);
    });
  });

  describe("feed 項目の形と並び", () => {
    it("feed 項目は key・handle・name・href・avatarUrl を持ち、live・fresh は false", () => {
      const feed = [feedItem({ channelId: uc(2), handle: "@b", name: "b", href: "/@b", avatarUrl: "u" })];
      assert.deepEqual(plan([entryOut(1)], feed), [planned(1), { key: uc(2), handle: "@b", name: "b", href: "/@b", avatarUrl: "u", live: false, fresh: false }]);
    });
    it("name・href・avatarUrl が欠落していれば空文字にする", () => {
      assert.deepEqual(plan([entryOut(1)], [feedItem({ handle: "@b" })]), [planned(1), { key: "@b", handle: "@b", name: "", href: "", avatarUrl: "", live: false, fresh: false }]);
    });
    it("handle が無ければ handle は channelId で代替する", () => { assert.deepEqual(plan([entryOut(1)], [feedItem({ channelId: uc(2) })]), [planned(1), extraOut(uc(2))]); });
    it("最後の棚の項目を、他の棚より先に並べる", () => {
      const feed = [feedItem({ channelId: uc(2), shelf: 0 }), feedItem({ channelId: uc(3), shelf: 1 }), feedItem({ channelId: uc(4), shelf: 0 })];
      assert.deepEqual(plan([entryOut(1)], feed), [planned(1), extraOut(uc(3)), extraOut(uc(2)), extraOut(uc(4))]);
    });
    it("同じ棚の中では feed 順を保つ", () => {
      const feed = [feedItem({ channelId: uc(2), shelf: 1 }), feedItem({ channelId: uc(3), shelf: 1 })];
      assert.deepEqual(plan([entryOut(1)], feed), [planned(1), extraOut(uc(2)), extraOut(uc(3))]);
    });
    it("棚が数値でない項目は最後の棚として扱わない", () => {
      const feed = [feedItem({ channelId: uc(2), shelf: 0 }), feedItem({ channelId: uc(3), shelf: "9" }), feedItem({ channelId: uc(4), shelf: 0 })];
      assert.deepEqual(plan([entryOut(1)], feed), [planned(1), extraOut(uc(2)), extraOut(uc(4)), extraOut(uc(3))]);
    });
    it("棚の情報が全く無ければ feed 順のまま", () => {
      assert.deepEqual(plan([entryOut(1)], [{ channelId: uc(2) }, { channelId: uc(3) }]), [planned(1), extraOut(uc(2)), extraOut(uc(3))]);
    });
    it("guide の項目は feed の追加分より先に並べる", () => {
      assert.deepEqual(plan([entryOut(1, { live: false }), entryOut(2, { live: true })], [feedItem({ channelId: uc(3) })]), [planned(2, { live: true }), planned(1), extraOut(uc(3))]);
    });
  });

  describe("feed 配信中情報（第 3 引数）", () => {
    const feed = () => [feedItem({ channelId: uc(5) }), feedItem({ channelId: uc(6), handle: "@Six" }), feedItem({ channelId: uc(7) })];
    const guide = () => [entryOut(1), entryOut(2, { live: true })];
    const withoutLive = () => [planned(2, { live: true }), planned(1), extraOut(uc(5)), extraOut(uc(6), { handle: "@Six" }), extraOut(uc(7))];

    it("第 3 引数がなければ従来と同じ並びで追加分は非配信", () => { assert.deepEqual(plan(guide(), feed()), withoutLive()); });
    it("第 3 引数が null なら従来と同じ", () => { assert.deepEqual(plan(guide(), feed(), null), withoutLive()); });
    it("第 3 引数が空オブジェクトなら従来と同じ", () => { assert.deepEqual(plan(guide(), feed(), {}), withoutLive()); });

    it("配信中の guide → 配信中の追加分 → guide の残り → 追加分の残り", () => {
      assert.deepEqual(plan(guide(), feed(), { ids: new Set([uc(7)]), handles: new Set() }), [
        planned(2, { live: true }), extraOut(uc(7), { live: true }), planned(1), extraOut(uc(5)), extraOut(uc(6), { handle: "@Six" }),
      ]);
    });
    it("handle だけの一致（大文字小文字違い）でも配信中にし、配列も受け付ける", () => {
      assert.deepEqual(plan(guide(), feed(), { ids: [], handles: ["@six"] }), [
        planned(2, { live: true }), extraOut(uc(6), { handle: "@Six", live: true }), planned(1), extraOut(uc(5)), extraOut(uc(7)),
      ]);
    });
    it("@ の無い handle でも配信中の照合に使う", () => {
      assert.deepEqual(plan(guide(), feed(), { ids: [], handles: ["six"] }), [
        planned(2, { live: true }), extraOut(uc(6), { handle: "@Six", live: true }), planned(1), extraOut(uc(5)), extraOut(uc(7)),
      ]);
    });
    it("文字列でない ids の要素は無視する", () => {
      assert.deepEqual(plan(guide(), feed(), { ids: [5, uc(5)], handles: [] }), [
        planned(2, { live: true }), extraOut(uc(5), { live: true }), planned(1), extraOut(uc(6), { handle: "@Six" }), extraOut(uc(7)),
      ]);
    });
    it("配列でも Set でもない ids は無視する", () => { assert.deepEqual(plan(guide(), feed(), { ids: "x", handles: 5 }), withoutLive()); });
    it("guide にある項目は第 3 引数で配信中にならない", () => {
      assert.deepEqual(plan([entryOut(1), entryOut(2)], [], { ids: new Set([uc(2)]) }), [planned(1), planned(2)]);
    });
    it("配信中の追加分の中では最後の棚を先にする", () => {
      const shelves = [feedItem({ channelId: uc(5), shelf: 1 }), feedItem({ channelId: uc(6), shelf: 2 })];
      assert.deepEqual(plan([entryOut(1)], shelves, { ids: new Set([uc(5), uc(6)]) }), [extraOut(uc(6), { live: true }), extraOut(uc(5), { live: true }), planned(1)]);
    });
  });
});

describe("parseSubsFeedLive", () => {
  const { parseSubsFeedLive: parse } = globalThis.SearchFixer;
  const LIVE = "THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE";
  const badge = (style) => ({ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { badgeStyle: style, text: "LIVE" } }] } });
  const lockup = (id, { style = LIVE, base } = {}) => ({
    lockupViewModel: {
      contentImage: { thumbnailViewModel: { overlays: [badge(style)] } },
      metadata: { lockupMetadataViewModel: { image: { decoratedAvatarViewModel: { rendererContext: { commandContext: { onTap: { innertubeCommand: {
        browseEndpoint: { browseId: id, ...(base ? { canonicalBaseUrl: base } : {}) },
      } } } } } } } },
    },
  });
  const item = (l) => ({ richItemRenderer: { content: l } });
  const result = (ids, handles = []) => ({ ids: new Set(ids), handles: new Set(handles) });
  /** lockup を depth 個の入れ子で包む。 */
  const nested = (depth) => {
    let node = lockup(uc(1));
    for (let i = 0; i < depth; i++) node = { a: node };
    return node;
  };

  it("グリッド直下と棚の中の配信中だけを拾い、handle も取る", () => {
    const data = { contents: { richGridRenderer: { contents: [
      item(lockup(uc(1), { base: "/@Alpha" })),
      item(lockup(uc(2), { style: "THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT" })),
      { richSectionRenderer: { content: { richShelfRenderer: { contents: [item(lockup(uc(3)))] } } } },
      item({ shortsLockupViewModel: {} }),
    ] } } };
    assert.deepEqual(parse(data), result([uc(1), uc(3)], ["@alpha"]));
  });

  it("canonicalBaseUrl が無ければ ID だけを拾う", () => { assert.deepEqual(parse([lockup(uc(1))]), result([uc(1)])); });

  it("canonicalBaseUrl が handle でなければ ID だけを拾う", () => {
    assert.deepEqual(parse([lockup(uc(1), { base: "/channel/x" })]), result([uc(1)]));
  });

  it("overlays が配列でない lockup は配信中にしない", () => {
    const l = lockup(uc(1));
    l.lockupViewModel.contentImage.thumbnailViewModel.overlays = null;
    assert.deepEqual(parse([l]), result([]));
  });

  it("バッジの無い overlay だけの lockup は配信中にしない", () => {
    const l = lockup(uc(1));
    l.lockupViewModel.contentImage.thumbnailViewModel.overlays = [{}];
    assert.deepEqual(parse([l]), result([]));
  });

  it("不正な ID は採用せず、予備経路の browseId を使う", () => {
    const fallback = lockup(uc(4));
    fallback.lockupViewModel.metadata = { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { commandRuns: [{ onTap: { innertubeCommand: { browseEndpoint: { browseId: uc(4) } } } }] } }] }] } };
    assert.deepEqual(parse([lockup("UCshort"), fallback]), result([uc(4)]));
  });

  it("予備経路の browseId が不正なら拾わない", () => {
    const fallback = lockup("UCshort");
    fallback.lockupViewModel.metadata = { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { commandRuns: [{ onTap: { innertubeCommand: { browseEndpoint: { browseId: "UCshort" } } } }] } }] }] } };
    assert.deepEqual(parse([fallback]), result([]));
  });

  it("予備経路の metadataRows が配列でなければ拾わない", () => {
    const fallback = lockup("UCshort");
    fallback.lockupViewModel.metadata = { contentMetadataViewModel: { metadataRows: null } };
    assert.deepEqual(parse([fallback]), result([]));
  });

  it("null は空の結果", () => { assert.deepEqual(parse(null), result([])); });
  it("文字列は空の結果", () => { assert.deepEqual(parse("x"), result([])); });

  describe("配信中の件数の上限（500 件）", () => {
    const lockups = (count) => Array.from({ length: count }, (_, i) => lockup(uc(i)));
    const ids = (count) => Array.from({ length: count }, (_, i) => uc(i));
    it("499 件はそのまま", () => { assert.deepEqual(parse(lockups(499)), result(ids(499))); });
    it("500 件はそのまま", () => { assert.deepEqual(parse(lockups(500)), result(ids(500))); });
    it("600 件は 500 件で打ち切る", () => { assert.deepEqual(parse(lockups(600)), result(ids(500))); });
  });

  describe("走査の深さ", () => {
    it("深さ 40 の lockup は走査する", () => { assert.deepEqual(parse(nested(40)), result([uc(1)])); });
    it("深さ 41 の lockup は走査しない", () => { assert.deepEqual(parse(nested(41)), result([])); });
    it("深すぎる入れ子は走査しない", () => { assert.deepEqual(parse(nested(60)), result([])); });
  });
});
