"use strict";

// amazon-delivery-total.js（定期おトク便の配送合計）。
// 関数は seam（IIFE 末尾へ差し込む式）から直接呼ぶ。DOM は FakeNode にセレクタ文字列で結果を登録する方式で、
// 分岐・計算・取得の制御は検証できるが、「セレクタが実 Amazon の HTML に当たるか」は未検証（実ブラウザ要）。
// 押し下げ判定: money・itemData・expectedCount・subscriptionId は IIFE 内の関数だが DOM 読み取りを含み、
// 純粋関数へ移すと FakeNode 経由の検証が失われるため「残す」。totalItems（cccc max=5）は low だが既存テストは維持。
// showTotal・renderAllTotals は DOM と fetch を伴うため「残す（src は取り出し不可）」。重複は無く、削除したテストは無い。

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const G = require("./_load-actions.js");
const { loadContentScript, FakeNode, createFakeDocument } = require("./_content-harness.js");

const C = G.AmazonDeliveryTotal;
const ORIGIN = "https://www.amazon.co.jp";
const ROOT = C.TOTAL_ROOT_CLASS;
const MANAGE_PATH = "/auto-deliveries";
const SAVINGS_SELECTOR = '[data-testid="product-savings"]';
const COUNT_SELECTOR = '[data-testid="delivery-item-count-desktop"]';
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

const urlOf = (pathname, params = {}) => {
  const url = new URL(pathname, ORIGIN);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
};
const manageUrl = (extra = {}) => urlOf(MANAGE_PATH, { shipId: "ship1", deliveryBundleId: "bundle1", deliveryDate: "20260101", ...extra });
const subscriptionUrl = (id = "sub1") => urlOf("/auto-deliveries/ajax/subscription", {
  subscriptionId: id, shipId: "ship1", clientName: "ddp", ref_: "myd_hub_ddp", sourcePage: "ddp",
});
const historyUrl = (id = "sub1") => urlOf("/auto-deliveries/deliveryHistory", {
  clientName: "ddp", deliveryHistoryPageNumber: "1", subscriptionId: id, isAjax: "0",
});
const ORDER_PATH = "/gp/css/summary/edit.html/ref=rcxsubs_mys2_delivery";
const orderUrl = (id = "250-1234567-1234567") => urlOf(ORDER_PATH, { orderID: id });
const productUrl = (asin = "B012345678") => urlOf(`/dp/${asin}`);

const textNode = (text, tag = "span") => Object.assign(new FakeNode(tag), { ownText: text });
const comment = (data) => ({ data });
const encode = (value) => `k-injected k+b64 ${Buffer.from(JSON.stringify(value)).toString("base64")}`;
const idComment = (id) => comment(encode({ "k-data": { subscriptionId: id } }));

/** 配送タイル。価格・数量・割引の要素と、subscriptionId を探す祖先（inner > wrap > section）を持つ。 */
const makeTile = ({ price, priceLabel, qty, savings, comments = [] } = {}) => {
  const tile = new FakeNode("div");
  tile.matchedBy = [C.DELIVERY_ITEM_SELECTOR];
  if (price !== undefined || priceLabel !== undefined) {
    const priceNode = textNode(price ?? "");
    if (priceLabel !== undefined) {
      const labelled = new FakeNode("span");
      labelled.setAttribute("aria-label", priceLabel);
      priceNode.keyed.set("[aria-label]", [labelled]);
    }
    tile.keyed.set(C.DELIVERY_PRICE_SELECTOR, [priceNode]);
  }
  if (qty !== undefined) tile.keyed.set(C.DELIVERY_QUANTITY_SELECTOR, [textNode(qty)]);
  if (savings !== undefined) tile.keyed.set(SAVINGS_SELECTOR, [textNode(savings)]);
  const inner = new FakeNode("div");
  const wrap = new FakeNode("div");
  const section = new FakeNode("div");
  section.matchedBy = [C.DELIVERY_SECTION_SELECTOR];
  inner.append(tile);
  wrap.append(inner);
  section.append(wrap);
  for (const node of [inner, wrap, section]) node.keyed.set(C.DELIVERY_ITEM_SELECTOR, [tile]);
  wrap.comments = comments;
  return tile;
};

const createEnv = ({ topFrame = true, guard = false, href = manageUrl() } = {}) => {
  const document = createFakeDocument();
  const window = guard ? { __amazonDeliveryTotalRunning: true } : {};
  window.top = topFrame ? window : {};
  const location = { href, origin: ORIGIN };
  const chrome = { runtime: { id: "extension-id" } };
  const subscriptions = [];
  const fetches = [];
  const pages = new Map();
  const failures = new Map();
  const gates = new Map();
  const intervals = new Map();
  let orphan = false;
  let nextInterval = 1;
  const scheduled = { render: 0, stop: 0, start: 0 };
  const runner = {
    config: null,
    start() { scheduled.start++; },
    stop() { scheduled.stop++; this.config.cleanup(); },
    scheduleRender() { scheduled.render++; },
    isOrphan: () => orphan,
  };
  document.createTreeWalker = (node) => {
    const list = [...(node.comments ?? [])];
    return { nextNode: () => list.shift() ?? null };
  };
  const globals = {
    window, document, location, chrome,
    AmazonDeliveryTotal: C,
    StorageKeys: G.StorageKeys,
    Actions: G.Actions,
    NodeFilter: { SHOW_COMMENT: 128 },
    CleanerCore: { subscribeBoolean: (config) => subscriptions.push(config) },
    ScanRunner: {
      create: (config) => { runner.config = config; return runner; },
      safeMsg: (_key, fallback) => fallback,
    },
    AbortSignal: { any: (signals) => signals[0], timeout: () => new AbortController().signal },
    DOMParser: class { parseFromString(text) { return pages.get(text); } },
    fetch: async (url, options) => {
      fetches.push({ url, options });
      if (gates.has(url)) await gates.get(url);
      if (failures.has(url)) return { ok: false, text: async () => "" };
      return { ok: true, text: async () => url };
    },
    setInterval: (callback) => { const id = nextInterval++; intervals.set(id, callback); return id; },
    clearInterval: (id) => intervals.delete(id),
  };
  const seam = loadContentScript(
    "amazon-delivery-total.js",
    globals,
    "{ checkedUrl, money, itemData, subscriptionId, expectedCount, extractPage, readPage, referencePrice, totalItems, showTotal }"
  );
  return {
    ...seam, document, location, chrome, fetches, pages, failures, gates, runner, scheduled, intervals,
    enable: () => subscriptions[0].onUpdate(true),
    disable: () => subscriptions[0].onUpdate(false),
    setOrphan: (value) => { orphan = value; },
    subscriptions,
    tick: () => [...intervals.values()].forEach((callback) => callback()),
    render: () => runner.config.render(),
  };
};

const enabledEnv = (options) => { const h = createEnv(options); h.enable(); return h; };

