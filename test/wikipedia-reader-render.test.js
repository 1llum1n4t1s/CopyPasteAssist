"use strict";
// wikipedia-reader.js の render（設定を html の印・スタイル・レイアウト・目次・各種 listener へ反映する）と後始末。
// 押し下げ判定: どのテストも render が html・DOM・listener へ反映する結果が対象で、src に純粋関数が無いため「残す」。
// 設定値の正規化・マージ（mergeFeatures / normalizeAppearance）は共有ライブラリ側の純粋関数テストが持つ。
// 取り出し候補（報告のみ）: render 内の dark 判定（テーマ名 → 真偽）、@font-face と変数の CSS 組み立て（書体設定 → 文字列）。
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { WikipediaReader, StorageKeys, Actions } = require("./_load-actions");
const { loadWikipediaReader, buildArticlePage, el } = require("./_wikipedia-harness");

const P = "__cpa-wiki-";
const WIDE = "(min-width: 1000px)";
const FLOATING = "(min-width: 1400px)";
const DARK = "(prefers-color-scheme: dark)";
const FACTS_OVERFLOW = "--cpa-wiki-facts-overflow";

const setup = ({ features = {}, appearance = {}, page = {}, media = {}, enabled = true } = {}) => {
  const env = loadWikipediaReader({ media });
  env.messages = { wikipediaSiteMenu: "Menu", wikipediaArticleInfo: "Info", wikipediaDisplaySettings: "Display", wikipediaContents: "Contents", wikipediaReference: "Reference", wikipediaImage: "Image" };
  const doc = env.doc;
  const h2 = el(doc, "h2", { id: "sec", text: "" });
  h2.append(el(doc, "span", { classes: ["mw-headline"], text: "Sec" }));
  const parts = buildArticlePage(doc, { headings: [h2], ...page });
  env.fns.enabled = enabled;
  env.fns.features = WikipediaReader.mergeFeatures(features);
  env.fns.appearance = WikipediaReader.normalizeAppearance(appearance);
  const root = doc.documentElement;
  const classes = () => ["active", "readable", "previews", "dark", "hide-appearance", "narrow", "modern", "contents"].filter((name) => root.classList.contains(P + name));
  return { env, doc, fns: env.fns, page: parts, root, classes };
};
const rendered = (options) => { const ctx = setup(options); ctx.fns.render(); return ctx; };
const appearanceAttrs = (root) => ["theme", "font", "heading-font", "links", "article-style"].map((name) => root.getAttribute(`data-cpa-wiki-${name}`));
const styleText = (appearance) => rendered({ appearance }).doc.head.children[0].textContent;
const faceCount = (text) => (text.match(/@font-face/g) ?? []).length;
const windowListener = (ctx, type) => ctx.env.windowListeners.find((l) => l.type === type).fn;
const mediaListener = (ctx, query) => ctx.env.mediaListeners.find((l) => l.query === query).fn;
const withLanguageMenu = (ctx, checked) => {
  ctx.doc.body.classList.add("mw-interlanguage-selector-disabled");
  const checkbox = el(ctx.doc, "input", { id: "p-lang-btn-checkbox" });
  checkbox.checked = checked;
  ctx.doc.body.append(checkbox);
  return checkbox;
};
const referenceLink = (ctx) => {
  const note = el(ctx.doc, "li", { id: "cite_note-1", children: [el(ctx.doc, "span", { classes: ["reference-text"], text: "Ref" })] });
  const anchor = el(ctx.doc, "a");
  anchor.href = "https://ja.wikipedia.org/wiki/Test#cite_note-1";
  ctx.doc.body.append(note, anchor);
  return anchor;
};
const openImage = (ctx, anchor) => {
  ctx.doc.canvasContext = { drawImage() {} };
  ctx.fns.openImage({ closest: () => null, complete: true, naturalWidth: 200, naturalHeight: 100, src: "https://upload.wikimedia.org/a.png", alt: "" }, anchor);
};

