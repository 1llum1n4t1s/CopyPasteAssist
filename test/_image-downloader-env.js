"use strict";

/**
 * image-downloader.js 用のテスト環境。
 *
 * content script を host と同じ realm で評価し（_content-harness.js）、IIFE 内の関数を seam で受け取る。
 * DOM は本番のセレクタ（`*=`・`i` フラグ・`:scope >`・`:is()`）を解釈する最小の偽物で、
 * 画像の属性・矩形・computed style をテストが直接指定する。実ブラウザでの見た目・レイアウトは未検証。
 */

const G = require("./_load-actions.js");
const { loadContentScript } = require("./_content-harness.js");
const { createObserverClass } = require("./_fake-dom.js");

const ID = G.ImageDownloader;
const SEAM = `{
  get active() { return active; },
  get mutationObserver() { return mutationObserver; },
  get abortController() { return abortController; },
  get contextInvalidated() { return contextInvalidated; },
  adapter, checkContextInvalidated, findXPhotoHost, passesSizeThreshold, collectSrcsetCandidates,
  isVisible, hasVisibleXPhotoBackground, findHostEl, hasOverlayingSibling, onDownloadClick,
  fetchFirstAvailable, readImageSrcOrNull, decorateImage, detachOverlayForImage, scanAllImages,
  removeAllOverlays, applyState
}`;

const HOSTS = {
  tiktok: { hostname: "www.tiktok.com", master: G.StorageKeys.TIKTOK_CLEANER_ENABLED, features: G.StorageKeys.TIKTOK_CLEANER_FEATURES },
  instagram: { hostname: "www.instagram.com", master: G.StorageKeys.INSTAGRAM_CLEANER_ENABLED, features: G.StorageKeys.INSTAGRAM_CLEANER_FEATURES },
  x: { hostname: "x.com", master: G.StorageKeys.X_CLEANER_ENABLED, features: G.StorageKeys.X_CLEANER_FEATURES },
  unsupported: { hostname: "example.com", master: "unused", features: "unused" },
};

// --- セレクタ（本番が使う範囲だけ解釈する。未対応の記法は黙って外れず例外にする） ---

