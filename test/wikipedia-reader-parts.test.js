"use strict";
// wikipedia-reader.js の部品（目次・目次の現在位置・画像の表示用 canvas・参照のプレビュー・言語メニューの代替）。
// 押し下げ判定: どのテストも実ノードの生成・属性・イベントが対象で、src に純粋関数が無いため「残す」。
// 取り出し候補（報告のみ）: allowedImageSource（URL → 真偽）、buildContents 内の見出し署名の組み立て、
// showReference 内の「脚注リンクか」の判定（URL → 対象 id）。
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadWikipediaReader, buildArticlePage, el, FakeText } = require("./_wikipedia-harness");

const P = "__cpa-wiki-";
const FLOATING = "(min-width: 1400px)";
const BASE = "https://ja.wikipedia.org/wiki/Test";

const heading = (doc, tag, { id, headline, text, editsection, childId } = {}) => {
  const node = el(doc, tag, { id });
  if (headline !== undefined) node.append(el(doc, "span", { classes: ["mw-headline"], text: headline }));
  if (text !== undefined) node.append(new FakeText(text));
  if (editsection) node.append(el(doc, "span", { classes: ["mw-editsection"], text: editsection }));
  if (childId) node.append(el(doc, "span", { id: childId }));
  return node;
};

const setupContents = (headings, loadOptions = {}) => {
  const env = loadWikipediaReader(loadOptions);
  env.messages = { wikipediaContents: "Contents", wikipediaReference: "Reference", wikipediaImage: "Image" };
  const list = headings(env.doc);
  const page = buildArticlePage(env.doc, { headings: list });
  env.fns.listeners = new AbortController();
  return { env, doc: env.doc, page, fns: env.fns, list };
};
const oneHeading = (d) => [heading(d, "h2", { id: "a", headline: "A" })];
const tocShape = (fns) => fns.contents.children[1].children[0].children.map((li) => ({
  sub: li.classList.contains(`${P}toc-sub`), href: li.children[0].href, text: li.children[0].textContent,
}));
const firstLink = (fns) => fns.contents.children[1].children[0].children[0].children[0];

