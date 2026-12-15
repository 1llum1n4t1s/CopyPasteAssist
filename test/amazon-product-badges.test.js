"use strict";

// amazon-ranking-jump.js（ランキング移動ボタン）と amazon-merchant-info.js（販売元・出荷元バッジ）。
// ScanRunner は render / cleanup を直接呼ぶ偽物にし、CleanerCore は購読設定を捕まえる偽物にする。
// セレクタは定数から引いて偽 DOM に登録するため、「セレクタが実 Amazon の HTML に当たるか」は未検証（実ブラウザ要）。
// 押し下げ判定: 両 src は ScanRunner の render/cleanup が DOM を直接読み書きする IIFE 内の関数で、
// 純粋部分は「リンク選択」「isInternal 判定」程度。いずれも DOM 取得と一体のため全テスト「残す（src は取り出し不可）」。
// 取り出し候補: amazon-ranking-jump.js の移動先選択（最後の細分類リンク優先）、amazon-merchant-info.js の isInternal 判定。
// 純粋関数（parseRank / categoryLabel / isAmazonDirectName / classify / AmazonProductBar）は末尾の describe で境界値を検証する。
// 重複は無く、旧デザインの前提（role=button / aria-label / 絵文字 / 隣接挿入）のテストは新しい 1 行共有の設計に合わせて書き直した。

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const G = require("./_load-actions.js");
const { loadContentScript, FakeNode, createFakeDocument } = require("./_content-harness.js");

const RANKING = G.AmazonRankingJump;
const MERCHANT = G.AmazonMerchantInfo;
const RANKING_ROOT = RANKING.ROOT_CLASS;
const MERCHANT_ROOT = MERCHANT.ROOT_CLASS;
const BAR = G.AmazonProductBar;
const BAR_ROOT = BAR.ROOT_CLASS;

const SUB_HREF = "https://www.amazon.co.jp/gp/bestsellers/electronics/19349884051/ref=pd_zg_hrsr_electronics";
const OTHER_SUB_HREF = "https://www.amazon.co.jp/gp/bestsellers/kitchen/2189052051/ref=pd_zg_hrsr_kitchen";
const BROAD_HREF = "https://www.amazon.co.jp/gp/bestsellers/electronics/ref=pd_zg_ts_electronics";

const createEnv = (file, { guard = false, topFrame = true, document = createFakeDocument() } = {}) => {
  const window = guard ? { [file === "amazon-ranking-jump.js" ? "__cpaAmazonRankingJumpRunning" : "__cpaAmazonMerchantInfoRunning"]: true } : {};
  window.top = topFrame ? window : {};
  const subscriptions = [];
  const runners = [];
  const globals = {
    window, document,
    AmazonRankingJump: RANKING,
    AmazonMerchantInfo: MERCHANT,
    AmazonProductBar: BAR,
    StorageKeys: G.StorageKeys,
    Actions: G.Actions,
    CleanerCore: { subscribeBoolean: (config) => subscriptions.push(config) },
    ScanRunner: {
      create: (config) => {
        const runner = { config, started: 0, stopped: 0, start() { this.started++; config.render(); }, stop() { this.stopped++; config.cleanup(); } };
        runners.push(runner);
        return runner;
      },
      safeMsg: (_key, fallback, substitutions) => (substitutions === undefined ? fallback : fallback),
    },
  };
  loadContentScript(file, globals);
  return {
    document, subscriptions, runners,
    toggle: (enabled) => subscriptions[0].onUpdate(enabled),
    render: () => runners[0].config.render(),
  };
};

/** body に取り付けた id 付きの要素を作り、document の id 検索から見えるようにする。 */
const attach = (h, tag = "div", id) => {
  const node = new FakeNode(tag);
  if (id) node.setAttribute("id", id);
  h.document.body.append(node);
  return node;
};

const rankingAnchor = (href, text) => {
  const anchor = new FakeNode("a");
  anchor.href = href;
  anchor.textContent = text;
  return anchor;
};

/** 「カテゴリ名 - N位」の 1 行（リンクの親要素）を作り、その中のリンクを返す。 */
const rankingAnchorInLine = (href, text, rest) => {
  const line = new FakeNode("span");
  const anchor = rankingAnchor(href, text);
  const tail = new FakeNode("span");
  tail.textContent = rest;
  line.append(anchor, tail);
  return anchor;
};

