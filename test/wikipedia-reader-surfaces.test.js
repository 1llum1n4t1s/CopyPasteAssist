"use strict";

// テーマと食い違う面の置換・省略要素のボタン・サイトの明暗指定・脚注カードの組み直し。
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadWikipediaReader, el, FakeText } = require("./_wikipedia-harness");

const DARK = { panel: "#282c34", soft: "#323843", ink: "#abb2bf", link: "#61afef" };
const SEPIA = { panel: "#f6f0e3", soft: "#ece3d2", ink: "#40382e", link: "#78492e" };
const BLACK = "rgb(32, 33, 34)";

/** 記事の中に要素を作る。style は getComputedStyle の戻り値、text は直下のテキスト。 */
const setup = (theme = "one-dark", tokens = DARK) => {
  const env = loadWikipediaReader();
  const { doc, fns, styles } = env;
  doc.body.className = "ns-0 action-view";
  const article = el(doc, "div", { classes: ["mw-parser-output"] });
  doc.body.append(el(doc, "div", { id: "mw-content-text", children: [article] }));
  styles.set(doc.documentElement, { getPropertyValue: (name) => tokens[name.replace("--cpa-wiki-", "")] ?? "" });
  fns.appearance = { ...fns.appearance, theme };
  const add = (tag, style, { text = "text", parent = article, attrs, classes } = {}) => {
    const node = el(doc, tag, { attrs, classes, text });
    if (text) node.append(new FakeText(text));
    styles.set(node, { display: "block", color: BLACK, backgroundColor: "rgba(0, 0, 0, 0)", ...style });
    parent.append(node);
    return node;
  };
  return { ...env, article, add };
};
const marks = (node) => node.className.split(" ").filter((name) => name.startsWith("__cpa-wiki-"));

describe("wikipedia-reader.js syncSurfaces", () => {
  it("暗いテーマでは白地の箱を面にし、読めない文字へテーマの色を付ける", () => {
    const { fns, add } = setup();
    const box = add("div", { backgroundColor: "rgb(255, 255, 255)" });
    const link = add("a", {}, { parent: box, attrs: { href: "/wiki/A" } });
    fns.syncSurfaces(true);
    assert.deepStrictEqual([marks(box).sort(), marks(link)], [["__cpa-wiki-surface", "__cpa-wiki-t-ink"], ["__cpa-wiki-t-link"]]);
  });

  it("鮮やかな表のセルは色を残し、文字色だけを読める側にする", () => {
    const { fns, add } = setup();
    const cell = add("td", { backgroundColor: "rgb(255, 170, 70)", color: "rgb(255, 255, 255)" });
    fns.syncSurfaces(true);
    assert.deepStrictEqual(marks(cell), ["__cpa-wiki-t-dark"]);
  });

  it("グラデーションの帯は停止色で判定して面にする", () => {
    const { fns, add } = setup();
    const band = add("span", { display: "inline", backgroundImage: "linear-gradient(to right, rgb(210, 231, 255), rgba(210, 231, 255, 0))" });
    fns.syncSurfaces(true);
    assert.ok(marks(band).includes("__cpa-wiki-surface"));
  });

  it("面の置き換えはグラデーションの層だけを抜き、url() の画像は層の位置ごと残す", () => {
    const { fns, add } = setup();
    const url = 'url("https://upload.wikimedia.org/globe.png")';
    const box = add("div", { backgroundColor: "rgb(255, 255, 255)", backgroundImage: url });
    const band = add("div", { backgroundImage: `linear-gradient(to right, rgb(210, 231, 255), rgba(210, 231, 255, 0)), ${url}` });
    fns.syncSurfaces(true);
    assert.deepStrictEqual([marks(box).includes("__cpa-wiki-flat"), box.style.getPropertyValue("--cpa-wiki-bg"), band.style.getPropertyValue("--cpa-wiki-bg")],
      [false, "", `none, ${url}`]);
  });

  // 実 DOM と同じく、style の書き換えが属性の文字列を組み直す要素。
  const styled = (add, before) => {
    const band = add("div", { backgroundImage: "linear-gradient(rgb(255, 255, 255), rgb(255, 255, 255))" });
    if (before !== null) band.setAttribute("style", before);
    band.style = {
      setProperty: (name, value) => band.setAttribute("style", `${(band.getAttribute("style") ?? "").replace(/:(?=\S)/g, ": ")}; ${name}: ${value};`),
      removeProperty: (name) => band.setAttribute("style", band.getAttribute("style").split("; ").filter((part) => !part.startsWith(name)).join("; ")),
    };
    return band;
  };

  it("解除で style 属性を元の文字列へ戻し、元が無ければ属性を消す", () => {
    const { fns, add } = setup();
    const written = styled(add, "color:red"), bare = styled(add, null);
    fns.syncSurfaces(true);
    fns.resetSurfaces();
    assert.deepStrictEqual([written.getAttribute("style"), bare.getAttribute("style")], ["color:red", null]);
  });

  it("適用中にサイトが style を変えた要素は、足した変数だけを外す", () => {
    const { fns, add } = setup();
    const band = styled(add, "color:red");
    fns.syncSurfaces(true);
    band.setAttribute("style", `top: 0; ${band.getAttribute("style")}`);
    fns.resetSurfaces();
    assert.equal(band.getAttribute("style"), "top: 0; color: red");
  });

  it("淡色テーマでは暗い面だけを置き換え、残す淡いグラデーション上の低コントラストは文字色で直す", () => {
    const { fns, add } = setup("sepia", SEPIA);
    const dark = add("div", { backgroundColor: "rgb(20, 20, 20)" });
    const band = add("span", { backgroundImage: "linear-gradient(rgb(150, 160, 170), rgba(150, 160, 170, 0))" });
    const link = add("a", { color: "rgb(61, 103, 193)" }, { parent: band, attrs: { href: "/wiki/A" } });
    fns.syncSurfaces(false);
    assert.deepStrictEqual([marks(dark).includes("__cpa-wiki-surface"), marks(band).includes("__cpa-wiki-surface"), marks(link)], [true, false, ["__cpa-wiki-t-dark"]]);
  });

  it("画像などの色に意味がある要素は触らない", () => {
    const { fns, add } = setup();
    const map = add("div", { backgroundColor: "rgb(255, 255, 255)" }, { classes: ["locmap"] });
    const label = add("div", { backgroundColor: "rgb(255, 255, 255)" }, { parent: add("div", {}, { parent: map }) });
    fns.syncSurfaces(true);
    assert.deepStrictEqual([marks(map), marks(label)], [[], []]);
  });

  it("後から足された要素も処理し、元の配色へ戻すとすべて外す", () => {
    const { fns, add } = setup();
    fns.syncSurfaces(true);
    const later = add("div", { backgroundColor: "rgb(255, 255, 255)" });
    fns.syncSurfaces(true);
    assert.ok(marks(later).includes("__cpa-wiki-surface"));
    fns.appearance = { ...fns.appearance, theme: "original" };
    fns.syncSurfaces(true);
    assert.deepStrictEqual(marks(later), []);
  });
});