const splitTopLevel = (text) => {
  const parts = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (const ch of text) {
    if (quote) { if (ch === quote) quote = ""; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[" || ch === "(") depth++;
    else if (ch === "]" || ch === ")") depth--;
    if (ch === "," && depth === 0 && !quote) { parts.push(current.trim()); current = ""; } else current += ch;
  }
  parts.push(current.trim());
  return parts;
};

const ATTR_PATTERN = /^\[([\w-]+)(?:(\*=|=)(?:"([^"]*)"|'([^']*)')(\s+i)?)?\]/;

const parseCompound = (text) => {
  const compound = { tag: null, classes: [], attrs: [] };
  let rest = text;
  const head = /^[a-zA-Z][\w-]*/.exec(rest);
  if (head) { compound.tag = head[0].toUpperCase(); rest = rest.slice(head[0].length); }
  while (rest) {
    const cls = /^\.([\w-]+)/.exec(rest);
    const attr = ATTR_PATTERN.exec(rest);
    if (cls) { compound.classes.push(cls[1]); rest = rest.slice(cls[0].length); }
    else if (attr) {
      compound.attrs.push({ name: attr[1], op: attr[2] ?? null, value: attr[3] ?? attr[4] ?? null, insensitive: Boolean(attr[5]) });
      rest = rest.slice(attr[0].length);
    } else throw new Error(`未対応のセレクタ: ${text}`);
  }
  return compound;
};

const parseSelector = (selector) => {
  const isMatch = /^:is\((.*)\)$/.exec(selector.trim());
  return splitTopLevel(isMatch ? isMatch[1] : selector).map((part) => {
    const scoped = /^:scope\s*>\s*(.*)$/.exec(part);
    return { scopeChild: Boolean(scoped), compound: parseCompound(scoped ? scoped[1] : part) };
  });
};

const datasetKey = (name) => name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());

const matchesCompound = (el, c) => {
  if (c.tag && el.tagName !== c.tag) return false;
  if (!c.classes.every((name) => el.classList.contains(name))) return false;
  return c.attrs.every(({ name, op, value, insensitive }) => {
    const actual = el.getAttribute(name);
    if (actual === null) return false;
    if (op === null) return true;
    const a = insensitive ? actual.toLowerCase() : actual;
    const v = insensitive ? value.toLowerCase() : value;
    return op === "=" ? a === v : a.includes(v);
  });
};

// --- 偽要素 ---

const LAYOUT_ANCHOR = Object.freeze({});

class FakeImageElement {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.attrs = new Map();
    this.dataset = {};
    this.style = {};
    this.listeners = [];
    this.computed = {};
    this.rect = { left: 0, top: 0, width: 0, height: 0 };
    this.offsetParent = LAYOUT_ANCHOR;
    this.complete = true;
    this.clicks = 0;
    const self = this;
    this.classList = {
      add: (...names) => self.#setClasses([...self.#classes(), ...names]),
      remove: (...names) => self.#setClasses(self.#classes().filter((n) => !names.includes(n))),
      contains: (name) => self.#classes().includes(name),
    };
  }
  #classes() { return (this.attrs.get("class") ?? "").split(/\s+/).filter(Boolean); }
  #setClasses(list) { this.attrs.set("class", [...new Set(list)].join(" ")); }
  get className() { return this.attrs.get("class") ?? ""; }
  set className(value) { this.attrs.set("class", String(value)); }
  get isConnected() { let e = this; while (e.parentElement) e = e.parentElement; return e.isRoot === true; }
  get previousElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) - 1] ?? null;
  }
  getAttribute(name) {
    if (this.attrs.has(name)) return this.attrs.get(name);
    if (name.startsWith("data-") && this.dataset[datasetKey(name)] !== undefined) return String(this.dataset[datasetKey(name)]);
    return null;
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  removeAttribute(name) { this.attrs.delete(name); }
  /** 直後の兄弟として挿入する（ChildNode.after の最小実装）。 */
  after(node) {
    node.remove();
    const parent = this.parentElement;
    node.parentElement = parent;
    parent.children.splice(parent.children.indexOf(this) + 1, 0, node);
  }
  set textContent(value) { this.text = String(value); }
  get textContent() { return this.text ?? ""; }
  appendChild(child) {
    child.remove();
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }
  contains(node) { for (let e = node; e; e = e.parentElement) if (e === this) return true; return false; }
  matches(selector) {
    return parseSelector(selector).some((part) => !part.scopeChild && matchesCompound(this, part.compound));
  }
  closest(selector) {
    for (let e = this; e; e = e.parentElement) if (e.matches(selector)) return e;
    return null;
  }
  querySelectorAll(selector) {
    const parts = parseSelector(selector);
    const found = [];
    const walk = (el, isChild) => {
      for (const child of el.children) {
        if (parts.some((part) => (!part.scopeChild || isChild) && matchesCompound(child, part.compound))) found.push(child);
        walk(child, false);
      }
    };
    const scoped = parts.filter((part) => part.scopeChild);
    if (scoped.length === parts.length) {
      return this.children.filter((child) => scoped.some((part) => matchesCompound(child, part.compound)));
    }
    walk(this, false);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  addEventListener(type, fn, options) { this.listeners.push({ type, fn, options }); }
  removeEventListener(type, fn) { this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn)); }
  emit(type, event = {}) {
    const fake = { type, target: this, preventDefault() {}, stopPropagation() {}, ...event };
    for (const l of [...this.listeners]) {
      if (l.type !== type || l.options?.signal?.aborted) continue;
      if (l.options?.once) this.removeEventListener(type, l.fn);
      l.fn(fake);
    }
  }
  click() { this.clicks++; this.emit("click"); }
  getBoundingClientRect() {
    const { left, top, width, height } = this.rect;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }
}

const sizedImage = (image, { src, width = 300, height = 300, rect }) => {
  image.currentSrc = src;
  image.src = src;
  image.naturalWidth = width;
  image.naturalHeight = height;
  image.width = width;
  image.height = height;
  image.clientWidth = width;
  image.clientHeight = height;
  image.rect = rect ?? { left: 0, top: 0, width, height };
  return image;
};

// --- 環境 ---

/**
 * @param {object} [options]
 * @param {"tiktok"|"instagram"|"x"} [options.site] 実行するサイト
 * @param {boolean} [options.topFrame] false で iframe 内を模す
 * @param {boolean} [options.running] true で二重実行ガードを立てた状態にする
 * @param {unknown} [options.localizer] globalThis.Localizer の値（未指定なら無し）
 * @param {typeof AbortController} [options.AbortControllerClass] OFF 切替の割り込み用に差し替える
 */