describe("amazon-delivery-total.js", () => {
  describe("起動と購読", () => {
    it("a top frame subscribes once with the delivery total key and action", () => {
      const { subscriptions } = createEnv();
      assert.deepStrictEqual(
        subscriptions.map(({ masterKey, applyAction }) => ({ masterKey, applyAction })),
        [{ masterKey: G.StorageKeys.AMAZON_DELIVERY_TOTAL_ENABLED, applyAction: G.Actions.APPLY_AMAZON_DELIVERY_TOTAL_CS }]
      );
    });

    it("a second load subscribes nothing", () => {
      assert.equal(createEnv({ guard: true }).subscriptions.length, 0);
    });

    it("an iframe subscribes nothing", () => {
      assert.equal(createEnv({ topFrame: false }).subscriptions.length, 0);
    });

    it("the master on starts the runner and a repeat on starts it once", () => {
      const h = createEnv();
      h.enable();
      h.enable();
      assert.equal(h.scheduled.start, 1);
    });

    it("an orphaned runner does not start", () => {
      const h = createEnv();
      h.setOrphan(true);
      h.enable();
      assert.equal(h.scheduled.start, 0);
    });

    it("the master off stops the runner", () => {
      const h = enabledEnv();
      h.disable();
      assert.equal(h.scheduled.stop, 1);
    });
  });

  describe("ライフサイクルタイマー", () => {
    it("a page change clears the totals, remembers the page and schedules a render", () => {
      const h = enabledEnv();
      const stale = new FakeNode("div");
      stale.className = ROOT;
      h.document.body.append(stale);
      h.location.href = urlOf("/somewhere-else");
      h.tick();
      assert.deepStrictEqual([h.document.documentElement.querySelectorAll(`.${ROOT}`), h.scheduled.render], [[], 1]);
    });

    it("the same page schedules nothing", () => {
      const h = enabledEnv();
      h.tick();
      assert.equal(h.scheduled.render, 0);
    });

    it("a lost extension context stops the runner", () => {
      const h = enabledEnv();
      h.chrome.runtime.id = undefined;
      h.tick();
      assert.equal(h.scheduled.stop, 1);
    });

    it("an orphaned runner stops the runner", () => {
      const h = enabledEnv();
      h.setOrphan(true);
      h.tick();
      assert.equal(h.scheduled.stop, 1);
    });

    it("cleanup clears the timer and removes the totals", () => {
      const h = enabledEnv();
      const stale = new FakeNode("div");
      stale.className = ROOT;
      h.document.body.append(stale);
      h.disable();
      assert.deepStrictEqual([h.intervals.size, h.document.documentElement.querySelectorAll(`.${ROOT}`)], [0, []]);
    });
  });

  describe("checkedUrl", () => {
    const rejects = (name, raw, kind, message) => it(`rejects ${name}`, () => {
      assert.throws(() => createEnv().checkedUrl(raw, kind), { message });
    });
    const accepts = (name, raw, kind, expected = raw) => it(`accepts ${name}`, () => {
      assert.equal(createEnv().checkedUrl(raw, kind).href, expected);
    });

    describe("any kind", () => {
      rejects("another origin", "https://evil.example/auto-deliveries", "manage", "URL");
      rejects("http", `http://www.amazon.co.jp${MANAGE_PATH}`, "manage", "URL");
      rejects("a username in the URL", `https://user@www.amazon.co.jp${MANAGE_PATH}`, "manage", "URL");
      rejects("a password in the URL", `https://:pw@www.amazon.co.jp${MANAGE_PATH}`, "manage", "URL");
      rejects("a fragment", `${manageUrl()}#top`, "manage", "URL");
      accepts("a relative path resolved on the origin", `${MANAGE_PATH}?shipId=a&deliveryBundleId=b&deliveryDate=c`, "manage", `${ORIGIN}${MANAGE_PATH}?shipId=a&deliveryBundleId=b&deliveryDate=c`);
    });

    describe("manage", () => {
      accepts("the required parameters", manageUrl(), "manage");
      accepts("a trailing slash", `${ORIGIN}/auto-deliveries/?shipId=a&deliveryBundleId=b&deliveryDate=c`, "manage");
      accepts("every allowed extra parameter", manageUrl({ _encoding: "UTF8", ref_: "x", pf_rd_p: "p", pf_rd_r: "r" }), "manage");
      rejects("another path", `${ORIGIN}/auto-deliveries/other?shipId=a&deliveryBundleId=b&deliveryDate=c`, "manage", "Manage URL");
      rejects("a missing shipId", `${ORIGIN}${MANAGE_PATH}?deliveryBundleId=b&deliveryDate=c`, "manage", "Manage URL");
      rejects("an empty deliveryDate", `${ORIGIN}${MANAGE_PATH}?shipId=a&deliveryBundleId=b&deliveryDate=`, "manage", "Manage URL");
      rejects("an unknown parameter", manageUrl({ evil: "1" }), "manage", "Manage parameters");
    });

    describe("subscription", () => {
      accepts("the ajax path with ids", subscriptionUrl(), "subscription");
      rejects("another path", urlOf("/auto-deliveries/ajax/other", { subscriptionId: "s", shipId: "x" }), "subscription", "Subscription URL");
      rejects("a missing subscriptionId", urlOf("/auto-deliveries/ajax/subscription", { shipId: "x" }), "subscription", "Subscription URL");
      rejects("a missing shipId", urlOf("/auto-deliveries/ajax/subscription", { subscriptionId: "s" }), "subscription", "Subscription URL");
    });

    describe("history", () => {
      accepts("the fixed first-page query", historyUrl(), "history");
      rejects("another path", urlOf("/auto-deliveries/other", { clientName: "ddp", deliveryHistoryPageNumber: "1", subscriptionId: "s", isAjax: "0" }), "history", "History URL");
      rejects("another client", `${historyUrl()}`.replace("clientName=ddp", "clientName=web"), "history", "History URL");
      rejects("a later page", `${historyUrl()}`.replace("PageNumber=1", "PageNumber=2"), "history", "History URL");
      rejects("an ajax history", `${historyUrl()}`.replace("isAjax=0", "isAjax=1"), "history", "History URL");
      rejects("a missing subscriptionId", urlOf("/auto-deliveries/deliveryHistory", { clientName: "ddp", deliveryHistoryPageNumber: "1", isAjax: "0" }), "history", "History URL");
      rejects("an extra parameter", `${historyUrl()}&extra=1`, "history", "History URL");
      rejects("a repeated parameter", `${historyUrl()}&subscriptionId=other`, "history", "History URL");
    });

    describe("order", () => {
      accepts("the summary path with an order id", orderUrl(), "order");
      rejects("another path", urlOf("/gp/css/summary/edit.html", { orderID: "250-1234567-1234567" }), "order", "Order URL");
      rejects("a malformed order id", orderUrl("250-123-123"), "order", "Order URL");
      rejects("an extra parameter", `${orderUrl()}&extra=1`, "order", "Order URL");
      rejects("a repeated order id", `${orderUrl()}&orderID=250-1234567-7654321`, "order", "Order URL");
    });

    describe("product", () => {
      accepts("a /dp/ASIN path", productUrl(), "product");
      accepts("a trailing slash", `${productUrl()}/`, "product");
      accepts("a ref segment", `${productUrl()}/ref=sr_1_1`, "product");
      rejects("a short ASIN", `${ORIGIN}/dp/B0123`, "product", "Product URL");
      rejects("a lowercase ASIN", `${ORIGIN}/dp/b012345678`, "product", "Product URL");
      rejects("another path", `${ORIGIN}/gp/product/B012345678`, "product", "Product URL");
    });
  });

  describe("money", () => {
    const cases = [
      ["a plain number", "1234", 1234],
      ["a number with a thousands comma", "1,234", 1234],
      ["a yen sign prefix", "¥1,234", 1234],
      ["a fullwidth yen sign prefix", "￥1,234", 1234],
      ["a yen sign followed by a space", "¥ 1,234", 1234],
      ["a trailing 円", "1,234円", 1234],
      ["fullwidth digits", "１，２３４", 1234],
      ["one decimal digit", "12.5", 12.5],
      ["two decimal digits", "12.34", 12.34],
      ["surrounding whitespace", "  980  ", 980],
      ["zero", "0", null],
      ["three decimal digits", "12.345", null],
      ["a negative number", "-5", null],
      ["a word", "free", null],
      ["an empty string", "", null],
      ["null", null, null],
      ["undefined", undefined, null],
    ];
    for (const [name, raw, expected] of cases) {
      it(name, () => assert.equal(createEnv().money(raw), expected));
    }
  });

  describe("itemData", () => {
    const read = (options) => createEnv().itemData(makeTile(options));

    it("reads price, quantity and discount", () => {
      assert.deepStrictEqual(read({ price: "¥1,200", qty: "3 ユニット", savings: "5% OFF", comments: [idComment("sub1")] }),
        { price: 1200, quantity: 3, discount: 5, id: "sub1" });
    });

    it("falls back to the aria-label of a price without text", () => {
      assert.deepStrictEqual(read({ price: "", priceLabel: "￥980" }), { price: 980, quantity: null, discount: null, id: null });
    });

    it("a tile without a price element has no price", () => {
      assert.deepStrictEqual(read({ qty: "1個" }), { price: null, quantity: 1, discount: null, id: null });
    });

    it("a quantity in 個", () => {
      assert.deepStrictEqual(read({ qty: "2個" }), { price: null, quantity: 2, discount: null, id: null });
    });

    it("a quantity in units", () => {
      assert.deepStrictEqual(read({ qty: "4 Units" }), { price: null, quantity: 4, discount: null, id: null });
    });

    it("a quantity in a single unit", () => {
      assert.deepStrictEqual(read({ qty: "1 unit" }), { price: null, quantity: 1, discount: null, id: null });
    });

    it("a quantity text without a unit has no quantity", () => {
      assert.deepStrictEqual(read({ qty: "毎月" }), { price: null, quantity: null, discount: null, id: null });
    });

    it("a tile without a quantity element has no quantity", () => {
      assert.deepStrictEqual(read({ price: "100" }), { price: 100, quantity: null, discount: null, id: null });
    });

    it("a decimal discount", () => {
      assert.deepStrictEqual(read({ savings: "7.5%" }), { price: null, quantity: null, discount: 7.5, id: null });
    });

    it("a discount of exactly 0", () => {
      assert.deepStrictEqual(read({ savings: "0%" }), { price: null, quantity: null, discount: 0, id: null });
    });

    it("a discount of exactly 100", () => {
      assert.deepStrictEqual(read({ savings: "100%" }), { price: null, quantity: null, discount: 100, id: null });
    });

    it("a discount above 100 is rejected", () => {
      assert.deepStrictEqual(read({ savings: "101%" }), { price: null, quantity: null, discount: null, id: null });
    });

    it("two numbers in the savings text are ambiguous", () => {
      assert.deepStrictEqual(read({ savings: "5% / 10%" }), { price: null, quantity: null, discount: null, id: null });
    });

    it("a tile without savings has no discount", () => {
      assert.deepStrictEqual(read({ price: "100" }), { price: 100, quantity: null, discount: null, id: null });
    });
  });

  describe("subscriptionId", () => {
    const idOf = (comments) => createEnv().subscriptionId(makeTile({ comments }));

    it("one injected id is returned", () => {
      assert.equal(idOf([idComment("sub1")]), "sub1");
    });

    it("no comments gives no id", () => {
      assert.equal(idOf([]), null);
    });

    it("the same id twice is still that id", () => {
      assert.equal(idOf([idComment("sub1"), idComment("sub1")]), "sub1");
    });

    it("two different ids are ambiguous", () => {
      assert.equal(idOf([idComment("sub1"), idComment("sub2")]), null);
    });

    it("a comment that is not an injection is ignored", () => {
      assert.equal(idOf([comment(" plain note "), idComment("sub1")]), "sub1");
    });

    it("an injection with invalid base64 content is ignored", () => {
      assert.equal(idOf([comment("k-injected k+b64 !!!"), idComment("sub1")]), "sub1");
    });

    it("an injection that is not JSON is ignored", () => {
      const notJson = `k-injected k+b64 ${Buffer.from("not json").toString("base64")}`;
      assert.equal(idOf([comment(notJson), idComment("sub1")]), "sub1");
    });

    it("an injection without k-data is ignored", () => {
      assert.equal(idOf([comment(encode({ other: 1 }))]), null);
    });

    it("an empty id is ignored", () => {
      assert.equal(idOf([idComment("")]), null);
    });

    it("a non-string id is ignored", () => {
      assert.equal(idOf([idComment(42)]), null);
    });

    it("an id of 512 characters is accepted", () => {
      assert.equal(idOf([idComment("a".repeat(512))]), "a".repeat(512));
    });

    it("an id of 513 characters is ignored", () => {
      assert.equal(idOf([idComment("a".repeat(513))]), null);
    });

    it("a tile that contains another tile has no safe scope", () => {
      const h = createEnv();
      const tile = makeTile({ comments: [idComment("sub1")] });
      tile.keyed.set(C.DELIVERY_ITEM_SELECTOR, [makeTile(), makeTile()]);
      assert.equal(h.subscriptionId(tile), null);
    });

    it("a scope shared with another tile is not used", () => {
      const h = createEnv();
      const tile = makeTile({ comments: [idComment("sub1")] });
      const wrap = tile.parentElement.parentElement;
      wrap.keyed.set(C.DELIVERY_ITEM_SELECTOR, [tile, makeTile()]);
      tile.parentElement.keyed.set(C.DELIVERY_ITEM_SELECTOR, [tile]);
      // wrap が2枚を含むので、読めるのは inner までで、コメントのある wrap には届かない。
      assert.equal(h.subscriptionId(tile), null);
    });
  });

  describe("expectedCount", () => {
    const countOf = (text) => {
      const doc = { querySelector: (selector) => (selector === COUNT_SELECTOR && text !== undefined ? textNode(text) : null) };
      return createEnv().expectedCount(doc);
    };

    it("reads the first number", () => assert.equal(countOf("3 件の配送"), 3));
    it("reads a fullwidth number", () => assert.equal(countOf("２件"), 2));
    it("text without digits gives null", () => assert.equal(countOf("なし"), null));
    it("a missing element gives null", () => assert.equal(countOf(undefined), null));
  });

  describe("extractPage", () => {
    const docOf = (map) => ({
      querySelector: (selector) => map[selector]?.[0] ?? null,
      querySelectorAll: (selector) => map[selector] ?? [],
    });
    const link = (href) => Object.assign(new FakeNode("a"), { attributes: new Map([["href", href]]) });

    describe("manage", () => {
      it("returns the items of every tile with the expected count", () => {
        const h = createEnv();
        const tiles = [makeTile({ price: "100", qty: "1個", savings: "5%" }), makeTile({ price: "200", qty: "2個", savings: "5%" })];
        const doc = docOf({ [`${C.DELIVERY_SECTION_SELECTOR} ${C.DELIVERY_ITEM_SELECTOR}`]: tiles, [COUNT_SELECTOR]: [textNode("2")] });
        assert.deepStrictEqual(h.extractPage(doc, "manage", null), {
          items: [
            { price: 100, quantity: 1, discount: 5, id: null },
            { price: 200, quantity: 2, discount: 5, id: null },
          ],
          expected: 2,
        });
      });

      it("a page without a count has no expected count", () => {
        const doc = docOf({});
        assert.deepStrictEqual(createEnv().extractPage(doc, "manage", null), { items: [], expected: null });
      });
    });

    describe("history", () => {
      it("returns the latest order url", () => {
        const doc = docOf({ "#deliveryHistoryPopover table a[href]": [link(orderUrl())] });
        assert.equal(createEnv().extractPage(doc, "history", null), orderUrl());
      });

      it("a page without a history link fails", () => {
        assert.throws(() => createEnv().extractPage(docOf({}), "history", null), { message: "Missing history" });
      });

      it("an invalid latest link fails instead of using an older order", () => {
        const doc = docOf({ "#deliveryHistoryPopover table a[href]": [link("https://evil.example/x"), link(orderUrl())] });
        assert.throws(() => createEnv().extractPage(doc, "history", null), { message: "URL" });
      });
    });

    describe("order", () => {
      const GRID = '[data-component="purchasedItemsRightGrid"]';
      const TITLE_LINKS = '[data-component="itemTitle"] a[href]';
      const PRICES = '[data-component="unitPrice"] .a-price .a-offscreen';
      const row = ({ hrefs = [productUrl()], prices = ["¥1,500"] } = {}) => {
        const node = new FakeNode("div");
        node.keyed.set(TITLE_LINKS, hrefs.map(link));
        node.keyed.set(PRICES, prices.map((text) => textNode(text)));
        return node;
      };
      const orderOf = (rows, asin = "B012345678") => createEnv().extractPage(docOf({ [GRID]: rows }), "order", asin);

      it("returns the unit price of the row for the ASIN", () => {
        assert.equal(orderOf([row()]), 1500);
      });

      it("repeated identical prices are one price", () => {
        assert.equal(orderOf([row({ prices: ["¥1,500", "¥1,500"] })]), 1500);
      });

      it("other rows are skipped", () => {
        assert.equal(orderOf([row({ hrefs: [productUrl("B000000000")], prices: ["¥1"] }), row()]), 1500);
      });

      it("a title link that is not a product link is ignored", () => {
        assert.equal(orderOf([row({ hrefs: ["https://evil.example/x", productUrl()] })]), 1500);
      });

      it("a row with two different products is ambiguous", () => {
        assert.throws(() => orderOf([row({ hrefs: [productUrl(), productUrl("B000000000")] })]), { message: "Ambiguous ordered product" });
      });

      it("a row without a price fails", () => {
        assert.throws(() => orderOf([row({ prices: [] })]), { message: "Missing ordered price" });
      });

      it("a row with an unreadable price fails", () => {
        assert.throws(() => orderOf([row({ prices: ["free"] })]), { message: "Missing ordered price" });
      });

      it("a row with different prices fails", () => {
        assert.throws(() => orderOf([row({ prices: ["¥1,500", "¥1,600"] })]), { message: "Missing ordered price" });
      });

      it("no row for the ASIN fails", () => {
        assert.throws(() => orderOf([row({ hrefs: [productUrl("B000000000")] })]), { message: "Ordered product mismatch" });
      });

      it("two rows for the ASIN fail", () => {
        assert.throws(() => orderOf([row(), row()]), { message: "Ordered product mismatch" });
      });
    });

    describe("subscription", () => {
      const PRODUCT_LINKS = 'a[href*="/dp/"]';
      const HISTORY_LINKS = 'a[href*="/auto-deliveries/deliveryHistory"]';
      const detailOf = (products, histories = []) =>
        createEnv().extractPage(docOf({ [PRODUCT_LINKS]: products.map(link), [HISTORY_LINKS]: histories.map(link) }), "subscription", null);

      it("returns the ASIN, a normalized product url and the history url", () => {
        assert.deepStrictEqual(detailOf([`${productUrl()}/ref=x`], [historyUrl()]),
          { asin: "B012345678", productUrl: productUrl(), historyUrl: historyUrl() });
      });

      it("the same product linked twice is one product", () => {
        assert.deepStrictEqual(detailOf([productUrl(), `${productUrl()}/ref=y`]),
          { asin: "B012345678", productUrl: productUrl(), historyUrl: null });
      });

      it("no product link is ambiguous", () => {
        assert.throws(() => detailOf([]), { message: "Ambiguous product" });
      });

      it("two products are ambiguous", () => {
        assert.throws(() => detailOf([productUrl(), productUrl("B000000000")]), { message: "Ambiguous product" });
      });

      it("a link outside the allowed range is ignored", () => {
        assert.deepStrictEqual(detailOf(["https://evil.example/dp/B000000000", productUrl()]),
          { asin: "B012345678", productUrl: productUrl(), historyUrl: null });
      });

      it("no history link gives a null history url", () => {
        assert.deepStrictEqual(detailOf([productUrl()]), { asin: "B012345678", productUrl: productUrl(), historyUrl: null });
      });

      it("two different history links give a null history url", () => {
        assert.deepStrictEqual(detailOf([productUrl()], [historyUrl("a"), historyUrl("b")]),
          { asin: "B012345678", productUrl: productUrl(), historyUrl: null });
      });

      it("an invalid history link is ignored", () => {
        assert.deepStrictEqual(detailOf([productUrl()], [`${historyUrl()}&extra=1`]),
          { asin: "B012345678", productUrl: productUrl(), historyUrl: null });
      });
    });

    describe("product", () => {
      const BASE_INPUT = 'input[name="items[0.base][additionalParameters][recurringDelivery][discount]"]';
      const TIER_MESSAGES = ".sns-delivery-buybox-upsell-message";
      const BLOCKS = "[id='sns-base-price'],[id='sns-tiered-price']";
      const input = (value) => Object.assign(new FakeNode("input"), { attributes: new Map([["value", value]]) });
      const block = (id, valueNodes) => {
        const node = new FakeNode("div");
        node.attributes.set("id", id);
        node.keyed.set(".apex-pricetopay-value", valueNodes);
        return node;
      };
      const priceValue = ({ whole, fraction, offscreen } = {}) => {
        const node = new FakeNode("div");
        if (whole !== undefined) node.keyed.set(".a-price-whole", [textNode(whole)]);
        if (fraction !== undefined) node.keyed.set(".a-price-fraction", [textNode(fraction)]);
        if (offscreen !== undefined) node.keyed.set(".a-offscreen", [textNode(offscreen)]);
        return node;
      };
      const pageOf = ({ asin = "B012345678", base = [], tiers = [], blocks = [] } = {}) =>
        createEnv().extractPage(docOf({
          [BASE_INPUT]: base.map(input),
          [TIER_MESSAGES]: tiers.map((text) => textNode(text)),
          [BLOCKS]: blocks,
          "#ASIN": asin ? [input(asin)] : [],
        }), "product", null);

      it("reads the ASIN", () => {
        assert.deepStrictEqual(pageOf({ asin: "B0AAAAAAAA" }), { asin: "B0AAAAAAAA", blocks: [], ambiguousDiscount: false });
      });

      it("a page without an ASIN field has an undefined ASIN", () => {
        assert.deepStrictEqual(pageOf({ asin: "" }), { asin: undefined, blocks: [], ambiguousDiscount: false });
      });

      it("the base block takes the base discounts and a price from whole and fraction", () => {
        const result = pageOf({ base: ["5"], blocks: [block("sns-base-price", [priceValue({ whole: "1,234.", fraction: "50" })])] });
        assert.deepStrictEqual(result.blocks, [{ discounts: [5], prices: [1234.5] }]);
      });

      it("a whole price without a fraction", () => {
        const result = pageOf({ base: ["5"], blocks: [block("sns-base-price", [priceValue({ whole: "980" })])] });
        assert.deepStrictEqual(result.blocks[0].prices, [980]);
      });

      it("a price taken from the offscreen text when no whole part exists", () => {
        const result = pageOf({ base: ["5"], blocks: [block("sns-base-price", [priceValue({ offscreen: "¥1,100" })])] });
        assert.deepStrictEqual(result.blocks[0].prices, [1100]);
      });

      it("an unreadable price is dropped", () => {
        const result = pageOf({ base: ["5"], blocks: [block("sns-base-price", [priceValue({ offscreen: "free" })])] });
        assert.deepStrictEqual(result.blocks[0].prices, []);
      });

      it("the tiered block takes the percentages of the upsell messages", () => {
        const result = pageOf({ tiers: ["3個以上で 10% 引き", "5%"], blocks: [block("sns-tiered-price", [])] });
        assert.deepStrictEqual(result.blocks, [{ discounts: [10, 5], prices: [] }]);
      });

      it("base discounts that are not numbers are dropped", () => {
        assert.deepStrictEqual(pageOf({ base: ["abc", "7.5"], blocks: [block("sns-base-price", [])] }).blocks[0].discounts, [7.5]);
      });

      it("one discount value repeated is not ambiguous", () => {
        assert.equal(pageOf({ base: ["5", "5"] }).ambiguousDiscount, false);
      });

      it("two different base discounts are ambiguous", () => {
        assert.equal(pageOf({ base: ["5", "10"] }).ambiguousDiscount, true);
      });

      it("two different tier percentages are ambiguous", () => {
        assert.equal(pageOf({ tiers: ["5%", "10%"] }).ambiguousDiscount, true);
      });
    });
  });

  describe("readPage", () => {
    const emptyManage = { querySelector: () => null, querySelectorAll: () => [] };

    it("fetches with the safe request options", async () => {
      const h = enabledEnv();
      h.pages.set(manageUrl(), emptyManage);
      await h.readPage(manageUrl(), "manage");
      const { options } = h.fetches[0];
      assert.deepStrictEqual(
        { method: options.method, credentials: options.credentials, redirect: options.redirect, referrerPolicy: options.referrerPolicy, cache: options.cache },
        { method: "GET", credentials: "same-origin", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store" }
      );
    });

    it("returns only the extracted values", async () => {
      const h = enabledEnv();
      h.pages.set(manageUrl(), emptyManage);
      assert.deepStrictEqual(await h.readPage(manageUrl(), "manage"), { items: [], expected: null });
    });

    it("the same url is fetched once", async () => {
      const h = enabledEnv();
      h.pages.set(manageUrl(), emptyManage);
      await Promise.all([h.readPage(manageUrl(), "manage"), h.readPage(manageUrl(), "manage")]);
      assert.equal(h.fetches.length, 1);
    });

    it("a failed request is remembered and not retried", async () => {
      const h = enabledEnv();
      h.failures.set(manageUrl(), true);
      await assert.rejects(h.readPage(manageUrl(), "manage"), { message: "Response" });
      await assert.rejects(h.readPage(manageUrl(), "manage"), { message: "Response" });
      assert.equal(h.fetches.length, 1);
    });

    it("an invalid url is rejected before any request", () => {
      const h = enabledEnv();
      assert.throws(() => h.readPage("https://evil.example/x", "manage"), { message: "URL" });
    });

    it("a request made while disabled does not fetch", async () => {
      const h = createEnv();
      await assert.rejects(h.readPage(manageUrl(), "manage"), { message: "Stale" });
      assert.equal(h.fetches.length, 0);
    });

    it("a request for another order asin is a separate request", async () => {
      const h = enabledEnv();
      h.pages.set(orderUrl(), { querySelectorAll: () => [] });
      const first = h.readPage(orderUrl(), "order", "B012345678");
      const second = h.readPage(orderUrl(), "order", "B000000000");
      await Promise.allSettled([first, second]);
      assert.equal(h.fetches.length, 2);
    });

    it("at most two requests run at once and the third starts when one ends", async () => {
      const h = enabledEnv();
      const urls = ["a", "b", "c"].map((id) => subscriptionUrl(id));
      const open = new Map();
      for (const url of urls) h.gates.set(url, new Promise((resolve) => open.set(url, resolve)));
      const pending = urls.map((url) => h.readPage(url, "subscription").catch(() => {}));
      await flush();
      const startedBefore = h.fetches.length;
      open.get(urls[0])();
      await flush();
      const startedAfter = h.fetches.length;
      for (const url of urls) open.get(url)();
      await Promise.all(pending);
      assert.deepStrictEqual([startedBefore, startedAfter], [2, 3]);
    });

    it("a reset rejects running requests as a bad response and cancels waiting ones", async () => {
      const h = enabledEnv();
      const urls = ["a", "b", "c"].map((id) => subscriptionUrl(id));
      const open = new Map();
      for (const url of urls) h.gates.set(url, new Promise((resolve) => open.set(url, resolve)));
      const pending = urls.map((url) => h.readPage(url, "subscription").then(() => "ok", (error) => error.message));
      await flush();
      h.location.href = urlOf("/other");
      h.tick();
      for (const url of urls) open.get(url)();
      assert.deepStrictEqual(await Promise.all(pending), ["Response", "Response", "Aborted"]);
    });
  });

  describe("referencePrice and totalItems", () => {
    const PRODUCT_ASIN = "B012345678";
    const subscriptionDoc = (products = [productUrl()], histories = [historyUrl()]) => ({
      querySelector: () => null,
      querySelectorAll: (selector) => {
        const source = selector.includes("deliveryHistory") ? histories : selector.includes("/dp/") ? products : [];
        return source.map((href) => Object.assign(new FakeNode("a"), { attributes: new Map([["href", href]]) }));
      },
    });
    const item = (overrides = {}) => ({ id: "sub1", discount: 5, price: null, quantity: 1, ...overrides });

    // product / order ページは extractPage の実コードを通す必要があるため、そのセレクタを使う偽 doc を作る。
    function productPage({ asin = PRODUCT_ASIN, base = ["5"], blocks = [{ id: "sns-base-price", prices: ["900"] }], tiers = [] } = {}) {
      const input = (value) => Object.assign(new FakeNode("input"), { attributes: new Map([["value", value]]) });
      const blockNodes = blocks.map(({ id, prices }) => {
        const node = new FakeNode("div");
        node.attributes.set("id", id);
        node.keyed.set(".apex-pricetopay-value", prices.map((price) => {
          const value = new FakeNode("div");
          value.keyed.set(".a-offscreen", [textNode(price)]);
          return value;
        }));
        return node;
      });
      return {
        querySelector: (selector) => (selector === "#ASIN" && asin ? input(asin) : null),
        querySelectorAll: (selector) => {
          if (selector.startsWith("input[name=")) return base.map(input);
          if (selector === ".sns-delivery-buybox-upsell-message") return tiers.map((text) => textNode(text));
          if (selector.startsWith("[id='sns-base-price']")) return blockNodes;
          return [];
        },
      };
    }
    function orderPage(price) {
      const row = new FakeNode("div");
      const titleLink = Object.assign(new FakeNode("a"), { attributes: new Map([["href", productUrl()]]) });
      row.keyed.set('[data-component="itemTitle"] a[href]', [titleLink]);
      row.keyed.set('[data-component="unitPrice"] .a-price .a-offscreen', [textNode(price)]);
      return { querySelectorAll: (selector) => (selector === '[data-component="purchasedItemsRightGrid"]' ? [row] : []) };
    }
    function historyPage(order = orderUrl()) {
      return { querySelector: (selector) => (selector === "#deliveryHistoryPopover table a[href]" ? Object.assign(new FakeNode("a"), { attributes: new Map([["href", order]]) }) : null) };
    }
    function pagesEnv({ product = productPage(), histories = [historyUrl()], history = historyPage(), order = orderPage("¥800") } = {}) {
      const h = enabledEnv();
      h.pages.set(subscriptionUrl(), subscriptionDoc([productUrl()], histories));
      h.pages.set(productUrl(), product);
      h.pages.set(historyUrl(), history);
      h.pages.set(orderUrl(), order);
      return h;
    }

    describe("referencePrice", () => {
      it("returns the current plan price for the item's discount", async () => {
        const h = pagesEnv();
        assert.deepStrictEqual(await h.referencePrice(item(), manageUrl()), { price: 900, previous: false });
      });

      it("requests the subscription, then the product", async () => {
        const h = pagesEnv();
        await h.referencePrice(item(), manageUrl());
        assert.deepStrictEqual(h.fetches.map((f) => f.url), [subscriptionUrl(), productUrl()]);
      });

      it("an item without an id fails", async () => {
        await assert.rejects(pagesEnv().referencePrice(item({ id: null }), manageUrl()), { message: "Missing identity" });
      });

      it("an item without a discount fails", async () => {
        await assert.rejects(pagesEnv().referencePrice(item({ discount: null }), manageUrl()), { message: "Missing identity" });
      });

      it("a product page for another ASIN fails", async () => {
        const h = pagesEnv({ product: productPage({ asin: "B0AAAAAAAA" }) });
        await assert.rejects(h.referencePrice(item(), manageUrl()), { message: "ASIN mismatch" });
      });

      it("two different base discounts fail as an ambiguous plan", async () => {
        const h = pagesEnv({ product: productPage({ base: ["5", "10"] }) });
        await assert.rejects(h.referencePrice(item(), manageUrl()), { message: "Ambiguous current plan" });
      });

      it("a block with two different prices fails as an ambiguous plan", async () => {
        const h = pagesEnv({ product: productPage({ blocks: [{ id: "sns-base-price", prices: ["900", "950"] }] }) });
        await assert.rejects(h.referencePrice(item(), manageUrl()), { message: "Ambiguous current plan" });
      });

      it("two blocks with different matching prices fail", async () => {
        const h = pagesEnv({ product: productPage({ tiers: ["5%"], blocks: [{ id: "sns-base-price", prices: ["900"] }, { id: "sns-tiered-price", prices: ["850"] }] }) });
        await assert.rejects(h.referencePrice(item(), manageUrl()), { message: "Ambiguous price" });
      });

      it("two blocks with the same matching price give that price", async () => {
        const h = pagesEnv({ product: productPage({ tiers: ["5%"], blocks: [{ id: "sns-base-price", prices: ["900"] }, { id: "sns-tiered-price", prices: ["900"] }] }) });
        assert.deepStrictEqual(await h.referencePrice(item(), manageUrl()), { price: 900, previous: false });
      });

      it("no current price for the discount falls back to the latest order price", async () => {
        const h = pagesEnv({ product: productPage({ base: ["10"] }) });
        assert.deepStrictEqual(await h.referencePrice(item(), manageUrl()), { price: 800, previous: true });
      });

      it("the fallback follows subscription, product, history, then order", async () => {
        const h = pagesEnv({ product: productPage({ base: ["10"] }) });
        await h.referencePrice(item(), manageUrl());
        assert.deepStrictEqual(h.fetches.map((f) => f.url), [subscriptionUrl(), productUrl(), historyUrl(), orderUrl()]);
      });

      it("a block without discounts is never matched and the order price is used", async () => {
        const h = pagesEnv({ product: productPage({ base: [] }) });
        assert.deepStrictEqual(await h.referencePrice(item(), manageUrl()), { price: 800, previous: true });
      });

      it("no price and no history link fails", async () => {
        const h = pagesEnv({ product: productPage({ base: ["10"] }), histories: [] });
        await assert.rejects(h.referencePrice(item(), manageUrl()), { message: "Missing price history" });
      });

      it("a history link for another subscription fails", async () => {
        const h = pagesEnv({ product: productPage({ base: ["10"] }), histories: [historyUrl("other")] });
        await assert.rejects(h.referencePrice(item(), manageUrl()), { message: "Missing price history" });
      });
    });

    describe("totalItems", () => {
      const priced = (price, quantity) => ({ price, quantity, discount: 5, id: "sub1" });
      const total = (items, expected, h = pagesEnv()) => h.totalItems(items, expected, manageUrl());

      it("sums unit price times quantity", async () => {
        assert.deepStrictEqual(await total([priced(100, 2), priced(250, 1)], 2),
          { total: 450, reference: false, previous: false, previousCount: 0 });
      });

      it("an item without a price uses the current plan price and marks a reference total", async () => {
        assert.deepStrictEqual(await total([priced(100, 1), item({ quantity: 2 })], 2),
          { total: 1900, reference: true, previous: false, previousCount: 0 });
      });

      it("an item priced from an earlier order marks a previous total", async () => {
        const h = pagesEnv({ product: productPage({ base: ["10"] }) });
        assert.deepStrictEqual(await total([item({ quantity: 3 })], 1, h),
          { total: 2400, reference: true, previous: true, previousCount: 1 });
      });

      it("no items fail as incomplete", async () => {
        await assert.rejects(total([], 0), { message: "Incomplete delivery" });
      });

      it("an unknown expected count fails as incomplete", async () => {
        await assert.rejects(total([priced(100, 1)], null), { message: "Incomplete delivery" });
      });

      it("a different expected count fails as incomplete", async () => {
        await assert.rejects(total([priced(100, 1)], 2), { message: "Incomplete delivery" });
      });

      for (const [name, quantity] of [["a missing", null], ["a zero", 0], ["a fractional", 1.5], ["an unsafe", Number.MAX_SAFE_INTEGER + 1]]) {
        it(`${name} quantity fails`, async () => {
          await assert.rejects(total([priced(100, quantity)], 1), { message: "Quantity" });
        });
      }

      it("a failing reference price fails the whole total", async () => {
        await assert.rejects(total([item({ id: null })], 1), { message: "Missing identity" });
      });
    });
  });

  describe("showTotal", () => {
    const show = (state) => {
      const h = createEnv();
      const target = new FakeNode("div");
      h.document.body.append(target);
      h.showTotal(target, state);
      return { h, target };
    };
    const rootOf = (target) => target.children.find((node) => node.classList.contains(ROOT));
    const textsOf = (root) => [...root.descendants()].filter((node) => node.ownText).map((node) => [node.className, node.ownText]);

    it("loading shows the loading label only", () => {
      const { target } = show({ status: "loading" });
      assert.deepStrictEqual(textsOf(rootOf(target)), [[`${ROOT}__txt`, "Loading total…"]]);
    });

    it("failed shows the unavailable label only", () => {
      const { target } = show({ status: "failed" });
      assert.deepStrictEqual(textsOf(rootOf(target)), [[`${ROOT}__txt`, "Could not retrieve the total"], [`${ROOT}__note`, "Reload the page to try again"]]);
    });

    it("ready shows the total label and the yen amount", () => {
      const { target } = show({ status: "ready", total: 12345 });
      assert.deepStrictEqual(textsOf(rootOf(target)), [[`${ROOT}__txt`, "Total"], [`${ROOT}__price`, "¥12,345"]]);
    });

    it("a reference total shows the current price label and the note", () => {
      const { target } = show({ status: "ready", total: 1000, reference: true });
      assert.deepStrictEqual(textsOf(rootOf(target)), [
        [`${ROOT}__txt`, "Estimated total (current prices)"], [`${ROOT}__price`, "¥1,000"], [`${ROOT}__note`, "The billed amount may change"],
      ]);
    });

    it("a previous-price total wins over the reference label", () => {
      const { target } = show({ status: "ready", total: 1000, reference: true, previous: true });
      assert.equal(textsOf(rootOf(target))[0][1], "Estimated total (includes previous prices)");
    });

    it("sets the note role on the root", () => {
      const { target } = show({ status: "loading" });
      assert.equal(rootOf(target).getAttribute("role"), "note");
    });

    it("showing the same state again keeps the same nodes", () => {
      const { h, target } = show({ status: "ready", total: 1000 });
      const inner = rootOf(target).children[0];
      h.showTotal(target, { status: "ready", total: 1000 });
      assert.deepStrictEqual([target.children.length, rootOf(target).children[0] === inner], [1, true]);
    });

    it("a new state rewrites the same root in place", () => {
      const { h, target } = show({ status: "loading" });
      h.showTotal(target, { status: "ready", total: 500 });
      assert.deepStrictEqual([target.children.length, textsOf(rootOf(target)).map(([, text]) => text)], [1, ["Total", "¥500"]]);
    });

    it("exposes the state through data-status and aria-busy", () => {
      const { h, target } = show({ status: "loading" });
      const root = rootOf(target);
      assert.deepStrictEqual([root.getAttribute("data-status"), root.getAttribute("aria-busy")], ["loading", "true"]);
      h.showTotal(target, { status: "ready", total: 500 });
      assert.deepStrictEqual([root.getAttribute("data-status"), root.getAttribute("aria-busy")], ["ready", null]);
      h.showTotal(target, { status: "failed" });
      assert.deepStrictEqual([root.getAttribute("data-status"), root.getAttribute("aria-busy")], ["failed", null]);
    });

    it("marks only a reference total with data-estimate", () => {
      const { h, target } = show({ status: "ready", total: 1000, reference: true });
      const root = rootOf(target);
      assert.equal(root.getAttribute("data-estimate"), "true");
      h.showTotal(target, { status: "ready", total: 1000 });
      assert.equal(root.getAttribute("data-estimate"), null);
    });

    it("a previous-price total names how many items use the previous price", () => {
      const { target } = show({ status: "ready", total: 1000, reference: true, previous: true, previousCount: 2 });
      assert.equal(textsOf(rootOf(target)).at(-1)[1], "The billed amount may change / 2 item(s) use the previous price");
    });

    it("keeps at most two decimals and drops a zero fraction", () => {
      assert.equal(textsOf(rootOf(show({ status: "ready", total: 1234.5678 }).target))[1][1], "¥1,234.57");
      assert.equal(textsOf(rootOf(show({ status: "ready", total: 1500 }).target))[1][1], "¥1,500");
    });

    it("a reference state going back to a plain one drops the note", () => {
      const { h, target } = show({ status: "ready", total: 1000, reference: true });
      h.showTotal(target, { status: "ready", total: 1000 });
      assert.deepStrictEqual(textsOf(rootOf(target)).map(([cls]) => cls), [`${ROOT}__txt`, `${ROOT}__price`]);
    });
  });

  describe("renderAllTotals", () => {
    const rootsIn = (node) => [...node.descendants()].filter((child) => child.classList.contains(ROOT));
    const labelOf = (root) => [...root.descendants()].filter((node) => node.ownText).map((node) => node.ownText).join(" ");
    const FAILED_LABEL = "Could not retrieve the total Reload the page to try again";
    const attachNode = (h, tag = "div") => { const node = new FakeNode(tag); h.document.body.append(node); return node; };

    function overviewCard(h, { id = "bundle1", links = [manageUrl()], text = "card" } = {}) {
      const card = attachNode(h);
      card.attributes.set("id", id);
      card.ownText = text;
      card.keyed.set("a[href]", links.map((href) => Object.assign(new FakeNode("a"), { attributes: new Map([["href", href]]) })));
      return card;
    }
    const manageDoc = (tiles, count) => ({
      querySelector: (selector) => (selector === COUNT_SELECTOR && count !== undefined ? textNode(String(count)) : null),
      querySelectorAll: (selector) => (selector === `${C.DELIVERY_SECTION_SELECTOR} ${C.DELIVERY_ITEM_SELECTOR}` ? tiles : []),
    });
    const registerCards = (h, ...cards) => h.document.keyed.set(C.OVERVIEW_CARD_SELECTOR, cards);

    it("does nothing while disabled", () => {
      const h = createEnv();
      const card = overviewCard(h);
      registerCards(h, card);
      h.render();
      assert.deepStrictEqual(rootsIn(card), []);
    });

    it("an overview card shows loading first and the total once the manage page is read", async () => {
      const h = createEnv();
      const card = overviewCard(h);
      registerCards(h, card);
      h.pages.set(manageUrl(), manageDoc([makeTile({ price: "100", qty: "2個", savings: "5%" }), makeTile({ price: "50", qty: "1個", savings: "5%" })], 2));
      h.enable();
      h.render();
      const first = labelOf(rootsIn(card)[0]);
      await flush();
      h.render();
      assert.deepStrictEqual([first, labelOf(rootsIn(card)[0])], ["Loading total…", "Total ¥250"]);
    });

    it("a card without a manage link shows the unavailable label", () => {
      const h = enabledEnv();
      const card = overviewCard(h, { links: [] });
      registerCards(h, card);
      h.render();
      assert.equal(labelOf(rootsIn(card)[0]), FAILED_LABEL);
    });

    it("a card with two different manage links shows the unavailable label", () => {
      const h = enabledEnv();
      const card = overviewCard(h, { links: [manageUrl(), manageUrl({ deliveryDate: "20260202" })] });
      registerCards(h, card);
      h.render();
      assert.equal(labelOf(rootsIn(card)[0]), FAILED_LABEL);
    });

    it("a manage link for another bundle is not used", () => {
      const h = enabledEnv();
      const card = overviewCard(h, { id: "other-bundle" });
      registerCards(h, card);
      h.render();
      assert.equal(labelOf(rootsIn(card)[0]), FAILED_LABEL);
    });

    it("a manage page that cannot be read ends as unavailable", async () => {
      const h = createEnv();
      const card = overviewCard(h);
      registerCards(h, card);
      h.failures.set(manageUrl(), true);
      h.enable();
      h.render();
      await flush();
      h.render();
      assert.equal(labelOf(rootsIn(card)[0]), FAILED_LABEL);
    });

    it("the same card rendered again does not fetch again", async () => {
      const h = createEnv();
      const card = overviewCard(h);
      registerCards(h, card);
      h.pages.set(manageUrl(), manageDoc([makeTile({ price: "100", qty: "1個", savings: "5%" })], 1));
      h.enable();
      h.render();
      await flush();
      h.render();
      await flush();
      assert.equal(h.fetches.length, 1);
    });

    it("a card whose text changed is fetched again", async () => {
      const h = createEnv();
      const card = overviewCard(h);
      registerCards(h, card);
      h.pages.set(manageUrl(), manageDoc([makeTile({ price: "100", qty: "1個", savings: "5%" })], 1));
      h.enable();
      h.render();
      await flush();
      h.render();
      card.ownText = "card changed";
      h.render();
      await flush();
      assert.equal(h.fetches.length, 2);
    });

    it("a legacy delivery section always shows the unavailable label", () => {
      const h = enabledEnv();
      const section = attachNode(h);
      const target = new FakeNode("div");
      section.append(target);
      section.keyed.set(C.INSERT_TARGET_SELECTOR, [target]);
      h.document.keyed.set(C.SECTION_SELECTOR, [section]);
      h.render();
      assert.equal(labelOf(rootsIn(target)[0]), FAILED_LABEL);
    });

    describe("delivery page sections", () => {
      function deliveryPage(h, tiles, count) {
        const section = attachNode(h);
        const target = new FakeNode("div");
        section.append(target);
        section.keyed.set(C.DELIVERY_TARGET_SELECTOR, [target]);
        section.keyed.set(C.DELIVERY_ITEM_SELECTOR, tiles);
        h.document.keyed.set(C.DELIVERY_SECTION_SELECTOR, [section]);
        h.document.keyed.set(`${C.DELIVERY_SECTION_SELECTOR} ${C.DELIVERY_ITEM_SELECTOR}`, tiles);
        if (count !== undefined) h.document.keyed.set(COUNT_SELECTOR, [textNode(String(count))]);
        return target;
      }

      it("a complete page shows the section total", async () => {
        const h = enabledEnv();
        const target = deliveryPage(h, [makeTile({ price: "100", qty: "2個" }), makeTile({ price: "300", qty: "1個" })], 2);
        h.render();
        await flush();
        h.render();
        assert.equal(labelOf(rootsIn(target)[0]), "Total ¥500");
      });

      it("a page whose count differs from the tiles read shows the unavailable label", async () => {
        const h = enabledEnv();
        const target = deliveryPage(h, [makeTile({ price: "100", qty: "2個" })], 3);
        h.render();
        await flush();
        h.render();
        assert.equal(labelOf(rootsIn(target)[0]), FAILED_LABEL);
      });

      it("a page without a count shows the unavailable label", async () => {
        const h = enabledEnv();
        const target = deliveryPage(h, [makeTile({ price: "100", qty: "2個" })]);
        h.render();
        await flush();
        h.render();
        assert.equal(labelOf(rootsIn(target)[0]), FAILED_LABEL);
      });

      it("a section without a target is skipped", () => {
        const h = enabledEnv();
        const section = attachNode(h);
        h.document.keyed.set(C.DELIVERY_SECTION_SELECTOR, [section]);
        assert.doesNotThrow(() => h.render());
      });
    });

    it("a render after the page url changed is skipped until the timer catches up", () => {
      const h = enabledEnv();
      const card = overviewCard(h, { links: [] });
      registerCards(h, card);
      h.location.href = urlOf("/elsewhere");
      h.render();
      assert.deepStrictEqual(rootsIn(card), []);
    });
  });
});