describe("wikipedia-reader.js syncSurfaces の大きな記事", () => {
  // 画面内の箱1つと、画面外の 1600 要素＋箱1つ。
  const large = () => {
    const env = setup();
    const white = { backgroundColor: "rgb(255, 255, 255)" };
    const near = env.add("div", white);
    near.rect = { top: 10, bottom: 50 };
    for (let i = 0; i < 1600; i++) env.add("span", {}, { text: "" });
    const far = env.add("div", white);
    const drain = async () => {
      for (let i = 0; i < env.timeouts.length; i++) {
        env.timeouts[i].fn();
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    const painted = () => [near, far].map((node) => marks(node).includes("__cpa-wiki-surface"));
    return { ...env, drain, painted };
  };

  it("画面内はすぐ塗り、残りは譲りながら塗る", async () => {
    const { fns, drain, painted } = large();
    fns.syncSurfaces(true);
    const first = painted();
    await drain();
    assert.deepStrictEqual([first, painted()], [[true, false], [true, true]]);
  });

  it("途中で解除すると、残りは塗らない", async () => {
    const { fns, drain, painted } = large();
    fns.syncSurfaces(true);
    fns.resetSurfaces();
    await drain();
    assert.deepStrictEqual(painted(), [false, false]);
  });
});

describe("wikipedia-reader.js syncOmitted", () => {
  it("省いた図の位置へ1つのボタンを置き、押すと表示し、すべて表示では撤去する", () => {
    const { fns, add, article } = setup("original");
    const first = add("figure", {}), second = add("figure", {});
    fns.appearance = { ...fns.appearance, articleStyle: "text" };
    fns.syncOmitted();
    const [button] = article.children;
    button.dispatch("click");
    fns.syncOmitted();
    assert.deepStrictEqual([article.children.length, article.children[0] === button, button.getAttribute("aria-expanded"), marks(first), marks(second)],
      [3, true, "true", ["__cpa-wiki-shown"], ["__cpa-wiki-shown"]]);
    fns.appearance = { ...fns.appearance, articleStyle: "full" };
    fns.syncOmitted();
    assert.deepStrictEqual([article.children, marks(first)], [[first, second], []]);
  });

  it("本文のみで表示した図は、図を省かないモードへ替えた時点で印を外す", () => {
    const { fns, add, article } = setup("original");
    const figure = add("figure", {});
    fns.appearance = { ...fns.appearance, articleStyle: "text" };
    fns.syncOmitted();
    article.children[0].dispatch("click");
    fns.appearance = { ...fns.appearance, articleStyle: "pictures" };
    fns.syncOmitted();
    assert.deepStrictEqual([article.children, marks(figure)], [[figure], []]);
  });
});

describe("wikipedia-reader.js syncSiteTheme", () => {
  it("Vuora のテーマの明暗に合わせ、null で Wikipedia の指定へ戻す", () => {
    const { fns, doc } = setup();
    const root = doc.documentElement;
    root.className = "skin-theme-clientpref-os";
    fns.syncSiteTheme(true);
    const dark = root.className;
    fns.syncSiteTheme(false);
    const light = root.className;
    fns.syncSiteTheme(null);
    assert.deepStrictEqual([dark, light, root.className], ["skin-theme-clientpref-night", "skin-theme-clientpref-day", "skin-theme-clientpref-os"]);
  });
});

describe("wikipedia-reader.js keepBackgroundImages", () => {
  it("画像を指定する CSS があるのに夜の計算値から消えた要素と、画像が写る子にだけ notheme を付け、解除で外す", () => {
    const { fns, add, doc, styles, media } = setup();
    doc.documentElement.className = "skin-theme-clientpref-night";
    media.screen = true;
    const url = 'url("https://upload.wikimedia.org/globe.png")';
    const rule = (selectorText) => ({ selectorText, style: { backgroundImage: url } });
    doc.styleSheets = [
      { get cssRules() { throw new Error("別オリジン"); } },
      { cssRules: [
        { media: { mediaText: "screen" }, cssRules: [rule(".frame"), rule(".kept"), rule(".notheme")] },
        { media: { mediaText: "print" }, cssRules: [rule(".printed")] },
      ] },
    ];
    const frame = add("div", {}, { classes: ["frame"] });
    styles.set(frame, { get backgroundImage() { return frame.classList.contains("notheme") ? url : "none"; } });
    const kept = add("div", { backgroundImage: url }, { classes: ["kept"] });
    const printed = add("div", { backgroundImage: "none" }, { classes: ["printed"] });
    // 夜間指定の inherit で、親に戻った画像が写る子。
    const child = add("div", {}, { parent: frame });
    styles.set(child, { get backgroundImage() { return !child.classList.contains("notheme") && frame.classList.contains("notheme") ? url : "none"; } });
    const own = add("div", { backgroundImage: "none" }, { classes: ["notheme"] });
    const marked = () => [frame, kept, printed, child, own].map((node) => node.classList.contains("notheme"));
    fns.keepBackgroundImages(true);
    assert.deepStrictEqual(marked(), [true, false, false, true, true]);
    fns.keepBackgroundImages(false);
    assert.deepStrictEqual(marked(), [false, false, false, false, true]);
  });
});

describe("wikipedia-reader.js 脚注カード", () => {
  const reference = () => {
    const env = setup();
    const { doc, location, add, article } = env;
    const anchor = add("a", {}, { attrs: { href: "#cite_note-1" } });
    anchor.href = location.href + "#cite_note-1";
    const item = el(doc, "li", { id: "cite_note-1", text: "Source" });
    const body = el(doc, "span", { classes: ["reference-text"], text: "Source" });
    const link = (href) => { const a = el(doc, "a", { attrs: { href } }); a.href = href; a.append(new FakeText(href)); return a; };
    body.append(new FakeText("See "), link("https://example.org/a"), link("javascript:alert(1)"));
    item.append(body);
    article.append(item);
    return { ...env, anchor };
  };

  it("http/https のリンクだけを要素として組み直し、ほかはテキストにする", () => {
    const { fns, anchor } = reference();
    fns.showReference(anchor);
    const card = fns.reference;
    const texts = (node) => node.childNodes.map((n) => (n.nodeType === 3 ? n.textContent : texts(n)));
    assert.deepStrictEqual([card.querySelectorAll("a").map((a) => a.href), texts(card)],
      [["https://example.org/a"], ["See ", ["https://example.org/a"], "javascript:alert(1)"]]);
  });

  it("リンクの無い脚注でも、埋め込みスタイルの中身はカードへ写さない", () => {
    const { fns, anchor, doc } = reference();
    const body = doc.querySelector(".reference-text");
    const style = el(doc, "style");
    style.append(new FakeText(".x{color:red}"));
    for (const node of [...body.childNodes]) node.remove();
    body.append(style, new FakeText("Book"));
    fns.showReference(anchor);
    assert.deepStrictEqual(fns.reference.childNodes.map((n) => n.textContent), ["Book"]);
  });

  it("標準のプレビューより後に出し、標準が出ていれば譲る", () => {
    const { fns, anchor, doc, timeouts } = reference();
    fns.features = { ...fns.features, linkPreview: true };
    fns.enabled = true;
    fns.onReferenceEnter({ type: "pointerover", target: anchor });
    assert.deepStrictEqual([timeouts.at(-1).ms, fns.reference], [800, null]);
    doc.body.append(el(doc, "div", { classes: ["mwe-popups-type-reference"] }));
    timeouts.at(-1).fn();
    assert.equal(fns.reference, null);
  });
});