const createEnv = ({ site = "tiktok", topFrame = true, running = false, localizer, AbortControllerClass = AbortController } = {}) => {
  const hostInfo = HOSTS[site];
  const documentElement = new FakeImageElement("html");
  documentElement.isRoot = true;
  const body = new FakeImageElement("body");
  documentElement.appendChild(body);
  const documentListeners = [];
  const document = {
    documentElement,
    body,
    createElement: (tag) => new FakeImageElement(tag),
    createElementNS: (_ns, tag) => new FakeImageElement(tag),
    querySelectorAll: (selector) => documentElement.querySelectorAll(selector),
    querySelector: (selector) => documentElement.querySelector(selector),
    addEventListener(type, fn, options) { documentListeners.push({ type, fn, options }); },
    dispatch(type, event) {
      for (const l of documentListeners) if (l.type === type && !l.options?.signal?.aborted) l.fn(event);
    },
    listeners: documentListeners,
  };

  const windowListeners = [];
  const window = running ? { __cpaImageDownloaderRunning: true } : {};
  window.top = topFrame ? window : {};
  window.addEventListener = (type, fn) => windowListeners.push({ type, fn });

  const observers = [];
  const timers = [];
  const warnings = [];
  const fetchCalls = [];
  const fetchHolds = new Map();
  const fetchResponses = new Map();
  const timeoutDurations = [];
  const blobUrls = [];
  const revokedUrls = [];
  const styleReads = [];
  const gets = [];
  const changeListeners = [];
  const messageListeners = [];
  const chrome = {
    i18n: { getMessage: () => "" },
    runtime: { id: "extension-id", lastError: undefined, onMessage: { addListener: (fn) => messageListeners.push(fn) } },
    storage: { local: { get: (keys, callback) => gets.push({ keys, callback }) }, onChanged: { addListener: (fn) => changeListeners.push(fn) } },
  };
  const FakeUrl = class extends URL {
    static createObjectURL(blob) { blobUrls.push(blob); return `blob:test/${blobUrls.length}`; }
    static revokeObjectURL(url) { revokedUrls.push(url); }
  };

  const fakeFetch = (url, options) => {
    fetchCalls.push({ url, options });
    const respond = () => {
      const response = fetchResponses.get(url) ?? {};
      if (response.error) throw response.error;
      // blob を指定しない応答（404 など）も中身のある blob を返し、状態判定だけで弾かれることを確かめられるようにする。
      const blob = "blob" in response ? response.blob : new Blob([url], { type: "image/jpeg" });
      return { type: response.type ?? "basic", ok: response.ok ?? true, status: response.status ?? 200, blob: async () => blob };
    };
    if (fetchHolds.has(url)) return fetchHolds.get(url).promise.then(respond);
    return Promise.resolve().then(respond);
  };

  const seam = loadContentScript("image-downloader.js", {
    window, document, location: { hostname: hostInfo.hostname }, chrome,
    ImageDownloader: ID, StorageKeys: G.StorageKeys, Actions: G.Actions,
    SenderCheck: { isFromBackground: () => false },
    MutationObserver: createObserverClass(observers),
    getComputedStyle: (el) => {
      styleReads.push(el);
      return { position: "static", display: "block", visibility: "visible", opacity: "1", backgroundImage: "none", ...el.computed };
    },
    fetch: fakeFetch,
    URL: FakeUrl,
    console: { warn: (...args) => warnings.push(args), log() {}, error() {} },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
    AbortController: AbortControllerClass,
    AbortSignal: {
      any: (signals) => AbortSignal.any(signals),
      timeout: (ms) => { timeoutDurations.push(ms); return new AbortController().signal; },
    },
    globalThis: localizer === undefined ? {} : { Localizer: localizer },
  }, SEAM);

  const settings = (on = true, extra = {}) => ({ [hostInfo.master]: on, [hostInfo.features]: { imageDownload: true, ...extra } });

  const env = {
    api: seam, window, document, body, chrome, observers, timers, warnings, fetchCalls, timeoutDurations,
    blobUrls, revokedUrls, styleReads, gets, changeListeners, messageListeners, windowListeners,
    master: hostInfo.master, features: hostInfo.features, settings,
    element: (tag, { classes = "", attrs = {}, parent = body } = {}) => {
      const el = new FakeImageElement(tag);
      if (classes) el.className = classes;
      for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
      parent?.appendChild(el);
      return el;
    },
    image: (options = {}) => {
      const el = sizedImage(new FakeImageElement("img"), { src: "https://p16-sign.tiktokcdn.com/a.jpg", ...options });
      options.parent?.appendChild(el);
      return el;
    },
    enable: () => seam.applyState(settings(true)),
    disable: () => seam.applyState(settings(false)),
    /** 保留中のタイマーを1回だけ実行する（実行中に増えた分は残す）。 */
    runTimers: () => { const due = timers.splice(0); due.forEach((t) => t.fn()); return due; },
    /** URL ごとに応答を決める。未指定の URL は 200 の jpeg blob を返す。 */
    respondWith: (url, response) => fetchResponses.set(url, response),
    /** URL の応答を保留し、返した release() で解放する。 */
    hold: (url) => {
      let release;
      const promise = new Promise((resolve) => { release = resolve; });
      fetchHolds.set(url, { promise });
      return release;
    },
    flush: async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); },
    invalidateContext: () => { chrome.runtime.id = undefined; },
  };
  return env;
};

const flushPromises = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

module.exports = { createEnv, FakeImageElement, flushPromises, ID };