/** 商品詳細コンテナを登録し、中のランキングリンクを返す。 */
const setContainer = (h, selector, anchors) => {
  const container = attach(h);
  container.keyed.set(RANKING.BESTSELLER_LINK_SELECTOR, anchors);
  h.document.keyed.set(selector, [container]);
  return container;
};

/** 最初の remove だけ例外にし、2 回目以降は本来の削除を行う（detached 要素の再現）。 */
const failOnce = (node) => {
  const original = node.remove.bind(node);
  let failed = false;
  node.remove = () => { if (!failed) { failed = true; throw new Error("detached"); } original(); };
};

const bars = (h) => h.document.documentElement.querySelectorAll(`.${BAR_ROOT}`);
const buttons = (h) => h.document.documentElement.querySelectorAll(`.${RANKING_ROOT}`);
const panels = (h) => h.document.documentElement.querySelectorAll(`.${MERCHANT_ROOT}`);

describe("amazon-ranking-jump.js", () => {
  const rankingEnv = (options) => createEnv("amazon-ranking-jump.js", options);
  const [DETAIL_FIRST, DETAIL_SECOND] = RANKING.DETAIL_CONTAINER_SELECTORS;

  describe("起動と購読", () => {
    it("a top frame subscribes once with the ranking key and action", () => {
      const { subscriptions } = rankingEnv();
      assert.deepStrictEqual(
        subscriptions.map(({ masterKey, applyAction }) => ({ masterKey, applyAction })),
        [{ masterKey: G.StorageKeys.AMAZON_RANKING_JUMP_ENABLED, applyAction: G.Actions.APPLY_AMAZON_RANKING_JUMP_CS }]
      );
    });

    it("a second load subscribes nothing", () => {
      assert.deepStrictEqual(rankingEnv({ guard: true }).subscriptions, []);
    });

    it("an iframe subscribes nothing", () => {
      assert.deepStrictEqual(rankingEnv({ topFrame: false }).subscriptions, []);
    });

    it("the master on starts the runner and off stops it", () => {
      const h = rankingEnv();
      h.toggle(true);
      h.toggle(false);
      assert.deepStrictEqual([h.runners[0].started, h.runners[0].stopped], [1, 1]);
    });
  });

  describe("移動先の選択", () => {
    it("no ranking link anywhere adds no button", () => {
      const h = rankingEnv();
      h.toggle(true);
      assert.deepStrictEqual(buttons(h), []);
    });

    it("a container without links adds no button", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, []);
      h.toggle(true);
      assert.deepStrictEqual(buttons(h), []);
    });

    it("the last subcategory link wins over a broad category link", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(BROAD_HREF, "Electronics"), rankingAnchor(SUB_HREF, "Headphones"), rankingAnchor(BROAD_HREF, "Again")]);
      h.toggle(true);
      assert.deepStrictEqual(buttons(h).map((b) => b.getAttribute("href")), [SUB_HREF]);
    });

    it("with several subcategory links the last in DOM order wins", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(SUB_HREF, "Headphones"), rankingAnchor(OTHER_SUB_HREF, "Kettles")]);
      h.toggle(true);
      assert.deepStrictEqual(buttons(h).map((b) => b.getAttribute("href")), [OTHER_SUB_HREF]);
    });

    it("only broad links fall back to the last one", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(BROAD_HREF, "Electronics"), rankingAnchor(`${BROAD_HREF}?x=1`, "Electronics 2")]);
      h.toggle(true);
      assert.deepStrictEqual(buttons(h).map((b) => b.getAttribute("href")), [`${BROAD_HREF}?x=1`]);
    });

    it("a link without an href is ignored", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(BROAD_HREF, "Electronics"), rankingAnchor("", "Broken")]);
      h.toggle(true);
      assert.deepStrictEqual(buttons(h).map((b) => b.getAttribute("href")), [BROAD_HREF]);
    });

    it("links from two containers are pooled in selector order", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(SUB_HREF, "Headphones")]);
      setContainer(h, DETAIL_SECOND, [rankingAnchor(OTHER_SUB_HREF, "Kettles")]);
      h.toggle(true);
      assert.deepStrictEqual(buttons(h).map((b) => b.getAttribute("href")), [OTHER_SUB_HREF]);
    });
  });

  describe("ボタンの描画", () => {
    const rendered = () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(SUB_HREF, "  Headphones ")]);
      h.toggle(true);
      return h;
    };
    const catOf = (h) => buttons(h)[0].querySelector(`.${RANKING_ROOT}__cat`);

    it("builds a plain link with the localized label and no button role", () => {
      const h = rendered();
      const [button] = buttons(h);
      assert.deepStrictEqual(
        [button.tagName, button.getAttribute("role"), button.getAttribute("aria-label"), button.querySelector(`.${RANKING_ROOT}__label`).textContent],
        ["A", null, null, "Best Sellers Rank"]
      );
    });

    it("the icon and the chevron are hidden from assistive technology", () => {
      const [button] = buttons(rendered());
      assert.deepStrictEqual(
        [`icon`, `chevron`].map((name) => button.querySelector(`.${RANKING_ROOT}__${name}`).getAttribute("aria-hidden")),
        ["true", "true"]
      );
    });

    it("reads the rank from the line around the link and shows it", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchorInLine(SUB_HREF, "人工知能", " - 2,518位")]);
      h.toggle(true);
      const rank = buttons(h)[0].querySelector(`.${RANKING_ROOT}__rank`);
      assert.deepStrictEqual([rank.textContent, rank.classList.contains("hidden")], ["#2,518", false]);
    });

    it("without a readable rank the rank stays hidden", () => {
      const [button] = buttons(rendered());
      const rank = button.querySelector(`.${RANKING_ROOT}__rank`);
      assert.deepStrictEqual([rank.textContent, rank.classList.contains("hidden")], ["", true]);
    });

    it("the title holds the full label, rank and category", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchorInLine(SUB_HREF, "人工知能", " - 2,518位")]);
      h.toggle(true);
      assert.equal(buttons(h)[0].getAttribute("title"), "Best Sellers Rank #2,518 人工知能");
    });

    it("strips the see-ranking suffix from a broad category name", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(BROAD_HREF, "本の売れ筋ランキングを見る")]);
      h.toggle(true);
      assert.equal(buttons(h)[0].querySelector(`.${RANKING_ROOT}__cat`).textContent, "本");
    });

    it("shows the trimmed category name and unhides it", () => {
      const h = rendered();
      assert.deepStrictEqual([catOf(h).textContent, catOf(h).classList.contains("hidden")], ["Headphones", false]);
    });

    it("a blank category name keeps the category label hidden", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(SUB_HREF, "   ")]);
      h.toggle(true);
      assert.deepStrictEqual([catOf(h).textContent, catOf(h).classList.contains("hidden")], ["", true]);
    });

    it("rendering again keeps a single button", () => {
      const h = rendered();
      h.render();
      assert.equal(buttons(h).length, 1);
    });

    it("a changed target updates the href and category in place", () => {
      const h = rankingEnv();
      const container = setContainer(h, DETAIL_FIRST, [rankingAnchor(SUB_HREF, "Headphones")]);
      h.toggle(true);
      container.keyed.set(RANKING.BESTSELLER_LINK_SELECTOR, [rankingAnchor(OTHER_SUB_HREF, "Kettles")]);
      h.render();
      assert.deepStrictEqual([buttons(h).length, buttons(h)[0].getAttribute("href"), catOf(h).textContent], [1, OTHER_SUB_HREF, "Kettles"]);
    });

    it("a button the page removed is placed again", () => {
      const h = rendered();
      buttons(h)[0].remove();
      h.render();
      assert.equal(buttons(h).length, 1);
    });

    it("the ranking section disappearing removes the button", () => {
      const h = rendered();
      h.document.keyed.set(DETAIL_FIRST, []);
      h.render();
      assert.deepStrictEqual(buttons(h), []);
    });

    it("a page without a ranking section and without a button does nothing", () => {
      const h = rankingEnv();
      h.toggle(true);
      assert.doesNotThrow(() => h.render());
    });
  });

  describe("挿入位置", () => {
    const place = (prepare) => {
      const h = rankingEnv();
      const nodes = prepare(h);
      setContainer(h, DETAIL_FIRST, [rankingAnchor(SUB_HREF, "Headphones")]);
      h.toggle(true);
      return { h, nodes };
    };
    const setKeyed = (h, selector, node) => h.document.keyed.set(selector, [node]);

    it("the button lives in a shared row", () => {
      const { h } = place(() => ({}));
      assert.deepStrictEqual([bars(h).length, buttons(h)[0].parentElement === bars(h)[0]], [1, true]);
    });

    it("goes in a row right after the byline", () => {
      const { h, nodes } = place((env) => {
        const column = attach(env);
        const title = new FakeNode("div");
        const byline = new FakeNode("div");
        const rest = new FakeNode("p");
        column.append(title, byline, rest);
        setKeyed(env, "#bylineInfo_feature_div", byline);
        setKeyed(env, "#title_feature_div", title);
        return { column, title, byline, rest };
      });
      assert.deepStrictEqual(nodes.column.children, [nodes.title, nodes.byline, bars(h)[0], nodes.rest]);
    });

    it("without a byline the row goes right after the product title", () => {
      const { h, nodes } = place((env) => {
        const column = attach(env);
        const title = new FakeNode("div");
        const rest = new FakeNode("p");
        column.append(title, rest);
        setKeyed(env, "#title_feature_div", title);
        return { column, title, rest };
      });
      assert.deepStrictEqual(nodes.column.children, [nodes.title, bars(h)[0], nodes.rest]);
    });

    it("an anchor without a parent falls through to the center column", () => {
      const { h, nodes } = place((env) => {
        const center = attach(env);
        setKeyed(env, "#bylineInfo_feature_div", new FakeNode("div"));
        setKeyed(env, "#title_feature_div", new FakeNode("div"));
        setKeyed(env, "#centerCol", center);
        return { center };
      });
      assert.equal(nodes.center.children[0], bars(h)[0]);
    });

    for (const selector of ["#centerCol", "#dp-container", "#ppd", "#dp"]) {
      it(`without the earlier candidates the row goes first in ${selector}`, () => {
        const { h, nodes } = place((env) => {
          const container = attach(env);
          container.append(new FakeNode("p"));
          setKeyed(env, selector, container);
          return { container };
        });
        assert.equal(nodes.container.children[0], bars(h)[0]);
      });
    }

    it("with no known container the row goes first in the body", () => {
      const { h } = place(() => ({}));
      assert.equal(h.document.body.children[0], bars(h)[0]);
    });
  });

  describe("共有の行", () => {
    const both = () => {
      const document = createFakeDocument();
      const ranking = createEnv("amazon-ranking-jump.js", { document });
      const merchant = createEnv("amazon-merchant-info.js", { document });
      const container = attach({ document });
      container.keyed.set(RANKING.BESTSELLER_LINK_SELECTOR, [rankingAnchor(SUB_HREF, "Headphones")]);
      document.keyed.set(RANKING.DETAIL_CONTAINER_SELECTORS[0], [container]);
      const put = (id, value) => {
        const div = attach({ document }, "div", id);
        const span = new FakeNode("span");
        span.textContent = value;
        div.keyed.set(MERCHANT.VALUE_SELECTOR, [span]);
      };
      put(MERCHANT.MERCHANT_DIV_ID, "Shop A");
      return { document, ranking, merchant };
    };
    const barsIn = (document) => document.documentElement.querySelectorAll(`.${BAR_ROOT}`);

    it("both features share a single row", () => {
      const { document, ranking, merchant } = both();
      ranking.toggle(true);
      merchant.toggle(true);
      const [bar, ...others] = barsIn(document);
      assert.deepStrictEqual([others.length, bar.children.length], [0, 2]);
    });

    it("turning one feature off keeps the row for the other", () => {
      const { document, ranking, merchant } = both();
      ranking.toggle(true);
      merchant.toggle(true);
      ranking.toggle(false);
      const [bar] = barsIn(document);
      assert.deepStrictEqual([barsIn(document).length, bar.children.length, bar.children[0].classList.contains(MERCHANT_ROOT)], [1, 1, true]);
    });

    it("turning both off removes the row", () => {
      const { document, ranking, merchant } = both();
      ranking.toggle(true);
      merchant.toggle(true);
      ranking.toggle(false);
      merchant.toggle(false);
      assert.deepStrictEqual(barsIn(document), []);
    });
  });

  describe("撤去", () => {
    it("the master off removes the button", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(SUB_HREF, "Headphones")]);
      h.toggle(true);
      h.toggle(false);
      assert.deepStrictEqual(buttons(h), []);
    });

    it("the master off also removes a leftover button from an earlier load", () => {
      const h = rankingEnv();
      const stale = attach(h);
      stale.className = RANKING_ROOT;
      h.toggle(false);
      assert.deepStrictEqual(buttons(h), []);
    });

    it("the master off leaves no empty row behind", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(SUB_HREF, "Headphones")]);
      h.toggle(true);
      h.toggle(false);
      assert.deepStrictEqual(bars(h), []);
    });

    it("a button whose first remove throws is still cleared", () => {
      const h = rankingEnv();
      setContainer(h, DETAIL_FIRST, [rankingAnchor(SUB_HREF, "Headphones")]);
      h.toggle(true);
      failOnce(buttons(h)[0]);
      h.toggle(false);
      assert.deepStrictEqual(buttons(h), []);
    });
  });
});

