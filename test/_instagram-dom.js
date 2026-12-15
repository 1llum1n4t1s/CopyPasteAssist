"use strict";

/**
 * Instagram 系 content script のテスト用の最小 DOM。
 *
 * 本番ソースが使うセレクターだけを解釈する小さなエンジンを持つ:
 * タグ・.class・#id・[属性]・[属性=値 / ^= / *= / $=（末尾に ` i` で大小無視）]・:not()・:is()・:scope、
 * 子孫（空白）・子（>）・カンマ区切り。未対応の記法は黙って外さず例外にする。
 */

/** 括弧・引用の外にある区切り文字で分ける。 */
const splitTop = (text, separator) => {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (const ch of text) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && !quote && separator.test(ch)) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);
  return parts;
};

const ATTRIBUTE_PATTERN = /^([\w-]+)(?:([*^$]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))(?:\s+(i))?)?$/;

const closingParen = (text, open) => {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    if (text[i] === ")" && --depth === 0) return i;
  }
  throw new Error(`括弧が閉じていない: ${text}`);
};

const parseCompound = (text) => {
  const compound = { tag: null, classes: [], ids: [], attrs: [], nots: [], iss: [], scope: false };
  let rest = text;
  const tag = /^(?:[a-zA-Z][\w-]*|\*)/.exec(rest);
  if (tag) {
    if (tag[0] !== "*") compound.tag = tag[0].toLowerCase();
    rest = rest.slice(tag[0].length);
  }
  while (rest) {
    let m;
    if ((m = /^\.([\w-]+)/.exec(rest))) compound.classes.push(m[1]);
    else if ((m = /^#([\w-]+)/.exec(rest))) compound.ids.push(m[1]);
    else if (rest[0] === "[") {
      const end = rest.indexOf("]");
      const parsed = ATTRIBUTE_PATTERN.exec(rest.slice(1, end));
      if (!parsed) throw new Error(`未対応の属性セレクター: ${rest}`);
      compound.attrs.push({
        name: parsed[1], op: parsed[2] ?? null, value: parsed[3] ?? parsed[4] ?? parsed[5] ?? null, ignoreCase: parsed[6] === "i",
      });
      m = [rest.slice(0, end + 1)];
    } else if ((m = /^:(scope|not|is)/.exec(rest))) {
      if (m[1] === "scope") compound.scope = true;
      else {
        const close = closingParen(rest, m[0].length);
        const list = splitTop(rest.slice(m[0].length + 1, close), /,/).map(parseComplex);
        compound[m[1] === "not" ? "nots" : "iss"].push(list);
        m = [rest.slice(0, close + 1)];
      }
    } else throw new Error(`未対応のセレクター: ${text}`);
    rest = rest.slice(m[0].length);
  }
  return compound;
};

const parseComplex = (text) => {
  const steps = [];
  let combinator = " ";
  let token = [];
  const flush = () => {
    if (token.length === 0) return;
    steps.push({ combinator, compound: parseCompound(token.join("")) });
    combinator = " ";
    token = [];
  };
  let depth = 0;
  let quote = null;
  for (const ch of text.trim()) {
    if (quote) {
      token.push(ch);
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && !quote && /\s/.test(ch)) { flush(); continue; }
    if (depth === 0 && !quote && ch === ">") { flush(); combinator = ">"; continue; }
    token.push(ch);
  }
  flush();
  return steps;
};

const attributeMatches = (actual, { op, value, ignoreCase }) => {
  if (actual === null) return false;
  if (op === null) return true;
  const a = ignoreCase ? actual.toLowerCase() : actual;
  const v = ignoreCase ? value.toLowerCase() : value;
  if (op === "=") return a === v;
  if (op === "^=") return a.startsWith(v);
  if (op === "*=") return a.includes(v);
  return a.endsWith(v);
};

const matchesCompound = (el, c, scope) => {
  if (c.tag && el.localName !== c.tag) return false;
  if (c.scope && el !== scope) return false;
  if (!c.classes.every((name) => el.classList.contains(name))) return false;
  if (!c.ids.every((id) => el.id === id)) return false;
  if (!c.attrs.every((attr) => attributeMatches(el.getAttribute(attr.name), attr))) return false;
  if (c.nots.some((list) => list.some((steps) => matchesSteps(el, steps, steps.length - 1, scope)))) return false;
  return c.iss.every((list) => list.some((steps) => matchesSteps(el, steps, steps.length - 1, scope)));
};

const matchesSteps = (el, steps, index, scope) => {
  if (!matchesCompound(el, steps[index].compound, scope)) return false;
  if (index === 0) return true;
  if (steps[index].combinator === ">") return el.parentElement ? matchesSteps(el.parentElement, steps, index - 1, scope) : false;
  for (let p = el.parentElement; p; p = p.parentElement) if (matchesSteps(p, steps, index - 1, scope)) return true;
  return false;
};

const parseSelector = (selector) => splitTop(selector, /,/).map(parseComplex);
const matchesAny = (el, lists, scope) => lists.some((steps) => matchesSteps(el, steps, steps.length - 1, scope));

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...names) { for (const name of names) this.values.add(name); }
  remove(...names) { for (const name of names) this.values.delete(name); }
  contains(name) { return this.values.has(name); }
  toggle(name, force) {
    const next = force ?? !this.values.has(name);
    if (next) this.values.add(name); else this.values.delete(name);
    return next;
  }
}