describe("wikipedia-reader.js render", () => {
  describe("render の前提", () => {
    it("マスターOFFなら何も反映しない", () => {
      const ctx = rendered({ enabled: false });
      assert.deepStrictEqual({ classes: ctx.classes(), head: ctx.doc.head.children.length }, { classes: [], head: 0 });
    });

    it("記事ではないページでは、付けていた印も後始末する", () => {
      const ctx = setup();
      ctx.doc.body.className = "ns-1 action-view";
      ctx.root.classList.add(`${P}active`);
      ctx.fns.render();
      assert.deepStrictEqual({ classes: ctx.classes(), head: ctx.doc.head.children.length }, { classes: [], head: 0 });
    });

    it("拡張機能が失効していたら無効化して runner を止め、後始末する", () => {
      const ctx = rendered();
      delete ctx.env.chrome.runtime.id;
      ctx.fns.render();
      assert.deepStrictEqual({ enabled: ctx.fns.enabled, calls: ctx.env.runners[0].calls, classes: ctx.classes() }, { enabled: false, calls: ["stop"], classes: [] });
    });
  });

  describe("html の印と属性", () => {
    it("既定の設定では active・readable・previews・modern・contents の印を付ける", () => {
      assert.deepStrictEqual(rendered().classes(), ["active", "readable", "previews", "modern", "contents"]);
    });

    it("既定の設定では外観の属性を付ける", () => {
      assert.deepStrictEqual(appearanceAttrs(rendered().root), ["original", "sans", "inherit", "color", "full"]);
    });

    it("個別機能の設定が、印へ反映される", () => {
      const ctx = rendered({ features: { readableLayout: false, stickyContents: false, linkPreview: false, hideAppearance: true, narrowContent: true } });
      assert.deepStrictEqual(ctx.classes(), ["active", "hide-appearance", "narrow"]);
    });

    it("新レイアウトOFF・目次OFFなら、レイアウトも目次も作らない", () => {
      const ctx = rendered({ features: { readableLayout: false, stickyContents: false } });
      assert.deepStrictEqual({ modern: ctx.fns.modern, contents: ctx.fns.contents }, { modern: null, contents: null });
    });

    it("設定を切り替えると、レイアウトも目次も元へ戻る", () => {
      const ctx = rendered();
      ctx.fns.features = WikipediaReader.mergeFeatures({ readableLayout: false, stickyContents: false });
      ctx.fns.render();
      assert.deepStrictEqual(
        { classes: ctx.classes(), modern: ctx.fns.modern, contents: ctx.fns.contents, shell: ctx.doc.body.children.some((c) => c.className === `${P}shell`) },
        { classes: ["active", "previews"], modern: null, contents: null, shell: false }
      );
    });

    describe("dark の印", () => {
      const cases = [
        ["dracula", { theme: "dracula" }, {}, true],
        ["github-dark", { theme: "github-dark" }, {}, true],
        ["one-light", { theme: "one-light" }, {}, false],
        ["original", { theme: "original" }, {}, false],
        ["自動で OS が暗い", { theme: "auto" }, { [DARK]: true }, true],
        ["自動で OS が明るい", { theme: "auto" }, { [DARK]: false }, false],
        ["明るいテーマ指定は OS が暗くても付けない", { theme: "light" }, { [DARK]: true }, false],
      ];
      for (const [name, appearance, media, expected] of cases) {
        it(`${name}なら${expected ? "付ける" : "付けない"}`, () => {
          assert.equal(rendered({ appearance, media }).classes().includes("dark"), expected);
        });
      }
    });
  });

  describe("スタイル要素", () => {
    describe("書体", () => {
      it("書体を選ばなければ @font-face も書体の変数も宣言しない", () => {
        const css = styleText({});
        assert.deepStrictEqual({ faces: faceCount(css), font: css.includes("--cpa-wiki-font:"), heading: css.includes("--cpa-wiki-heading-font:") }, { faces: 0, font: false, heading: false });
      });

      it("本文と見出しの別々の書体は、4つの @font-face を同梱ファイルから宣言する", () => {
        const css = styleText({ font: "noto-sans-jp", headingFont: "m-plus-2" });
        assert.deepStrictEqual({
          faces: faceCount(css), family: css.includes(`font-family: "${P}noto-sans-jp"`), url: css.includes('url("chrome-extension://ext/src/fonts/wikipedia/NotoSansJP-Bold.woff2")'),
        }, { faces: 4, family: true, url: true });
      });

      it("書体の変数を設定する", () => {
        const css = styleText({ font: "noto-sans-jp", headingFont: "m-plus-2" });
        assert.deepStrictEqual({
          font: css.includes(`--cpa-wiki-font: "${P}noto-sans-jp", system-ui, sans-serif;`),
          heading: css.includes(`--cpa-wiki-heading-font: "${P}m-plus-2", system-ui, sans-serif;`),
        }, { font: true, heading: true });
      });

      it("文字サイズ・幅・行間を変数にする", () => {
        assert.equal(styleText({ fontSize: 20, contentWidth: 800, lineHeight: 1.5 }).includes("--cpa-wiki-size: 20px; --cpa-wiki-width: 800px; --cpa-wiki-line-height: 1.5;"), true);
      });

      it("本文と見出しが同じ書体なら重複して宣言しない", () => {
        assert.equal(faceCount(styleText({ font: "murecho", headingFont: "murecho" })), 2);
      });

      it("見出しだけの書体は、見出しの変数だけを設定する", () => {
        const css = styleText({ headingFont: "line-seed-jp" });
        assert.deepStrictEqual({ faces: faceCount(css), font: css.includes("--cpa-wiki-font:"), heading: css.includes("--cpa-wiki-heading-font:") }, { faces: 2, font: false, heading: true });
      });

      it("本文だけの書体は、本文の変数だけを設定する", () => {
        const css = styleText({ font: "murecho" });
        assert.deepStrictEqual({ faces: faceCount(css), font: css.includes("--cpa-wiki-font:"), heading: css.includes("--cpa-wiki-heading-font:") }, { faces: 2, font: true, heading: false });
      });
    });

    describe("要素の管理", () => {
      it("スタイル要素は1つだけ作り、再描画で増やさない", () => {
        const ctx = rendered();
        ctx.fns.render();
        assert.equal(ctx.doc.head.children.length, 1);
      });

      it("設定が変われば同じ要素の内容を更新する", () => {
        const ctx = rendered();
        const style = ctx.doc.head.children[0];
        ctx.fns.appearance = WikipediaReader.normalizeAppearance({ fontSize: 22 });
        ctx.fns.render();
        assert.deepStrictEqual({ same: ctx.doc.head.children[0] === style, size: style.textContent.includes("--cpa-wiki-size: 22px") }, { same: true, size: true });
      });

      it("取り除かれていれば作り直す", () => {
        const ctx = rendered();
        const style = ctx.doc.head.children[0];
        style.remove();
        ctx.fns.render();
        assert.deepStrictEqual({ count: ctx.doc.head.children.length, recreated: ctx.doc.head.children[0] !== style }, { count: 1, recreated: true });
      });
    });
  });

  describe("listener", () => {
    it("最初の render で document・window・メディアクエリへ登録する", () => {
      const ctx = rendered();
      assert.deepStrictEqual([ctx.doc.listeners.map((l) => l.type), ctx.env.windowListeners.map((l) => l.type), ctx.env.mediaListeners.map((l) => [l.query, l.type])], [
        ["click", "click", "pointerover", "focusin", "pointerout", "focusout", "keydown"],
        // 画像のクリックは MediaViewer に譲るため window の bubble で受ける。
        ["popstate", "pagehide", "click", "scroll", "resize", "hashchange", "beforeprint", "afterprint"],
        [[WIDE, "change"], [FLOATING, "change"], [DARK, "change"]],
      ]);
    });

    it("2回目の render では登録を増やさない", () => {
      const ctx = rendered();
      ctx.fns.render();
      assert.deepStrictEqual([ctx.doc.listeners.length, ctx.env.windowListeners.length, ctx.env.mediaListeners.length], [7, 8, 3]);
    });

    it("後始末で signal を中止し、保持を捨てる", () => {
      const ctx = rendered();
      const { signal } = ctx.fns.listeners;
      ctx.fns.cleanup();
      assert.deepStrictEqual({ aborted: signal.aborted, listeners: ctx.fns.listeners }, { aborted: true, listeners: null });
    });
  });

  describe("後始末の復元", () => {
    it("代表画像・標準設定の注記と印・サイトの明暗指定・足した notheme をまとめて戻し、サイトの notheme は残す", () => {
      const ctx = setup({ features: { readableLayout: true }, appearance: { theme: "one-dark" }, page: { infobox: true } });
      const { doc, root, page } = ctx;
      root.classList.add("skin-theme-clientpref-day");
      const link = el(doc, "a", { classes: ["mw-file-description"], children: [el(doc, "img", { attrs: { width: "200" } })] });
      page.infobox.append(link);
      const menu = el(doc, "div", { id: "skin-client-prefs-skin-theme" });
      const own = el(doc, "div", { classes: ["notheme"] });
      const frame = el(doc, "div", { attrs: { style: 'background-image:url("a.png")' } });
      ctx.env.styles.set(frame, { get backgroundImage() { return frame.classList.contains("notheme") ? 'url("a.png")' : "none"; } });
      doc.body.append(menu);
      page.article.append(own, frame);
      const state = () => ({
        lead: link.parentElement.classList.contains(`${P}lead`), notes: menu.children.length, override: root.classList.contains(`${P}override-theme`),
        night: root.classList.contains("skin-theme-clientpref-night"), notheme: [frame.classList.contains("notheme"), own.classList.contains("notheme")],
      });
      ctx.fns.render();
      const applied = state();
      ctx.fns.cleanup();
      assert.deepStrictEqual([applied, state(), link.parentElement === page.infobox, root.classList.contains("skin-theme-clientpref-day")], [
        { lead: true, notes: 1, override: true, night: true, notheme: [true, true] },
        { lead: false, notes: 0, override: false, night: false, notheme: [false, true] },
        true, true,
      ]);
    });
  });

  describe("目次を閉じるときのフォーカス", () => {
    // 狭い画面で開いた目次。焦点は body（本文のクリックの mousedown 後）にある。
    const opened = () => {
      const ctx = rendered({ features: { stickyContents: true } });
      ctx.fns.contents.open = true;
      return ctx;
    };
    const result = (ctx) => ({ open: ctx.fns.contents.open, onSummary: ctx.doc.activeElement === ctx.fns.contents.firstElementChild });

    it("外側のクリックは閉じるだけで、見出しへフォーカスを移さない", () => {
      const ctx = opened();
      ctx.doc.dispatch("click", { target: ctx.doc.body });
      assert.deepStrictEqual(result(ctx), { open: false, onSummary: false });
    });

    it("Escape は閉じて見出しへフォーカスを戻す", () => {
      const ctx = opened();
      ctx.doc.dispatch("keydown", { key: "Escape", preventDefault() {} });
      assert.deepStrictEqual(result(ctx), { open: false, onSummary: true });
    });
  });

  describe("keydown", () => {
    const press = (ctx, key) => {
      const prevented = [];
      ctx.doc.dispatch("keydown", { key, preventDefault: () => prevented.push(key) });
      return prevented;
    };

    it("Escape 以外のキーでは何もしない", () => {
      const ctx = setup();
      const checkbox = withLanguageMenu(ctx, true);
      ctx.fns.render();
      assert.deepStrictEqual({ prevented: press(ctx, "a"), clicks: checkbox.clicks }, { prevented: [], clicks: undefined });
    });

    it("Escape で表示中の参照プレビューを閉じる", () => {
      const ctx = rendered();
      ctx.fns.showReference(referenceLink(ctx));
      press(ctx, "Escape");
      assert.equal(ctx.fns.reference, null);
    });

    it("Escape で、開いた言語メニューの代替を閉じてフォーカスし、キーの既定動作を止める", () => {
      const ctx = setup();
      const checkbox = withLanguageMenu(ctx, true);
      ctx.fns.render();
      assert.deepStrictEqual({ prevented: press(ctx, "Escape"), clicks: checkbox.clicks, focused: ctx.doc.activeElement === checkbox }, { prevented: ["Escape"], clicks: 1, focused: true });
    });

    it("言語メニューが閉じていれば Escape を奪わない", () => {
      const ctx = setup();
      const checkbox = withLanguageMenu(ctx, false);
      ctx.fns.render();
      assert.deepStrictEqual({ prevented: press(ctx, "Escape"), clicks: checkbox.clicks }, { prevented: [], clicks: undefined });
    });

    it("言語セレクターの代替が無効なページでは Escape を奪わない", () => {
      const ctx = setup();
      const checkbox = withLanguageMenu(ctx, true);
      ctx.doc.body.classList.remove("mw-interlanguage-selector-disabled");
      ctx.fns.render();
      assert.deepStrictEqual({ prevented: press(ctx, "Escape"), clicks: checkbox.clicks }, { prevented: [], clicks: undefined });
    });
  });

  describe("window の listener", () => {
    it("scroll は表示中の参照を閉じる", () => {
      const ctx = rendered();
      ctx.fns.showReference(referenceLink(ctx));
      windowListener(ctx, "scroll")();
      assert.equal(ctx.fns.reference, null);
    });

    it("scroll は現在位置の再計算を1回予約する", () => {
      const ctx = rendered({ page: { infobox: true } });
      ctx.env.flushFrames();
      windowListener(ctx, "scroll")();
      assert.equal(ctx.env.frames.length, 1);
    });

    it("resize は位置・目次・基本情報の再計算を予約する", () => {
      const ctx = rendered({ page: { infobox: true } });
      ctx.env.flushFrames();
      windowListener(ctx, "resize")();
      assert.equal(ctx.env.frames.length, 2);
    });

    it("hashchange は閉じた祖先を辿って目標を開く", () => {
      const ctx = rendered({ page: { infobox: true } });
      const target = el(ctx.doc, "span", { id: "t" });
      ctx.page.infobox.append(target);
      ctx.fns.modern.facts.open = false;
      ctx.env.location.hash = "#t";
      windowListener(ctx, "hashchange")();
      assert.equal(ctx.fns.modern.facts.open, true);
    });

    describe("印刷", () => {
      it("印刷の間だけ基本情報を開く", () => {
        const ctx = rendered({ page: { infobox: true } });
        ctx.fns.modern.facts.open = false;
        windowListener(ctx, "beforeprint")();
        assert.equal(ctx.fns.modern.facts.open, true);
      });

      it("印刷後に元の開閉へ戻す", () => {
        const ctx = rendered({ page: { infobox: true } });
        ctx.fns.modern.facts.open = false;
        windowListener(ctx, "beforeprint")();
        windowListener(ctx, "afterprint")();
        assert.equal(ctx.fns.modern.facts.open, false);
      });

      it("印刷前の記録が無ければ、印刷後に開閉を変えない", () => {
        const ctx = rendered({ page: { infobox: true } });
        ctx.fns.modern.facts.open = true;
        windowListener(ctx, "afterprint")();
        assert.equal(ctx.fns.modern.facts.open, true);
      });

      it("紙の幅へ切り替わっても閉じず、印刷後はまた幅に合わせる", () => {
        const ctx = rendered({ page: { infobox: true } });
        const narrow = () => {
          ctx.env.media[WIDE] = false;
          mediaListener(ctx, WIDE)();
          return ctx.fns.modern.facts.open;
        };
        ctx.fns.modern.facts.open = true;
        windowListener(ctx, "beforeprint")();
        const printing = narrow();
        windowListener(ctx, "afterprint")();
        assert.deepStrictEqual([printing, narrow()], [true, false]);
      });

      it("基本情報が無ければ何もしない", () => {
        const ctx = rendered();
        windowListener(ctx, "beforeprint")();
        windowListener(ctx, "afterprint")();
        assert.equal(ctx.fns.modern.facts, undefined);
      });
    });
  });

  describe("画面幅・配色の変化", () => {
    const withBoth = () => {
      const ctx = rendered({ page: { infobox: true } });
      ctx.fns.contents.open = false;
      ctx.fns.modern.facts.open = false;
      return ctx;
    };

    it("新レイアウトの境界では、目次を既定の開閉へ合わせる", () => {
      const ctx = withBoth();
      ctx.env.media[WIDE] = true;
      mediaListener(ctx, WIDE)();
      assert.equal(ctx.fns.contents.open, true);
    });

    it("新レイアウトの境界では、未操作の基本情報を既定の開閉へ合わせる", () => {
      const ctx = withBoth();
      ctx.env.media[WIDE] = true;
      mediaListener(ctx, WIDE)();
      assert.equal(ctx.fns.modern.facts.open, true);
    });

    it("利用者が基本情報を操作済みなら動かさない", () => {
      const ctx = withBoth();
      ctx.fns.modern.factsTouched = true;
      ctx.env.media[WIDE] = true;
      mediaListener(ctx, WIDE)();
      assert.equal(ctx.fns.modern.facts.open, false);
    });

    it("新レイアウトでは、もう一方（1400px）の境界で目次の開閉を保つ", () => {
      const ctx = withBoth();
      ctx.env.media[FLOATING] = true;
      mediaListener(ctx, FLOATING)();
      assert.equal(ctx.fns.contents.open, false);
    });

    it("従来の浮動目次（新レイアウトOFF）では、1400px の境界で目次を合わせる", () => {
      const ctx = rendered({ features: { readableLayout: false } });
      ctx.fns.contents.open = false;
      ctx.env.media[FLOATING] = true;
      mediaListener(ctx, FLOATING)();
      assert.equal(ctx.fns.contents.open, true);
    });

    it("従来の浮動目次では、1000px の境界で目次の開閉を保つ", () => {
      const ctx = rendered({ features: { readableLayout: false } });
      ctx.fns.contents.open = false;
      ctx.env.media[FLOATING] = true;
      mediaListener(ctx, WIDE)();
      assert.equal(ctx.fns.contents.open, false);
    });

    it("目次が無ければ境界を跨いでも何も起こさない", () => {
      const ctx = rendered({ features: { stickyContents: false } });
      ctx.env.media[WIDE] = true;
      mediaListener(ctx, WIDE)();
      assert.equal(ctx.fns.contents, null);
    });

    it("自動テーマのときは、配色の変化で再描画を予約する", () => {
      const ctx = rendered({ appearance: { theme: "auto" } });
      mediaListener(ctx, DARK)();
      assert.deepStrictEqual(ctx.env.runners[0].calls, ["render"]);
    });

    it("テーマを固定していれば、配色の変化で再描画を予約しない", () => {
      const ctx = rendered({ appearance: { theme: "light" } });
      mediaListener(ctx, DARK)();
      assert.deepStrictEqual(ctx.env.runners[0].calls, []);
    });
  });

  describe("目次とサイトメニュー", () => {
    it("目次は新レイアウトの左レールへ入れる", () => {
      const ctx = rendered();
      assert.equal(ctx.fns.contents.parentElement, ctx.fns.modern.rail);
    });

    it("目次があり未固定なら、サイトメニューは閉じる", () => {
      const ctx = rendered();
      assert.deepStrictEqual({ open: ctx.fns.modern.siteMenu.open, hasContents: ctx.fns.modern.hasContents, pinned: ctx.fns.modern.menuPinned }, { open: false, hasContents: true, pinned: false });
    });

    it("目次が無ければ、サイトメニューは開く", () => {
      const ctx = rendered({ features: { stickyContents: false } });
      assert.deepStrictEqual({ open: ctx.fns.modern.siteMenu.open, hasContents: ctx.fns.modern.hasContents }, { open: true, hasContents: false });
    });

    it("メニューが固定済みなら、目次があっても開く", () => {
      const ctx = setup();
      ctx.page.nativeMenu.append(el(ctx.doc, "div", { id: "vector-main-menu-pinned-container", children: [el(ctx.doc, "div")] }));
      ctx.fns.render();
      assert.deepStrictEqual({ open: ctx.fns.modern.siteMenu.open, pinned: ctx.fns.modern.menuPinned }, { open: true, pinned: true });
    });

    it("左メニューが無いページでも render できる", () => {
      const ctx = rendered({ page: { menu: false } });
      assert.deepStrictEqual({ siteMenu: ctx.fns.modern.siteMenu, hasContents: ctx.fns.modern.hasContents }, { siteMenu: undefined, hasContents: true });
    });

    it("固定・目次の有無が変わらなければ、利用者の開閉を上書きしない", () => {
      const ctx = rendered();
      ctx.fns.modern.siteMenu.open = true;
      ctx.fns.render();
      assert.equal(ctx.fns.modern.siteMenu.open, true);
    });

    it("目次の有無が変わったときに開閉を更新する", () => {
      const ctx = rendered();
      ctx.fns.features = WikipediaReader.mergeFeatures({ stickyContents: false });
      ctx.fns.render();
      assert.equal(ctx.fns.modern.siteMenu.open, true);
    });
  });

  describe("基本情報の高さの測定", () => {
    it("render 時に測定を予約し、はみ出しが無ければ 0px を設定する", () => {
      const ctx = rendered({ page: { infobox: true } });
      assert.deepStrictEqual({ value: ctx.fns.modern.grid.style.values.get(FACTS_OVERFLOW)[0], scheduled: ctx.env.frames.length > 0 }, { value: "0px", scheduled: true });
    });

    describe("syncFactsOverflow", () => {
      const factsContext = ({ factsBottom, contentBottom, style }) => {
        const ctx = rendered({ page: { infobox: true } });
        const { facts, content, grid } = ctx.fns.modern;
        facts.rect = { bottom: factsBottom };
        content.rect = { bottom: contentBottom };
        ctx.env.styles.set(facts, style);
        ctx.fns.syncFactsOverflow();
        return { ctx, facts, grid, value: () => grid.style.values.get(FACTS_OVERFLOW)[0] };
      };

      it("右列へ張り出す配置のときは、本文からはみ出す高さを切り上げて余白に設定する", () => {
        assert.equal(factsContext({ factsBottom: 1000.2, contentBottom: 900, style: { position: "absolute", marginBottom: "10px" } }).value(), "111px");
      });

      it("下の余白が未指定なら 0 として測る", () => {
        assert.equal(factsContext({ factsBottom: 1000.2, contentBottom: 900, style: { position: "absolute" } }).value(), "101px");
      });

      it("本文に収まっていれば 0px", () => {
        assert.equal(factsContext({ factsBottom: 800, contentBottom: 900, style: { position: "absolute", marginBottom: "10px" } }).value(), "0px");
      });

      it("本文列内に浮かべる配置（absolute 以外）では測らず 0px", () => {
        assert.equal(factsContext({ factsBottom: 1000.2, contentBottom: 900, style: { position: "static", marginBottom: "10px" } }).value(), "0px");
      });

      it("値が変わらなければ設定し直さない", () => {
        const { ctx, grid } = factsContext({ factsBottom: 1000.2, contentBottom: 900, style: { position: "absolute", marginBottom: "10px" } });
        let sets = 0;
        grid.style.setProperty = () => { sets += 1; };
        ctx.fns.syncFactsOverflow();
        assert.equal(sets, 0);
      });

      it("基本情報が無ければ 0px", () => {
        const ctx = rendered();
        ctx.fns.syncFactsOverflow();
        assert.equal(ctx.fns.modern.grid.style.values.get(FACTS_OVERFLOW)[0], "0px");
      });

      it("レイアウトを組み込んでいなければ何もしない", () => {
        const ctx = setup();
        assert.doesNotThrow(() => ctx.fns.syncFactsOverflow());
      });
    });
  });

  describe("プレビューと画像ビューアの閉じ方", () => {
    const withBoth = () => {
      const ctx = rendered();
      const anchor = referenceLink(ctx);
      ctx.fns.showReference(anchor);
      openImage(ctx, anchor);
      return ctx;
    };

    it("設定が変わらなければ表示中の参照も画像も閉じない", () => {
      const ctx = withBoth();
      ctx.fns.render();
      assert.deepStrictEqual({ reference: ctx.fns.reference !== null, image: ctx.fns.imageDialog !== null }, { reference: true, image: true });
    });

    it("リンクプレビューOFFなら表示中の参照を閉じ、画像は閉じない", () => {
      const ctx = withBoth();
      ctx.fns.features = WikipediaReader.mergeFeatures({ linkPreview: false });
      ctx.fns.render();
      assert.deepStrictEqual({ reference: ctx.fns.reference, image: ctx.fns.imageDialog !== null }, { reference: null, image: true });
    });

    it("画像ビューアOFFなら開いた画像を閉じ、参照は閉じない", () => {
      const ctx = withBoth();
      ctx.fns.features = WikipediaReader.mergeFeatures({ imageViewer: false });
      ctx.fns.render();
      assert.deepStrictEqual({ reference: ctx.fns.reference !== null, image: ctx.fns.imageDialog }, { reference: true, image: null });
    });

    it("本文だけの表示なら開いた画像を閉じる", () => {
      const ctx = withBoth();
      ctx.fns.appearance = WikipediaReader.normalizeAppearance({ articleStyle: "text" });
      ctx.fns.render();
      assert.equal(ctx.fns.imageDialog, null);
    });
  });

  describe("cleanup", () => {
    it("付けた印と属性・スタイルをすべて外す", () => {
      const ctx = rendered({ features: { hideAppearance: true, narrowContent: true } });
      ctx.fns.cleanup();
      assert.deepStrictEqual({ classes: ctx.classes(), attrs: appearanceAttrs(ctx.root), head: ctx.doc.head.children.length }, { classes: [], attrs: [null, null, null, null, null], head: 0 });
    });

    it("目次とレイアウトを外し、実ノードを元の位置へ戻す", () => {
      const ctx = rendered();
      ctx.fns.cleanup();
      assert.deepStrictEqual({ contents: ctx.fns.contents, modern: ctx.fns.modern, restored: ctx.page.content.parentElement === ctx.page.inner }, { contents: null, modern: null, restored: true });
    });

    it("表示中の参照を閉じる", () => {
      const ctx = rendered();
      ctx.fns.showReference(referenceLink(ctx));
      ctx.fns.cleanup();
      assert.equal(ctx.fns.reference, null);
    });

    it("開いた画像を閉じる", () => {
      const ctx = rendered();
      openImage(ctx, referenceLink(ctx));
      ctx.fns.cleanup();
      assert.equal(ctx.fns.imageDialog, null);
    });

    it("render していなくても何も起こさない", () => {
      const ctx = setup();
      assert.doesNotThrow(() => ctx.fns.cleanup());
    });
  });

  describe("起動", () => {
    const stored = (ctx, values) => ctx.env.subscriptions[0].onStored(values);

    it("保存値の購読を3つのキーと適用アクションで登録する", () => {
      const ctx = setup({ enabled: false });
      const [subscription] = ctx.env.subscriptions;
      assert.deepStrictEqual({ keys: subscription.keys, action: subscription.applyAction }, {
        keys: [StorageKeys.WIKIPEDIA_ENABLED, StorageKeys.WIKIPEDIA_FEATURES, StorageKeys.WIKIPEDIA_APPEARANCE],
        action: Actions.APPLY_WIKIPEDIA_CS,
      });
    });

    it("保存値が有効なら、設定を取り込んで runner を開始し再描画を予約する", () => {
      const ctx = setup({ enabled: false });
      stored(ctx, { [StorageKeys.WIKIPEDIA_ENABLED]: true, [StorageKeys.WIKIPEDIA_FEATURES]: { linkPreview: false }, [StorageKeys.WIKIPEDIA_APPEARANCE]: { theme: "nord" } });
      assert.deepStrictEqual(
        { enabled: ctx.fns.enabled, linkPreview: ctx.fns.features.linkPreview, theme: ctx.fns.appearance.theme, calls: ctx.env.runners[0].calls },
        { enabled: true, linkPreview: false, theme: "nord", calls: ["start", "render"] }
      );
    });

    it("保存値が無効になれば、runner を止めて印を外す", () => {
      const ctx = rendered();
      stored(ctx, { [StorageKeys.WIKIPEDIA_ENABLED]: false });
      assert.deepStrictEqual({ enabled: ctx.fns.enabled, calls: ctx.env.runners[0].calls, classes: ctx.classes() }, { enabled: false, calls: ["stop"], classes: [] });
    });

    it("保存値が true 以外なら有効にならない", () => {
      const ctx = setup({ enabled: false });
      stored(ctx, { [StorageKeys.WIKIPEDIA_ENABLED]: "yes" });
      assert.deepStrictEqual({ enabled: ctx.fns.enabled, calls: ctx.env.runners[0].calls }, { enabled: false, calls: ["stop"] });
    });

    it("保存値が空なら既定の設定へ戻る", () => {
      const ctx = setup({ enabled: false, features: { linkPreview: false }, appearance: { theme: "nord" } });
      stored(ctx, {});
      assert.deepStrictEqual({ linkPreview: ctx.fns.features.linkPreview, theme: ctx.fns.appearance.theme }, { linkPreview: true, theme: "original" });
    });

    describe("ページの履歴・離脱", () => {
      it("popstate は有効なときだけ再描画を予約する", () => {
        const ctx = setup({ enabled: true });
        windowListener(ctx, "popstate")();
        assert.deepStrictEqual(ctx.env.runners[0].calls, ["render"]);
      });

      it("popstate は無効なら何もしない", () => {
        const ctx = setup({ enabled: false });
        windowListener(ctx, "popstate")();
        assert.deepStrictEqual(ctx.env.runners[0].calls, []);
      });

      it("pagehide は bfcache へ入るとき runner を止めない", () => {
        const ctx = setup();
        windowListener(ctx, "pagehide")({ persisted: true });
        assert.deepStrictEqual(ctx.env.runners[0].calls, []);
      });

      it("pagehide は bfcache 以外で runner を止める", () => {
        const ctx = setup();
        windowListener(ctx, "pagehide")({ persisted: false });
        assert.deepStrictEqual(ctx.env.runners[0].calls, ["stop"]);
      });
    });
  });
});