describe("amazon-merchant-info.js", () => {
  const merchantEnv = (options) => createEnv("amazon-merchant-info.js", options);
  const [INTERNAL_OLD, INTERNAL_CART, INTERNAL_DP] = MERCHANT.IS_INTERNAL_CONTAINER_SELECTORS;

  /** 販売元・出荷元の div（値 span 入り）を登録する。値が null なら div だけ置く。 */
  function setSeller(h, { seller, shipper } = {}) {
    const put = (id, value) => {
      const div = attach(h, "div", id);
      if (value !== undefined) {
        const span = new FakeNode("span");
        span.textContent = value;
        div.keyed.set(MERCHANT.VALUE_SELECTOR, [span]);
      }
      return div;
    };
    if (seller !== undefined) put(MERCHANT.MERCHANT_DIV_ID, seller);
    if (shipper !== undefined) put(MERCHANT.FULFILLER_DIV_ID, shipper);
  }

  /** isInternal の JSON script を持つコンテナを登録する。 */
  function setScripts(h, selector, texts) {
    const container = attach(h);
    container.keyed.set("script", texts.map((text) => Object.assign(new FakeNode("script"), { ownText: text })));
    h.document.keyed.set(selector, [container]);
  }

  const panelOf = (h) => panels(h)[0];
  const field = (h, suffix) => panelOf(h).querySelector(`.${MERCHANT_ROOT}__${suffix}`).textContent;
  const verdict = (h) => field(h, "verdict");
  const detail = (h) => field(h, "detail");

  describe("起動と購読", () => {
    it("a top frame subscribes once with the merchant key and action", () => {
      const { subscriptions } = merchantEnv();
      assert.deepStrictEqual(
        subscriptions.map(({ masterKey, applyAction }) => ({ masterKey, applyAction })),
        [{ masterKey: G.StorageKeys.AMAZON_MERCHANT_INFO_ENABLED, applyAction: G.Actions.APPLY_AMAZON_MERCHANT_INFO_CS }]
      );
    });

    it("a second load subscribes nothing", () => {
      assert.deepStrictEqual(merchantEnv({ guard: true }).subscriptions, []);
    });

    it("an iframe subscribes nothing", () => {
      assert.deepStrictEqual(merchantEnv({ topFrame: false }).subscriptions, []);
    });

    it("the master on starts the runner and off stops it", () => {
      const h = merchantEnv();
      h.toggle(true);
      h.toggle(false);
      assert.deepStrictEqual([h.runners[0].started, h.runners[0].stopped], [1, 1]);
    });
  });

  describe("販売元・出荷元の読み取り", () => {
    it("no seller div adds no badge", () => {
      const h = merchantEnv();
      h.toggle(true);
      assert.deepStrictEqual(panels(h), []);
    });

    it("a seller div without a value span adds no badge", () => {
      const h = merchantEnv();
      setSeller(h, { seller: undefined });
      attach(h, "div", MERCHANT.MERCHANT_DIV_ID);
      h.toggle(true);
      assert.deepStrictEqual(panels(h), []);
    });

    it("a blank seller value adds no badge", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "   " });
      h.toggle(true);
      assert.deepStrictEqual(panels(h), []);
    });

    it("shows the trimmed seller and a different shipper", () => {
      const h = merchantEnv();
      setSeller(h, { seller: " Shop A ", shipper: " FBA Hub " });
      h.toggle(true);
      assert.equal(detail(h), "Sold by Shop A / Ships from FBA Hub");
    });

    it("the same seller and shipper collapse into one phrase", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Amazon.co.jp", shipper: "Amazon.co.jp" });
      h.toggle(true);
      assert.equal(detail(h), "Sold and shipped by Amazon.co.jp");
    });

    it("a missing fulfiller div shows the seller only, never a guessed shipper", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Amazon.co.jp" });
      h.toggle(true);
      assert.equal(detail(h), "Sold by Amazon.co.jp");
    });

    it("a blank fulfiller value shows the seller only", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A", shipper: "  " });
      h.toggle(true);
      assert.equal(detail(h), "Sold by Shop A");
    });
  });

  describe("バッジの種類", () => {
    const variantOf = (h) => panelOf(h).getAttribute("data-variant");

    it("isInternal true is the amazon variant", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      setScripts(h, INTERNAL_OLD, ['{"isInternal":true}']);
      h.toggle(true);
      assert.equal(variantOf(h), "amazon");
    });

    it("isInternal false is the marketplace variant even for an Amazon-like name", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Amazon.co.jp" });
      setScripts(h, INTERNAL_OLD, ['{"isInternal":false}']);
      h.toggle(true);
      assert.equal(variantOf(h), "marketplace");
    });

    it("isInternal false shipped by Amazon is the fba variant", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A", shipper: "Amazon.co.jp" });
      setScripts(h, INTERNAL_OLD, ['{"isInternal":false}']);
      h.toggle(true);
      assert.equal(variantOf(h), "fba");
    });

    it("no flag and exactly the Amazon name is trusted as amazon (a book sold by Amazon.co.jp)", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Amazon.co.jp", shipper: "Amazon.co.jp" });
      h.toggle(true);
      assert.equal(variantOf(h), "amazon");
    });

    it("no flag and an Amazon-like name is unknown rather than trusted", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Amazon Renewed Hub" });
      h.toggle(true);
      assert.equal(variantOf(h), "unknown");
    });

    it("no flag and another seller is the marketplace variant", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      h.toggle(true);
      assert.equal(variantOf(h), "marketplace");
    });

    it("a script that is not valid JSON is skipped for the next one", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      setScripts(h, INTERNAL_OLD, ["not json", '{"isInternal":true}']);
      h.toggle(true);
      assert.equal(variantOf(h), "amazon");
    });

    it("a script without a boolean flag falls through to the next container", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      setScripts(h, INTERNAL_OLD, ['{"isInternal":"yes"}']);
      setScripts(h, INTERNAL_CART, ['{"isInternal":true}']);
      h.toggle(true);
      assert.equal(variantOf(h), "amazon");
    });

    it("the first container with a boolean decides", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      setScripts(h, INTERNAL_OLD, ['{"isInternal":false}']);
      setScripts(h, INTERNAL_CART, ['{"isInternal":true}']);
      h.toggle(true);
      assert.equal(variantOf(h), "marketplace");
    });

    it("the last fallback container is used when the earlier ones are absent", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      setScripts(h, INTERNAL_DP, ['{"isInternal":true}']);
      h.toggle(true);
      assert.equal(variantOf(h), "amazon");
    });
  });

  describe("表示の文言", () => {
    const shown = (isInternal, seller, shipper) => {
      const h = merchantEnv();
      setSeller(h, { seller, shipper });
      if (isInternal !== null) setScripts(h, INTERNAL_OLD, [JSON.stringify({ isInternal })]);
      h.toggle(true);
      return h;
    };

    it("amazon states a direct sale in visible text", () => {
      assert.equal(verdict(shown(true, "Amazon.co.jp", "Amazon.co.jp")), "Sold by Amazon");
    });

    it("fba states a marketplace seller shipped by Amazon", () => {
      assert.equal(verdict(shown(false, "Shop A", "Amazon.co.jp")), "Marketplace seller, shipped by Amazon");
    });

    it("marketplace states a marketplace seller", () => {
      assert.equal(verdict(shown(false, "Shop A", "Shop A")), "Marketplace seller");
    });

    it("unknown says that a direct sale cannot be confirmed", () => {
      assert.equal(verdict(shown(null, "Amazon Renewed Hub", "Amazon Renewed Hub")), "Can't confirm Amazon sells this");
    });

    it("the title carries the full verdict and detail for truncated names", () => {
      const h = shown(false, "A Very Long Seller Name", "FBA");
      assert.equal(panelOf(h).getAttribute("title"), "Marketplace seller: Sold by A Very Long Seller Name / Ships from FBA");
    });

    it("the panel is a non-clickable plain span without role or aria-label", () => {
      const h = shown(null, "Shop A");
      assert.deepStrictEqual(
        [panelOf(h).tagName, panelOf(h).getAttribute("role"), panelOf(h).getAttribute("aria-label")],
        ["SPAN", null, null]
      );
    });

    it("the icon is hidden from assistive technology", () => {
      const h = shown(null, "Shop A");
      assert.equal(panelOf(h).querySelector(`.${MERCHANT_ROOT}__icon`).getAttribute("aria-hidden"), "true");
    });
  });

  describe("再描画", () => {
    it("rendering again keeps a single badge", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      h.toggle(true);
      h.render();
      assert.equal(panels(h).length, 1);
    });

    it("a changed isInternal updates the variant in place", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      setScripts(h, INTERNAL_OLD, ['{"isInternal":true}']);
      h.toggle(true);
      setScripts(h, INTERNAL_OLD, ['{"isInternal":false}']);
      h.render();
      assert.deepStrictEqual([panels(h).length, panelOf(h).getAttribute("data-variant")], [1, "marketplace"]);
    });

    it("a badge the page removed is placed again", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      h.toggle(true);
      panelOf(h).remove();
      h.render();
      assert.equal(panels(h).length, 1);
    });

    it("the seller disappearing removes the badge", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      h.toggle(true);
      h.document.getElementById(MERCHANT.MERCHANT_DIV_ID).remove();
      h.render();
      assert.deepStrictEqual(panels(h), []);
    });
  });

  describe("挿入位置", () => {
    const place = (prepare) => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      const nodes = prepare(h);
      h.toggle(true);
      return { h, nodes };
    };
    const setKeyed = (h, selector, node) => h.document.keyed.set(selector, [node]);

    it("the badge lives in a shared row", () => {
      const { h } = place(() => ({}));
      assert.deepStrictEqual([bars(h).length, panelOf(h).parentElement === bars(h)[0]], [1, true]);
    });

    it("goes in a row right after the byline", () => {
      const { h, nodes } = place((env) => {
        const column = attach(env);
        const title = new FakeNode("div");
        const byline = new FakeNode("div");
        const rest = new FakeNode("p");
        column.append(title, byline, rest);
        setKeyed(env, "#bylineInfo_feature_div", byline);
        setKeyed(env, "#title_feature_div", title);
        return { column, title, byline, rest };
      });
      assert.deepStrictEqual(nodes.column.children, [nodes.title, nodes.byline, bars(h)[0], nodes.rest]);
    });

    it("without a byline the row goes right after the product title", () => {
      const { h, nodes } = place((env) => {
        const column = attach(env);
        const title = new FakeNode("div");
        column.append(title);
        setKeyed(env, "#title_feature_div", title);
        return { column, title };
      });
      assert.deepStrictEqual(nodes.column.children, [nodes.title, bars(h)[0]]);
    });

    for (const selector of ["#centerCol", "#dp-container", "#ppd", "#dp"]) {
      it(`without the earlier candidates the row goes first in ${selector}`, () => {
        const { h, nodes } = place((env) => {
          const container = attach(env);
          setKeyed(env, selector, container);
          return { container };
        });
        assert.equal(nodes.container.children[0], bars(h)[0]);
      });
    }

    it("with no known container the row goes first in the body", () => {
      const { h } = place(() => ({}));
      assert.equal(h.document.body.children[0], bars(h)[0]);
    });
  });

  describe("撤去", () => {
    it("the master off removes the badge", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      h.toggle(true);
      h.toggle(false);
      assert.deepStrictEqual(panels(h), []);
    });

    it("the master off also removes a leftover badge from an earlier load", () => {
      const h = merchantEnv();
      attach(h).className = MERCHANT_ROOT;
      h.toggle(false);
      assert.deepStrictEqual(panels(h), []);
    });

    it("the master off leaves no empty row behind", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      h.toggle(true);
      h.toggle(false);
      assert.deepStrictEqual(bars(h), []);
    });

    it("a badge whose first remove throws is still cleared", () => {
      const h = merchantEnv();
      setSeller(h, { seller: "Shop A" });
      h.toggle(true);
      failOnce(panelOf(h));
      h.toggle(false);
      assert.deepStrictEqual(panels(h), []);
    });
  });
});

