"use strict";

/**
 * wikipedia-reader.js（IIFE）を _content-harness の seam 経由で読み込み、内部関数を直接呼ぶためのヘルパー。
 *
 * _fake-dom の FakeElement に、この content script が使う DOM API（before / after / replaceWith / childNodes /
 * コメントノード / `:scope >` / `[id^=]`）だけを足した WikiElement で記事ページを組み立てる。
 * ScanRunner・CleanerCore は共有ライブラリの実物ではなく、呼び出しを記録する代用品を渡す。
 */

const { loadContentScript } = require("./_content-harness");
const { FakeElement, createObserverClass } = require("./_fake-dom");
const { StorageKeys, Actions, WikipediaReader } = require("./_load-actions");

class FakeComment {
  constructor(text) {
    this.nodeType = 8; this.tagName = "#comment"; this.textContent = text; this.children = []; this.parentElement = null;
    this.classList = { contains: () => false };
  }
  getAttribute() { return null; }
  get parentNode() { return this.parentElement; }
  get isConnected() { return this.parentElement ? this.parentElement.isConnected : false; }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  replaceWith(...nodes) {
    const parent = this.parentElement;
    if (!parent) return;
    const index = parent.children.indexOf(this);
    parent.children.splice(index, 1);
    this.parentElement = null;
    nodes.forEach((node, offset) => {
      node.remove?.();
      parent.children.splice(index + offset, 0, node);
      node.parentElement = parent;
    });
  }
}

class FakeText {
  constructor(text) { this.nodeType = 3; this.tagName = "#text"; this.textContent = text; this.children = []; this.parentElement = null; this.classList = { contains: () => false }; }
  getAttribute() { return null; }
  remove() { if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; }
}

class WikiElement extends FakeElement {
  get offsetWidth() { return this.rect.width; }
  get offsetHeight() { return this.rect.height; }
  get parentNode() { return this.parentElement; }
  get childNodes() { return this.children; }
  get previousElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) - 1] ?? null; }
  before(...nodes) { for (const node of nodes) this.parentElement.insertBefore(node, this); }
  after(...nodes) {
    const next = this.parentElement.children[this.parentElement.children.indexOf(this) + 1] ?? null;
    for (const node of nodes) this.parentElement.insertBefore(node, next);
  }
  replaceWith(...nodes) { FakeComment.prototype.replaceWith.call(this, ...nodes); }
  focus() { this.ownerDocument.activeElement = this; }
  showModal() { this.modal = true; }
  click() { this.clicks = (this.clicks ?? 0) + 1; this.checked = !this.checked; }
  scrollIntoView(options) { (this.scrolled ??= []).push(options); }
  querySelector(selector) {
    if (selector.startsWith(":scope > ")) return this.children.find((child) => child.matches?.(selector.slice(9))) ?? null;
    return super.querySelector(selector);
  }
  // 実 DOM と同じく、セレクター検索はテキストノードを返さない。
  querySelectorAll(selector) {
    const forgiving = /^:is\((.*)\)$/s.exec(selector)?.[1];
    const found = super.querySelectorAll(forgiving ? "*" : selector).filter((node) => node.nodeType === 1);
    return forgiving ? found.filter((node) => node.matches(forgiving)) : found;
  }
  matches(selector) {
    return selector.split(",").some((part) => {
      const contains = /^\s*\[([\w-]+)\*="([^"]+)"\]\s*$/.exec(part);
      if (contains) return (this.getAttribute(contains[1]) ?? "").includes(contains[2]);
      const prefixed = /^\s*([\w-]*)\[id\^="([^"]+)"\]\s*$/.exec(part);
      if (prefixed) return (!prefixed[1] || this.tagName === prefixed[1].toUpperCase()) && this.id.startsWith(prefixed[2]);
      return super.matches(part);
    });
  }
}
class WikiDetails extends WikiElement {}