class FakeStyle {
  constructor() { this.values = new Map(); }
  getPropertyValue(name) { return this.values.get(name)?.[0] ?? ""; }
  getPropertyPriority(name) { return this.values.get(name)?.[1] ?? ""; }
  setProperty(name, value, priority = "") { this.values.set(name, [String(value), priority]); }
  removeProperty(name) { this.values.delete(name); }
}

class FakeElement {
  constructor(tag = "div") {
    this.localName = tag.toLowerCase();
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.classList = new FakeClassList();
    this.children = [];
    this.parentElement = null;
    this.attributes = new Map();
    this.style = new FakeStyle();
    this.listeners = [];
    this.hidden = false;
    this.ownText = "";
    this.rect = { left: 0, top: 0, right: 640, bottom: 360, width: 640, height: 360 };
  }
  get id() { return this.attributes.get("id") ?? ""; }
  get className() { return [...this.classList.values].join(" "); }
  set className(value) { this.classList = new FakeClassList(); this.classList.add(...String(value).split(/\s+/).filter(Boolean)); }
  get textContent() { return this.ownText + this.children.map((child) => child.textContent).join(""); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  get isConnected() { let e = this; while (e.parentElement) e = e.parentElement; return e.isRoot === true; }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentElement = this;
      this.children.push(node);
    }
  }
  get nextElementSibling() {
    const siblings = this.parentElement?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  insertAdjacentElement(position, node) {
    if (position !== "afterend" || !this.parentElement) throw new Error(`未対応の位置: ${position}`);
    node.remove();
    const siblings = this.parentElement.children;
    node.parentElement = this.parentElement;
    siblings.splice(siblings.indexOf(this) + 1, 0, node);
    return node;
  }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }
  contains(node) { for (let e = node; e; e = e.parentElement) if (e === this) return true; return false; }
  closest(selector) {
    const lists = parseSelector(selector);
    for (let e = this; e; e = e.parentElement) if (matchesAny(e, lists, this)) return e;
    return null;
  }
  matches(selector) { return matchesAny(this, parseSelector(selector), this); }
  querySelectorAll(selector) {
    const lists = parseSelector(selector);
    const found = [];
    const walk = (el) => {
      for (const child of el.children) {
        if (matchesAny(child, lists, this)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  addEventListener(type, listener) { this.listeners.push({ type, listener }); }
  removeEventListener(type, listener) {
    this.listeners = this.listeners.filter((item) => !(item.type === type && item.listener === listener));
  }
  listenerCount(type) { return this.listeners.filter((item) => item.type === type).length; }
  dispatch(type, event = {}) {
    for (const item of [...this.listeners]) if (item.type === type) item.listener({ type, target: this, ...event });
  }
  getBoundingClientRect() { return this.rect; }
  setPointerCapture() {}
}

/** 文書。documentElement 配下だけが接続済み。querySelectorAll は documentElement 自身も候補にする。 */
const createDocument = () => {
  const documentElement = new FakeElement("html");
  documentElement.isRoot = true;
  const body = new FakeElement("body");
  documentElement.append(body);
  const listeners = [];
  const wrapper = new FakeElement("document");
  wrapper.isRoot = true;
  wrapper.children = [documentElement];
  const document = {
    hidden: false,
    documentElement,
    body,
    createElement: (tag) => new FakeElement(tag),
    querySelectorAll(selector) {
      const lists = parseSelector(selector);
      const found = [];
      const walk = (el) => {
        if (matchesAny(el, lists, wrapper)) found.push(el);
        for (const child of el.children) walk(child);
      };
      walk(documentElement);
      return found;
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; },
    addEventListener(type, listener, options) { listeners.push({ type, listener, options }); },
    removeEventListener(type, listener) {
      const index = listeners.findIndex((item) => item.type === type && item.listener === listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    listenerCount: (type) => listeners.filter((item) => item.type === type).length,
    dispatch(type, event = {}) {
      for (const item of [...listeners]) if (item.type === type) item.listener({ type, ...event });
    },
  };
  return document;
};

/** MutationObserver の偽物。インスタンスを `instances` に貯め、callback をテストが直接呼ぶ。 */
const createObserverClass = (instances) => class FakeObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = [];
    this.connected = false;
    instances.push(this);
  }
  observe(target, options) { this.targets.push({ target, options }); this.connected = true; }
  disconnect() { this.connected = false; }
};

/** 要素の木を簡潔に作る。`tree("ul", { class: "a" }, [child, ...])`。 */
const tree = (tag, attributes = {}, children = [], text = "") => {
  const el = new FakeElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name === "class") el.className = value; else el.setAttribute(name, value);
  }
  el.append(...children);
  if (text) el.ownText = text;
  return el;
};

module.exports = { FakeElement, FakeStyle, createDocument, createObserverClass, tree };