describe("Amazon 商品ページの純粋関数", () => {
  describe("AmazonRankingJump.parseRank", () => {
    const cases = [
      ["Japanese: name then dash and rank", "人工知能 - 2,518位", "人工知能", "2,518"],
      ["Japanese: no thousands separator", "電気・通信 (本) - 99位", "電気・通信 (本)", "99"],
      ["Japanese: full-width digits and dash are normalized", "人工知能 － ２，５１８位", "人工知能", "2,518"],
      ["English: rank before the name", "#2,518 in Artificial Intelligence", "Artificial Intelligence", "2,518"],
      ["the line holds two categories: only the named one", "本 - 4,246位 人工知能 - 2,518位", "人工知能", "2,518"],
    ];
    for (const [name, line, label, expected] of cases) {
      it(name, () => assert.equal(RANKING.parseRank(line, label), expected));
    }
    for (const [name, line, label] of [
      ["a name that is not on the line", "人工知能 - 2,518位", "料理"],
      ["no rank after the name", "人工知能", "人工知能"],
      ["an empty name", "人工知能 - 2,518位", ""],
      ["a non-string line", null, "人工知能"],
      ["a non-string name", "人工知能 - 2,518位", undefined],
    ]) {
      it(`${name} is null`, () => assert.equal(RANKING.parseRank(line, label), null));
    }
  });

  describe("AmazonRankingJump.categoryLabel", () => {
    for (const [name, input, expected] of [
      ["trims and collapses whitespace", "  人工知能 \n 入門 ", "人工知能 入門"],
      ["drops the Japanese see-ranking suffix", "本の売れ筋ランキングを見る", "本"],
      ["drops the English prefix", "See Top 100 in Books", "Books"],
      ["leaves a plain name alone", "Headphones", "Headphones"],
      ["a non-string is empty", undefined, ""],
    ]) {
      it(name, () => assert.equal(RANKING.categoryLabel(input), expected));
    }
  });

  describe("AmazonMerchantInfo.isAmazonDirectName", () => {
    for (const [name, input, expected] of [
      ["the exact Amazon.co.jp", "Amazon.co.jp", true],
      ["case and surrounding spaces are ignored", "  amazon.CO.JP ", true],
      ["full-width letters are normalized", "Ａｍａｚｏｎ.co.jp", true],
      ["an Amazon-like seller is not direct", "Amazon Renewed Hub", false],
      ["another seller is not direct", "Shop A", false],
      ["a non-string is not direct", null, false],
    ]) {
      it(name, () => assert.equal(MERCHANT.isAmazonDirectName(input), expected));
    }
  });

  describe("AmazonMerchantInfo.classify", () => {
    const table = [
      ["internal true wins over any name", { internal: true, seller: "Shop A", shipper: null }, "amazon"],
      ["internal false and Amazon shipping is fba", { internal: false, seller: "Shop A", shipper: "Amazon.co.jp" }, "fba"],
      ["internal false and seller shipping is marketplace", { internal: false, seller: "Shop A", shipper: "Shop A" }, "marketplace"],
      ["internal false without a shipper is marketplace", { internal: false, seller: "Amazon.co.jp", shipper: null }, "marketplace"],
      ["no flag and the exact name is amazon", { internal: null, seller: "Amazon.co.jp", shipper: null }, "amazon"],
      ["no flag and an Amazon-like name is unknown", { internal: null, seller: "Amazon Renewed Hub", shipper: null }, "unknown"],
      ["no flag and another seller shipped by Amazon is fba", { internal: null, seller: "Shop A", shipper: "Amazon.co.jp" }, "fba"],
      ["no flag and another seller is marketplace", { internal: null, seller: "Shop A", shipper: null }, "marketplace"],
    ];
    for (const [name, input, expected] of table) {
      it(name, () => assert.equal(MERCHANT.classify(input), expected));
    }
  });

  describe("AmazonProductBar", () => {
    const docWith = (selectors = {}) => {
      const document = createFakeDocument();
      for (const [selector, node] of Object.entries(selectors)) document.keyed.set(selector, [node]);
      return document;
    };

    it("ensure reuses an existing row", () => {
      const document = createFakeDocument();
      const first = BAR.ensure(document);
      assert.equal(BAR.ensure(document), first);
    });

    it("ensure inserts right after the first anchor that has a parent", () => {
      const column = new FakeNode("div");
      const byline = new FakeNode("div");
      const rest = new FakeNode("p");
      column.append(byline, rest);
      const document = docWith({ "#bylineInfo_feature_div": byline });
      document.body.append(column);
      const bar = BAR.ensure(document);
      assert.deepStrictEqual(column.children, [byline, bar, rest]);
    });

    it("ensure skips an anchor without a parent", () => {
      const document = docWith({ "#bylineInfo_feature_div": new FakeNode("div") });
      const bar = BAR.ensure(document);
      assert.equal(document.body.children[0], bar);
    });

    it("prune removes only empty rows", () => {
      const document = createFakeDocument();
      const bar = BAR.ensure(document);
      bar.append(new FakeNode("span"));
      BAR.prune(document);
      assert.equal(document.body.children.length, 1);
      bar.children[0].remove();
      BAR.prune(document);
      assert.equal(document.body.children.length, 0);
    });
  });
});