/** @returns {{ document: any, body: any, make: Function }} */
const createWikiDocument = () => {
  const documentElement = new WikiElement("html");
  documentElement.isRoot = true;
  const body = new WikiElement("body");
  const head = new WikiElement("head");
  documentElement.append(head, body);
  const doc = new WikiElement("document");
  Object.assign(doc, {
    documentElement, body, head, activeElement: body, styleSheets: [],
    createElement: (tag) => { const el = tag === "details" ? new WikiDetails(tag) : new WikiElement(tag); el.ownerDocument = doc; if (tag === "canvas") el.getContext = () => doc.canvasContext ?? null; return el; },
    createComment: (text) => new FakeComment(text),
    createTextNode: (text) => new FakeText(text),
    getElementById: (id) => documentElement.querySelector(`#${id}`),
    querySelector: (selector) => documentElement.querySelector(selector),
    querySelectorAll: (selector) => documentElement.querySelectorAll(selector),
  });
  for (const el of [documentElement, body, head]) el.ownerDocument = doc;
  return doc;
};

/**
 * @param {object} [options]
 * @param {string} [options.url]
 * @param {string} [options.seam] 既定の seam に足す名前
 * @param {Record<string, boolean>} [options.media] matchMedia の結果（クエリ文字列 → matches）
 */
const loadWikipediaReader = ({ url = "https://ja.wikipedia.org/wiki/Test", media = {}, doc = createWikiDocument() } = {}) => {
  const frames = [];
  const timeouts = [];
  const windowListeners = [];
  const mediaListeners = [];
  const observers = [];
  const subscriptions = [];
  const runners = [];
  const styles = new WeakMap();
  const scrolls = [];
  const parsed = new URL(url);
  const location = { href: url, origin: parsed.origin, pathname: parsed.pathname, search: parsed.search, hash: parsed.hash };
  const window = {
    scrollY: 0,
    addEventListener(type, fn, options) { windowListeners.push({ type, fn, options }); },
    scrollTo(options) { scrolls.push(options); },
  };
  window.top = window;
  const env = { doc, location, window, frames, timeouts, windowListeners, mediaListeners, observers, subscriptions, runners, styles, scrolls, media };
  env.messages = {};
  env.chrome = { runtime: { id: "ext", getURL: (path) => `chrome-extension://ext/${path}` } };
  const globals = {
    window, document: doc, location, chrome: env.chrome, StorageKeys, Actions, WikipediaReader,
    URL, AbortController,
    ScanRunner: {
      safeMsg: (key, fallback) => env.messages[key] ?? fallback,
      create: (options) => { const runner = { options, calls: [], start() { this.calls.push("start"); }, stop() { this.calls.push("stop"); }, scheduleRender() { this.calls.push("render"); } }; runners.push(runner); return runner; },
    },
    CleanerCore: { subscribeStored: (options) => { subscriptions.push(options); } },
    CSS: { escape: (value) => value },
    HTMLDetailsElement: WikiDetails,
    ResizeObserver: createObserverClass(observers),
    matchMedia: (query) => ({
      get matches() { return env.media[query] === true; },
      addEventListener: (type, fn, options) => mediaListeners.push({ query, type, fn, options }),
    }),
    getComputedStyle: (el) => styles.get(el) ?? {},
    innerWidth: 1280,
    innerHeight: 800,
    requestAnimationFrame: (fn) => { frames.push({ fn }); return frames.length; },
    cancelAnimationFrame: (id) => { if (frames[id - 1]) frames[id - 1].cancelled = true; },
    setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; },
    clearTimeout: (id) => { if (timeouts[id - 1]) timeouts[id - 1].cancelled = true; },
  };
  const seam = `{ render, cleanup, restoreModernLayout, buildModernLayout, buildContents, revealHashTarget, showReference, makeImageCanvas,
    onLanguageFallback, scheduleContentsPosition, checkContext, isArticle, syncFactsOverflow, closeReference,
    get modern() { return modern; }, get contents() { return contents; }, get reference() { return reference; }, get referenceAnchor() { return referenceAnchor; },
    get enabled() { return enabled; }, set enabled(v) { enabled = v; }, get features() { return features; }, set features(v) { features = v; },
    get appearance() { return appearance; }, set appearance(v) { appearance = v; }, get assignedIds() { return assignedIds; },
    get contentsEntries() { return contentsEntries; }, get currentContentsLink() { return currentContentsLink; }, get listeners() { return listeners; }, set listeners(v) { listeners = v; }, get imageDialog() { return imageDialog; }, positionReference, openImage, onReferenceLeave, onReferenceEnter, syncSurfaces, resetSurfaces, syncOmitted, syncSiteTheme, keepBackgroundImages }`;
  env.fns = loadContentScript("wikipedia-reader.js", globals, seam);
  /** 記録済みの rAF を1回分実行する。 */
  env.flushFrames = () => { for (const frame of frames.splice(0)) if (!frame.cancelled) frame.fn(); };
  return env;
};