describe("wikipedia-reader.js parts", () => {
  describe("buildContents", () => {
    it("見出しから目次の折りたたみを作り、body の末尾へ置いて html に印を付ける", () => {
      const { fns, doc } = setupContents(oneHeading);
      fns.buildContents();
      const [summary, nav] = fns.contents.children;
      assert.deepStrictEqual({
        cls: fns.contents.className, summary: summary.textContent, label: nav.getAttribute("aria-label"),
        parent: fns.contents.parentElement === doc.body, html: doc.documentElement.classList.contains(`${P}contents`),
      }, { cls: `${P}toc`, summary: "Contents", label: "Contents", parent: true, html: true });
    });

    it("h2 は通常の項目、h3 は下位の印を付けた項目にする", () => {
      const { fns } = setupContents((d) => [heading(d, "h2", { id: "a", headline: "A" }), heading(d, "h3", { id: "b", headline: "B" })]);
      fns.buildContents();
      assert.deepStrictEqual(tocShape(fns), [{ sub: false, href: "#a", text: "A" }, { sub: true, href: "#b", text: "B" }]);
    });

    it("見出しの文字は .mw-headline を優先する", () => {
      const { fns } = setupContents((d) => [heading(d, "h2", { id: "a", headline: "Headline", text: "ignored" })]);
      fns.buildContents();
      assert.deepStrictEqual(tocShape(fns), [{ sub: false, href: "#a", text: "Headline" }]);
    });

    it(".mw-headline が無ければ、編集リンクを除いた子ノードの文字列を前後の空白を除いて使う", () => {
      const { fns } = setupContents((d) => [heading(d, "h3", { id: "a", text: " Second ", editsection: "[edit]" })]);
      fns.buildContents();
      assert.deepStrictEqual(tocShape(fns), [{ sub: true, href: "#a", text: "Second" }]);
    });

    it("リンクは id を符号化する", () => {
      const { fns } = setupContents((d) => [heading(d, "h2", { id: "a b/c", headline: "A" })]);
      fns.buildContents();
      assert.equal(firstLink(fns).href, "#a%20b%2Fc");
    });

    it("見出し自身に id が無ければ、子孫の id を使う", () => {
      const { fns, list } = setupContents((d) => [heading(d, "h2", { childId: "inner id" })]);
      fns.buildContents();
      assert.deepStrictEqual({ href: firstLink(fns).href, id: list[0].id }, { href: "#inner%20id", id: "" });
    });

    it("どこにも id が無ければ、位置の番号から採番して見出しへ付ける", () => {
      const { fns, list } = setupContents((d) => [heading(d, "h2", { id: "first", headline: "F" }), heading(d, "h3", { headline: "S" })]);
      fns.buildContents();
      assert.deepStrictEqual({ ids: list.map((h) => h.id), href: tocShape(fns)[1].href }, { ids: ["first", `${P}section-1`], href: `#${P}section-1` });
    });

    it("採番する id が既存の id と重なれば、末尾に - を足して避ける", () => {
      const { fns, doc, list } = setupContents((d) => [heading(d, "h2", { headline: "A" })]);
      doc.body.append(el(doc, "div", { id: `${P}section-0` }));
      fns.buildContents();
      assert.equal(list[0].id, `${P}section-0-`);
    });

    describe("目次に入れない見出し", () => {
      for (const [name, build] of [
        ["ナビボックスの中", (doc) => el(doc, "div", { classes: ["navbox"] })],
        ["メタデータの中", (doc) => el(doc, "div", { classes: ["metadata"] })],
        ["表の中", (doc) => el(doc, "table")],
      ]) {
        it(name, () => {
          const { fns, doc, page } = setupContents(oneHeading);
          const box = build(doc);
          box.append(heading(doc, "h2", { id: "skip", headline: "Skip" }));
          page.article.append(box);
          fns.buildContents();
          assert.deepStrictEqual(tocShape(fns).map((item) => item.text), ["A"]);
        });
      }
    });

    it("見出しが無ければ目次を作らず、印も付けない", () => {
      const { fns, doc } = setupContents(() => []);
      fns.buildContents();
      assert.deepStrictEqual({ contents: fns.contents, html: doc.documentElement.classList.contains(`${P}contents`) }, { contents: null, html: false });
    });

    it("見出しが無くなれば、以前の目次と印を取り除く", () => {
      const { fns, doc, list } = setupContents(oneHeading);
      fns.buildContents();
      const old = fns.contents;
      list[0].remove();
      fns.buildContents();
      assert.deepStrictEqual({ contents: fns.contents, old: old.isConnected, html: doc.documentElement.classList.contains(`${P}contents`) }, { contents: null, old: false, html: false });
    });

    describe("再実行", () => {
      it("見出しが前回と同じなら目次を作り直さない", () => {
        const { fns } = setupContents(oneHeading);
        fns.buildContents();
        const toc = fns.contents;
        fns.buildContents();
        assert.equal(fns.contents, toc);
      });

      it("見出しが前回と同じなら、項目の見出し参照だけを新しい要素へ付け替える", () => {
        const { fns, page, list } = setupContents(oneHeading);
        fns.buildContents();
        const replacement = heading(page.article.ownerDocument, "h2", { id: "a", headline: "A" });
        list[0].remove();
        page.article.append(replacement);
        fns.buildContents();
        assert.equal(fns.contentsEntries[0].heading, replacement);
      });

      it("目次が外れていれば、見出しが同じでも作り直す", () => {
        const { fns } = setupContents(oneHeading);
        fns.buildContents();
        const old = fns.contents;
        old.remove();
        fns.buildContents();
        assert.deepStrictEqual({ rebuilt: fns.contents !== old, connected: fns.contents.isConnected }, { rebuilt: true, connected: true });
      });

      it("見出しが変わると作り直し、項目も増える", () => {
        const { fns, doc, page } = setupContents(oneHeading);
        fns.buildContents();
        const old = fns.contents;
        page.article.append(heading(doc, "h2", { id: "b", headline: "B" }));
        fns.buildContents();
        assert.deepStrictEqual({ rebuilt: fns.contents !== old, old: old.isConnected, items: tocShape(fns).map((i) => i.text) }, { rebuilt: true, old: false, items: ["A", "B"] });
      });

      it("作り直しでも、利用者が閉じた状態を引き継ぐ", () => {
        const { fns, doc, page } = setupContents(oneHeading, { media: { [FLOATING]: true } });
        fns.buildContents();
        fns.contents.open = false;
        page.article.append(heading(doc, "h2", { id: "b", headline: "B" }));
        fns.buildContents();
        assert.equal(fns.contents.open, false);
      });

      it("初回の開閉は、広い画面なら開く", () => {
        const { fns } = setupContents(oneHeading, { media: { [FLOATING]: true } });
        fns.buildContents();
        assert.equal(fns.contents.open, true);
      });

      it("初回の開閉は、狭い画面なら閉じる", () => {
        const { fns } = setupContents(oneHeading);
        fns.buildContents();
        assert.equal(fns.contents.open, false);
      });
    });

    describe("採番した id の後始末", () => {
      it("記事から消えた見出しに自分が付けた id は外し、採番の記録も捨てる", () => {
        const { fns, list } = setupContents((d) => [heading(d, "h2", { headline: "A" }), heading(d, "h2", { id: "own", headline: "B" })]);
        fns.buildContents();
        const assigned = list[0];
        assigned.remove();
        fns.buildContents();
        assert.deepStrictEqual({ id: assigned.id, recorded: fns.assignedIds.has(assigned), other: list[1].id }, { id: "", recorded: false, other: "own" });
      });

      it("消えた見出しの id をサイトが付け替えていれば、その id は外さない", () => {
        const { fns, list } = setupContents((d) => [heading(d, "h2", { headline: "A" })]);
        fns.buildContents();
        list[0].id = "site-owned";
        list[0].remove();
        fns.buildContents();
        assert.deepStrictEqual({ id: list[0].id, recorded: fns.assignedIds.has(list[0]) }, { id: "site-owned", recorded: false });
      });

      it("記事に残っている見出しの id は外さない", () => {
        const { fns, list } = setupContents((d) => [heading(d, "h2", { headline: "A" })]);
        fns.buildContents();
        fns.buildContents();
        assert.equal(list[0].id, `${P}section-0`);
      });
    });

    describe("項目を選ぶ", () => {
      it("常設できない幅では目次を閉じる", () => {
        const { fns } = setupContents(oneHeading);
        fns.buildContents();
        fns.contents.open = true;
        firstLink(fns).dispatch("click");
        assert.equal(fns.contents.open, false);
      });

      it("常設できる幅では開いたままにする", () => {
        const { fns } = setupContents(oneHeading, { media: { [FLOATING]: true } });
        fns.buildContents();
        firstLink(fns).dispatch("click");
        assert.equal(fns.contents.open, true);
      });
    });

    it("目次の開閉（toggle）で現在位置の再計算を1回予約する", () => {
      const { env, fns } = setupContents(oneHeading);
      fns.buildContents();
      env.frames.length = 0;
      fns.contents.dispatch("toggle");
      assert.equal(env.frames.length, 1);
    });
  });

  describe("scheduleContentsPosition", () => {
    const positioned = (tops, options = {}) => {
      const ctx = setupContents((d) => tops.map((top, i) => {
        const h = heading(d, "h2", { id: `h${i}`, headline: `H${i}` });
        h.rect = { top, bottom: top + 20, left: 0, right: 0, width: 0, height: 20 };
        return h;
      }), options);
      ctx.fns.buildContents();
      ctx.links = ctx.fns.contentsEntries.map((entry) => entry.link);
      ctx.current = () => ctx.links.map((link) => link.getAttribute("aria-current"));
      ctx.env.frames.length = 0;
      return ctx;
    };
    const run = (ctx, reveal) => { ctx.fns.scheduleContentsPosition(reveal); ctx.env.flushFrames(); };
    const scrollable = (ctx, { navTop = 0, navBottom = 100, itemTop, itemBottom, overflowY = "auto", scrollHeight = 500, clientHeight = 100 }) => {
      const nav = ctx.fns.contents.children[1];
      nav.rect = { top: navTop, bottom: navBottom };
      nav.scrollHeight = scrollHeight;
      nav.clientHeight = clientHeight;
      nav.scrollTop = 0;
      ctx.env.styles.set(nav, { overflowY });
      ctx.links[0].rect = { top: itemTop, bottom: itemBottom };
      return nav;
    };
    const scrolled = (options, open = true) => {
      const ctx = positioned([0]);
      ctx.fns.contents.open = open;
      const nav = scrollable(ctx, options);
      run(ctx);
      return nav.scrollTop;
    };

    describe("現在の項目", () => {
      it("基準線（高さの2割・最大160px）以上にある最後の見出しの項目へ aria-current を付ける", () => {
        const ctx = positioned([-500, 100, 400]);
        run(ctx);
        assert.deepStrictEqual(ctx.current(), [null, "location", null]);
      });

      it("基準線ちょうどの見出しは選ぶ", () => {
        const ctx = positioned([160, 161]);
        run(ctx);
        assert.deepStrictEqual(ctx.current(), ["location", null]);
      });

      it("基準線のすぐ外（161px）の見出しだけなら何も選ばない", () => {
        const ctx = positioned([161, 400]);
        run(ctx);
        assert.deepStrictEqual(ctx.current(), [null, null]);
      });

      it("記事から外れた見出しは選ばない", () => {
        const ctx = positioned([-500, 100]);
        ctx.fns.contentsEntries[1].heading.remove();
        run(ctx);
        assert.deepStrictEqual(ctx.current(), ["location", null]);
      });

      it("選択が移ると前の項目から印を外す", () => {
        const ctx = positioned([-500, 100]);
        run(ctx);
        ctx.fns.contentsEntries[1].heading.rect = { top: 900, bottom: 920 };
        run(ctx);
        assert.deepStrictEqual(ctx.current(), ["location", null]);
      });

      it("どの見出しも基準線に届かなくなれば、前の項目の印を外して何も選ばない", () => {
        const ctx = positioned([-500, 100]);
        run(ctx);
        ctx.fns.contentsEntries[0].heading.rect = { top: 900, bottom: 920 };
        ctx.fns.contentsEntries[1].heading.rect = { top: 900, bottom: 920 };
        run(ctx);
        assert.deepStrictEqual(ctx.current(), [null, null]);
      });
    });

    describe("文書の最下部", () => {
      it("最下部まで来たら、基準線に届いていなくても最後の項目を選ぶ", () => {
        const ctx = positioned([300, 500]);
        ctx.env.window.scrollY = 100;
        ctx.env.doc.documentElement.scrollHeight = 902;
        run(ctx);
        assert.deepStrictEqual(ctx.current(), [null, "location"]);
      });

      it("最下部の判定は 2px の余裕まで（余裕の外では選ばない）", () => {
        const ctx = positioned([300, 500]);
        ctx.env.window.scrollY = 100;
        ctx.env.doc.documentElement.scrollHeight = 903;
        run(ctx);
        assert.deepStrictEqual(ctx.current(), [null, null]);
      });

      it("先頭（scrollY 0）では最下部の判定が働かない", () => {
        const ctx = positioned([300, 500]);
        ctx.env.doc.documentElement.scrollHeight = 0;
        run(ctx);
        assert.deepStrictEqual(ctx.current(), [null, null]);
      });
    });

    describe("予約", () => {
      it("目次が無ければ予約しない", () => {
        const env = loadWikipediaReader();
        env.fns.scheduleContentsPosition();
        assert.equal(env.frames.length, 0);
      });

      it("予約済みなら二重に予約しない", () => {
        const ctx = positioned([0]);
        ctx.fns.scheduleContentsPosition();
        ctx.fns.scheduleContentsPosition();
        assert.equal(ctx.env.frames.length, 1);
      });

      it("実行時に目次が外れていれば何もしない", () => {
        const ctx = positioned([0]);
        ctx.fns.scheduleContentsPosition();
        ctx.fns.contents.remove();
        ctx.env.flushFrames();
        assert.deepStrictEqual(ctx.current(), [null]);
      });
    });

    describe("目次内のスクロール", () => {
      it("選んだ項目が下にはみ出せば、余白 8px を空けて下へスクロールする", () => {
        assert.equal(scrolled({ itemTop: 300, itemBottom: 320 }), 228);
      });

      it("選んだ項目が上にはみ出せば、余白 8px を空けて上へスクロールする", () => {
        assert.equal(scrolled({ itemTop: -50, itemBottom: -30 }), -58);
      });

      it("余白の内側にある項目はスクロールしない", () => {
        assert.equal(scrolled({ itemTop: 10, itemBottom: 90 }), 0);
      });

      it("上の余白 8px ちょうどの項目はスクロールしない", () => {
        assert.equal(scrolled({ itemTop: 8, itemBottom: 92 }), 0);
      });

      it("上の余白をすぐ外れた（7px）項目は 1px だけ上へスクロールする", () => {
        assert.equal(scrolled({ itemTop: 7, itemBottom: 50 }), -1);
      });

      it("下の余白 8px ちょうどの項目はスクロールしない", () => {
        assert.equal(scrolled({ itemTop: 50, itemBottom: 92 }), 0);
      });

      it("下の余白をすぐ外れた（93px）項目は 1px だけ下へスクロールする", () => {
        assert.equal(scrolled({ itemTop: 50, itemBottom: 93 }), 1);
      });

      it("目次が閉じていればスクロールしない", () => {
        assert.equal(scrolled({ itemTop: 300, itemBottom: 320 }, false), 0);
      });

      it("スクロール領域でない（overflow が visible）ならスクロールしない", () => {
        assert.equal(scrolled({ itemTop: 300, itemBottom: 320, overflowY: "visible" }), 0);
      });

      it("内容が領域に収まっていればスクロールしない", () => {
        assert.equal(scrolled({ itemTop: 300, itemBottom: 320, scrollHeight: 100 }), 0);
      });

      it("左レールがスクロール領域ならレールを優先してスクロールする", () => {
        const ctx = positioned([0]);
        const rail = el(ctx.doc, "aside", { classes: [`${P}rail`] });
        ctx.doc.body.append(rail);
        rail.append(ctx.fns.contents);
        ctx.fns.contents.open = true;
        const nav = scrollable(ctx, { itemTop: 300, itemBottom: 320 });
        rail.rect = { top: 0, bottom: 200 };
        Object.assign(rail, { scrollHeight: 900, clientHeight: 200, scrollTop: 0 });
        ctx.env.styles.set(rail, { overflowY: "scroll" });
        run(ctx);
        assert.deepStrictEqual({ rail: rail.scrollTop, nav: nav.scrollTop }, { rail: 128, nav: 0 });
      });

      it("同じ項目のままなら再スクロールしない", () => {
        const ctx = positioned([0]);
        ctx.fns.contents.open = true;
        const nav = scrollable(ctx, { itemTop: 300, itemBottom: 320 });
        run(ctx);
        nav.scrollTop = 0;
        run(ctx);
        assert.equal(nav.scrollTop, 0);
      });

      it("reveal 指定があれば同じ項目でも追従する", () => {
        const ctx = positioned([0]);
        ctx.fns.contents.open = true;
        const nav = scrollable(ctx, { itemTop: 300, itemBottom: 320 });
        run(ctx);
        nav.scrollTop = 0;
        run(ctx, true);
        assert.equal(nav.scrollTop, 228);
      });
    });
  });

  describe("makeImageCanvas", () => {
    const imageSource = (extra = {}) => ({
      complete: true, naturalWidth: 800, naturalHeight: 400, currentSrc: "", src: "https://upload.wikimedia.org/a.png", alt: "Alt", ...extra,
    });
    const drawable = (env) => { const draws = []; env.doc.canvasContext = { drawImage: (...args) => draws.push(args) }; return draws; };
    const make = (source, maxEdge = 100) => {
      const env = loadWikipediaReader();
      env.messages = { wikipediaImage: "Image" };
      const draws = drawable(env);
      return { canvas: env.fns.makeImageCanvas(source, maxEdge), draws };
    };

    describe("作らない画像", () => {
      for (const [name, source] of [
        ["読み込み前", imageSource({ complete: false })],
        ["幅 0", imageSource({ naturalWidth: 0 })],
        ["高さ 0", imageSource({ naturalHeight: 0 })],
        ["http の取得元", imageSource({ src: "http://upload.wikimedia.org/a.png" })],
        ["許可外のホスト", imageSource({ src: "https://example.com/a.png" })],
        ["wikipedia.org に似たホスト", imageSource({ src: "https://evilwikipedia.org/a.png" })],
        ["URL として壊れた取得元", imageSource({ src: "not a url" })],
        ["currentSrc が許可外（src が許可でも currentSrc を見る）", imageSource({ src: "https://upload.wikimedia.org/a.png", currentSrc: "https://example.com/b.png" })],
      ]) {
        it(`${name}は null`, () => {
          assert.equal(make(source).canvas, null);
        });
      }
    });

    describe("許可する取得元", () => {
      for (const [name, source] of [
        ["upload.wikimedia.org", imageSource()],
        ["thumb.wikimedia.org", imageSource({ src: "https://thumb.wikimedia.org/a.png" })],
        ["各言語版 wikipedia.org", imageSource({ src: "https://ja.wikipedia.org/a.png" })],
        ["許可外の src より許可された currentSrc", imageSource({ src: "https://example.com/a.png", currentSrc: "https://upload.wikimedia.org/b.png" })],
      ]) {
        it(`${name}は canvas を作る`, () => {
          assert.equal(make(source).canvas !== null, true);
        });
      }
    });

    describe("寸法", () => {
      it("長辺を上限へ縮め、縮めた寸法で描く", () => {
        const { canvas, draws } = make(imageSource(), 200);
        assert.deepStrictEqual({ size: [canvas.width, canvas.height], draw: draws.map((d) => d.slice(1)) }, { size: [200, 100], draw: [[0, 0, 200, 100]] });
      });

      it("長辺が上限ちょうどなら縮めない", () => {
        const { canvas } = make(imageSource({ naturalWidth: 400, naturalHeight: 200 }), 400);
        assert.deepStrictEqual([canvas.width, canvas.height], [400, 200]);
      });

      it("長辺が上限より小さければ元より大きくしない", () => {
        const { canvas } = make(imageSource({ naturalWidth: 50, naturalHeight: 30 }), 400);
        assert.deepStrictEqual([canvas.width, canvas.height], [50, 30]);
      });

      it("縦長は高さを長辺として縮める", () => {
        const { canvas } = make(imageSource({ naturalWidth: 100, naturalHeight: 400 }), 200);
        assert.deepStrictEqual([canvas.width, canvas.height], [50, 200]);
      });

      it("縮めた寸法は四捨五入する", () => {
        const { canvas } = make(imageSource({ naturalWidth: 1000, naturalHeight: 333 }), 100);
        assert.deepStrictEqual([canvas.width, canvas.height], [100, 33]);
      });
    });

    describe("属性", () => {
      it("role=img と、alt を aria-label にする", () => {
        const { canvas } = make(imageSource());
        assert.deepStrictEqual([canvas.getAttribute("role"), canvas.getAttribute("aria-label")], ["img", "Alt"]);
      });

      it("alt が空なら既定の文言を aria-label にする", () => {
        const { canvas } = make(imageSource({ alt: "" }));
        assert.equal(canvas.getAttribute("aria-label"), "Image");
      });
    });

    it("2D コンテキストが得られなければ null", () => {
      const env = loadWikipediaReader();
      assert.equal(env.fns.makeImageCanvas(imageSource(), 100), null);
    });

    it("描画が失敗すれば null", () => {
      const env = loadWikipediaReader();
      env.doc.canvasContext = { drawImage: () => { throw new Error("tainted"); } };
      assert.equal(env.fns.makeImageCanvas(imageSource(), 100), null);
    });
  });

  describe("showReference", () => {
    // ハーネスの textContent は子から組み立てないため、テキストノードも持たせ、カードは子の文字列をつないで読む。
    const filled = (node, text) => { node.textContent = text; node.replaceChildren(); node.append(new FakeText(text)); return node; };
    const shown = (node) => node.childNodes.map((child) => child.textContent).join("");
    const referencePage = (options = {}) => {
      const env = loadWikipediaReader(options);
      env.messages = { wikipediaReference: "Reference" };
      const { doc } = env;
      const note = el(doc, "li", { id: "cite_note-1", children: [filled(el(doc, "span", { classes: ["reference-text"] }), "  Source text  ")] });
      doc.body.append(note);
      const anchor = el(doc, "a");
      anchor.href = `${env.location.origin}${env.location.pathname}#cite_note-1`;
      anchor.rect = { left: 40, bottom: 100, top: 80 };
      doc.body.append(anchor);
      const asides = () => doc.body.children.filter((child) => child.tagName === "ASIDE");
      const link = (href) => { const a = el(doc, "a"); a.href = href; doc.body.append(a); return a; };
      return { env, doc, fns: env.fns, anchor, note, asides, link };
    };

    it("同じページの脚注リンクなら、本文だけを role=note の aside に出し、リンクの下へ置く", () => {
      const { fns, anchor, asides } = referencePage();
      fns.showReference(anchor);
      const [aside] = asides();
      assert.deepStrictEqual({
        cls: aside.className, role: aside.getAttribute("role"), label: aside.getAttribute("aria-label"), text: shown(aside),
        left: aside.style.left, top: aside.style.top, anchor: fns.referenceAnchor === anchor,
      }, { cls: `${P}reference`, role: "note", label: "Reference", text: "  Source text  ", left: "40px", top: "108px", anchor: true });
    });

    it("左端からはみ出す位置は、画面の端から 8px 内側へ収める", () => {
      const { fns, anchor, asides } = referencePage();
      anchor.rect = { left: -50, bottom: 100, top: 80 };
      fns.showReference(anchor);
      assert.equal(asides()[0].style.left, "8px");
    });

    it("右端からはみ出す位置は、画面の端から 8px 内側へ収める", () => {
      const { fns, anchor, asides } = referencePage();
      anchor.rect = { left: 5000, bottom: 100, top: 80 };
      fns.showReference(anchor);
      assert.equal(asides()[0].style.left, "1272px");
    });

    it("上端に近い位置は 8px まで寄せる", () => {
      const { fns, anchor, asides } = referencePage();
      anchor.rect = { left: 40, bottom: -50, top: -70 };
      fns.showReference(anchor);
      assert.equal(asides()[0].style.top, "8px");
    });

    it("下端からはみ出す位置は、画面の端から 8px 内側へ収める", () => {
      const { fns, anchor, asides } = referencePage();
      anchor.rect = { left: 40, bottom: 5000, top: 0 };
      fns.showReference(anchor);
      assert.equal(asides()[0].style.top, "792px");
    });

    it("本文は 1800 文字までに切る", () => {
      const { fns, anchor, note, asides } = referencePage();
      filled(note.children[0], "x".repeat(2000));
      fns.showReference(anchor);
      assert.equal(shown(asides()[0]).length, 1800);
    });

    it("本文がちょうど 1800 文字なら切らない", () => {
      const { fns, anchor, note, asides } = referencePage();
      filled(note.children[0], "x".repeat(1800));
      fns.showReference(anchor);
      assert.equal(shown(asides()[0]).length, 1800);
    });

    it("同じリンクを続けて指しても作り直さず、隠す予約だけを取り消す", () => {
      const { env, fns, anchor, asides } = referencePage();
      fns.showReference(anchor);
      const [first] = asides();
      fns.onReferenceLeave({ target: anchor });
      fns.showReference(anchor);
      assert.deepStrictEqual({ count: asides().length, same: asides()[0] === first, cancelled: env.timeouts[0].cancelled }, { count: 1, same: true, cancelled: true });
    });

    it("別のリンクへ移ると前のプレビューを閉じて差し替える", () => {
      const { doc, fns, anchor, asides } = referencePage();
      fns.showReference(anchor);
      const [first] = asides();
      const other = el(doc, "a");
      other.href = anchor.href;
      other.rect = { left: 10, bottom: 10, top: 0 };
      doc.body.append(other);
      fns.showReference(other);
      assert.deepStrictEqual({ count: asides().length, replaced: asides()[0] !== first, old: first.isConnected, anchor: fns.referenceAnchor === other }, { count: 1, replaced: true, old: false, anchor: true });
    });

    describe("プレビューしないリンク", () => {
      for (const [name, href] of [
        ["別ページ", "https://ja.wikipedia.org/wiki/Other#cite_note-1"],
        ["別オリジン", "https://en.wikipedia.org/wiki/Test#cite_note-1"],
        ["別クエリ", `${BASE}?x=1#cite_note-1`],
        ["ハッシュ無し", BASE],
        ["壊れた URL", "::bad"],
        ["壊れた符号化", `${BASE}#%E0%A4%A`],
        ["存在しない id", `${BASE}#missing`],
      ]) {
        it(`${name}`, () => {
          const { fns, asides, link } = referencePage();
          fns.showReference(link(href));
          assert.deepStrictEqual({ asides: asides().length, reference: fns.reference }, { asides: 0, reference: null });
        });
      }
    });

    describe("プレビューしない対象", () => {
      it("脚注・参照文でない要素", () => {
        const { fns, doc, asides, link } = referencePage();
        doc.body.append(el(doc, "div", { id: "plain", text: "text" }));
        fns.showReference(link(`${BASE}#plain`));
        assert.equal(asides().length, 0);
      });

      it("本文が空の脚注", () => {
        const { fns, doc, asides, link } = referencePage();
        doc.body.append(el(doc, "li", { id: "cite_note-empty", children: [el(doc, "span", { classes: ["reference-text"], text: "  " })] }));
        fns.showReference(link(`${BASE}#cite_note-empty`));
        assert.equal(asides().length, 0);
      });
    });

    it(".reference-text を持たない脚注は、その要素自身の文字列を出す", () => {
      const { fns, doc, asides, link } = referencePage();
      doc.body.append(filled(el(doc, "li", { id: "cite_note-2" }), " Plain note "));
      fns.showReference(link(`${BASE}#cite_note-2`));
      assert.equal(shown(asides()[0]), " Plain note ");
    });

    it("id が脚注でなくても、.reference-text を持つ要素なら出す", () => {
      const { fns, doc, asides, link } = referencePage();
      doc.body.append(filled(el(doc, "span", { id: "refspan", classes: ["reference-text"] }), " Span note "));
      fns.showReference(link(`${BASE}#refspan`));
      assert.equal(shown(asides()[0]), " Span note ");
    });

    it("プレビューにポインターが載っている間は閉じず、外れたら閉じる", () => {
      const { env, fns, anchor, asides } = referencePage();
      fns.showReference(anchor);
      const [aside] = asides();
      fns.onReferenceLeave({ target: anchor });
      aside.dispatch("pointerenter");
      const during = { ms: env.timeouts[0].ms, cancelled: env.timeouts[0].cancelled, shown: asides().length };
      aside.dispatch("pointerleave");
      assert.deepStrictEqual({ ...during, after: asides().length, reference: fns.reference }, { ms: 180, cancelled: true, shown: 1, after: 0, reference: null });
    });

    it("リンクを離れた予約が実行されると閉じる", () => {
      const { env, fns, anchor, asides } = referencePage();
      fns.showReference(anchor);
      fns.onReferenceLeave({ target: anchor });
      env.timeouts[0].fn();
      assert.deepStrictEqual({ asides: asides().length, reference: fns.reference }, { asides: 0, reference: null });
    });

    it("表示中でなければ、リンクから離れても予約しない", () => {
      const { env, fns, anchor } = referencePage();
      fns.onReferenceLeave({ target: anchor });
      assert.equal(env.timeouts.length, 0);
    });

    it("別のリンクから離れても予約しない", () => {
      const { env, doc, fns, anchor } = referencePage();
      fns.showReference(anchor);
      fns.onReferenceLeave({ target: el(doc, "a") });
      assert.equal(env.timeouts.length, 0);
    });

    it("リンクが外れていれば、表示位置の計算でプレビューを閉じる", () => {
      const { fns, anchor, asides } = referencePage();
      fns.showReference(anchor);
      anchor.remove();
      fns.positionReference();
      assert.deepStrictEqual({ asides: asides().length, reference: fns.reference }, { asides: 0, reference: null });
    });

    it("プレビューが無いときの表示位置の計算は何も起こさない", () => {
      const { fns, asides } = referencePage();
      fns.positionReference();
      assert.deepStrictEqual({ asides: asides().length, reference: fns.reference }, { asides: 0, reference: null });
    });
  });

  describe("onLanguageFallback", () => {
    const languagePage = (checked = false) => {
      const env = loadWikipediaReader();
      const { doc } = env;
      doc.body.classList.add("mw-interlanguage-selector-disabled");
      const sticky = el(doc, "button", { id: "p-lang-btn-sticky-header" });
      const checkbox = el(doc, "input", { id: "p-lang-btn-checkbox" });
      checkbox.checked = checked;
      const menu = el(doc, "div", { id: "p-lang-btn", children: [checkbox] });
      menu.rect = { top: 300 };
      const stickyHeader = el(doc, "div", { id: "vector-sticky-header" });
      stickyHeader.rect = { height: 50 };
      doc.body.append(sticky, menu, stickyHeader);
      env.window.scrollY = 1000;
      const event = { target: sticky, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
      return { env, doc, fns: env.fns, sticky, checkbox, event };
    };

    it("固定ヘッダーの言語ボタンを押すと、イベントを止めて標準メニューへスクロールし、フォーカスして開く", () => {
      const { env, fns, checkbox, event } = languagePage();
      fns.onLanguageFallback(event);
      assert.deepStrictEqual({
        prevented: event.prevented, stopped: event.stopped, scrolls: env.scrolls,
        focused: checkbox.ownerDocument.activeElement === checkbox, clicks: checkbox.clicks,
      }, { prevented: true, stopped: true, scrolls: [{ top: 1234, behavior: "instant" }], focused: true, clicks: 1 });
    });

    it("標準メニューが既に開いていれば、クリックし直さない", () => {
      const { fns, checkbox, event } = languagePage(true);
      fns.onLanguageFallback(event);
      assert.equal(checkbox.clicks, undefined);
    });

    it("固定ヘッダーが無ければ余白だけを引いてスクロールする", () => {
      const { env, fns, doc, event } = languagePage();
      doc.getElementById("vector-sticky-header").remove();
      fns.onLanguageFallback(event);
      assert.deepStrictEqual(env.scrolls, [{ top: 1284, behavior: "instant" }]);
    });

    describe("何もしない", () => {
      const cases = [
        ["言語セレクターが有効なページ", (c) => c.doc.body.classList.remove("mw-interlanguage-selector-disabled")],
        ["固定ヘッダーの外のクリック", (c) => { c.event.target = c.checkbox; }],
        ["closest を持たない対象", (c) => { c.event.target = {}; }],
        ["チェックボックスが無い", (c) => c.checkbox.remove()],
        ["チェックボックスが無効", (c) => { c.checkbox.disabled = true; }],
      ];
      for (const [name, arrange] of cases) {
        it(`${name}`, () => {
          const ctx = languagePage();
          arrange(ctx);
          ctx.fns.onLanguageFallback(ctx.event);
          assert.deepStrictEqual({ prevented: ctx.event.prevented, stopped: ctx.event.stopped, scrolls: ctx.env.scrolls, clicks: ctx.checkbox.clicks }, { prevented: false, stopped: false, scrolls: [], clicks: undefined });
        });
      }
    });
  });
});