const el = (doc, tag, { id, classes = [], attrs = {}, text = "", children = [] } = {}) => {
  const node = doc.createElement(tag);
  if (id) node.id = id;
  for (const name of classes) node.classList.add(name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.textContent = text;
  node.append(...children);
  return node;
};

/**
 * Vector 2022 の記事ページ（実ノード版の最小形）を doc に組み立てる。
 * @returns {Record<string, any>} 主要ノード
 */
const buildArticlePage = (doc, { description, infobox = false, menu = true, notices = true, appearance = true, headings = [], skin = true, footer = true } = {}) => {
  doc.body.className = `${skin ? "skin-vector-2022 " : ""}ns-0 action-view`;
  const article = el(doc, "div", { classes: ["mw-parser-output"] });
  if (description) article.append(el(doc, "span", { classes: ["shortdescription"], text: description }));
  let infoboxEl = null;
  if (infobox) {
    infoboxEl = el(doc, "table", { classes: ["infobox"] });
    infoboxEl.tBodies = [{ rows: [{ cells: [{ tagName: "TH", rowSpan: 1, colSpan: 1 }, { tagName: "TD", rowSpan: 1, colSpan: 1 }] }] }];
    article.append(infoboxEl);
  }
  for (const heading of headings) article.append(heading);
  const columnEnd = el(doc, "div", { classes: ["vector-column-end"] });
  const appearanceNav = appearance ? el(doc, "nav", { classes: ["vector-appearance-landmark"] }) : null;
  if (appearanceNav) columnEnd.append(appearanceNav);
  const titlebar = el(doc, "div", { classes: ["vector-page-titlebar"], children: [el(doc, "h1", { id: "firstHeading", text: "Title" })] });
  const toolbar = el(doc, "div", { classes: ["vector-page-toolbar"] });
  const text = el(doc, "div", { id: "mw-content-text", children: [article] });
  const content = el(doc, "div", { id: "content", children: [titlebar, toolbar, text, columnEnd] });
  const nativeMenu = menu ? el(doc, "div", { classes: ["vector-column-start"] }) : null;
  const inner = el(doc, "div", { classes: ["mw-page-container-inner"], children: [nativeMenu, content].filter(Boolean) });
  const container = el(doc, "div", { classes: ["mw-page-container"], children: [inner] });
  const header = el(doc, "header", { classes: ["vector-header-container"] });
  const siteNotice = notices ? el(doc, "div", { classes: ["vector-sitenotice-container"] }) : null;
  const footerEl = footer ? el(doc, "footer", { id: "footer" }) : null;
  doc.body.append(...[header, siteNotice, container, footerEl].filter(Boolean));
  return { article, content, inner, container, header, siteNotice, nativeMenu, footer: footerEl, infobox: infoboxEl, appearanceNav, titlebar, columnEnd };
};

module.exports = { FakeText, loadWikipediaReader, createWikiDocument, buildArticlePage, WikiElement, WikiDetails, FakeComment, el };
