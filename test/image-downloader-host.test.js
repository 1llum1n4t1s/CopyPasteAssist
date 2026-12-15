"use strict";

// image-downloader.js の「どの画像か」「どの要素にボタンを挿すか」の判定
// （findXPhotoHost / findHostEl / hasOverlayingSibling / adapter.isContentImage）。
// セレクタは偽 DOM が本番の記法（`*=`・`i`・`:scope >`）で解釈する。実サイトの DOM 構造そのものは未検証。

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createEnv } = require("./_image-downloader-env.js");

const X_SRC = "https://pbs.twimg.com/media/ABC?format=jpg&name=small";
const PHOTO_LINK = { href: "/user/status/1/photo/1" };

/** 親から子へ順に入れ子にし、最後に画像を置く。`specs` は { tag, attrs, classes } か tag 文字列。 */
const nest = (env, specs, imgOptions = {}) => {
  let parent = env.body;
  const nodes = specs.map((spec) => {
    const { tag, attrs, classes } = typeof spec === "string" ? { tag: spec } : spec;
    parent = env.element(tag, { attrs, classes, parent });
    return parent;
  });
  const img = env.image({ src: X_SRC, parent, ...imgOptions });
  return { nodes, img };
};
const tweetPhoto = { tag: "div", attrs: { "data-testid": "tweetPhoto" } };

describe("image-downloader.js hosts", () => {
  describe("findXPhotoHost", () => {
    it("an ancestor marked as a tweet photo is the host", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, [tweetPhoto]);
      assert.equal(env.api.findXPhotoHost(img), nodes[0]);
    });

    it("an ancestor that is a photo link makes the link's parent the host", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, ["div", { tag: "a", attrs: PHOTO_LINK }]);
      assert.equal(env.api.findXPhotoHost(img), nodes[0]);
    });

    it("an ancestor holding a photo link as a direct child is the host", () => {
      const env = createEnv({ site: "x" });
      const wrapper = env.element("div");
      env.element("a", { attrs: PHOTO_LINK, parent: wrapper });
      const inner = env.element("div", { parent: wrapper });
      const img = env.image({ src: X_SRC, parent: inner });
      assert.equal(env.api.findXPhotoHost(img), wrapper);
    });

    it("an inert tweet photo is skipped in favor of an outer tweet photo", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, [tweetPhoto, { ...tweetPhoto, attrs: { ...tweetPhoto.attrs, inert: "" } }]);
      assert.equal(env.api.findXPhotoHost(img), nodes[0]);
    });

    it("the fifth ancestor is still searched", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, [tweetPhoto, "div", "div", "div", "div"]);
      assert.equal(env.api.findXPhotoHost(img), nodes[0]);
    });

    it("the sixth ancestor is out of reach", () => {
      const env = createEnv({ site: "x" });
      const { img } = nest(env, [tweetPhoto, "div", "div", "div", "div", "div"]);
      assert.equal(env.api.findXPhotoHost(img), null);
    });

    it("the search stops at an article before reaching an outer tweet photo", () => {
      const env = createEnv({ site: "x" });
      const { img } = nest(env, [tweetPhoto, "article", "div"]);
      assert.equal(env.api.findXPhotoHost(img), null);
    });

    it("a photo link directly under an article has no host", () => {
      const env = createEnv({ site: "x" });
      const { img } = nest(env, ["article", { tag: "a", attrs: PHOTO_LINK }]);
      assert.equal(env.api.findXPhotoHost(img), null);
    });

    it("a tweet photo inside a button is hosted by the button's parent", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, ["div", "button", tweetPhoto]);
      assert.equal(env.api.findXPhotoHost(img), nodes[0]);
    });

    it("a host that would sit inside another link is rejected", () => {
      const env = createEnv({ site: "x" });
      const { img } = nest(env, [{ tag: "a", attrs: { href: "/other" } }, "div", "button", tweetPhoto]);
      assert.equal(env.api.findXPhotoHost(img), null);
    });

    it("an image in a dialog is hosted by the first ancestor that is not a link, span or picture", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, [{ tag: "div", attrs: { role: "dialog" } }, "div", "a", "picture", "span"]);
      assert.equal(env.api.findXPhotoHost(img), nodes[1]);
    });

    it("a span wrapper in a dialog is skipped", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, [{ tag: "div", attrs: { role: "dialog" } }, "div", "span"]);
      assert.equal(env.api.findXPhotoHost(img), nodes[1]);
    });

    it("a picture wrapper in a dialog is skipped", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, [{ tag: "div", attrs: { role: "dialog" } }, "div", "picture"]);
      assert.equal(env.api.findXPhotoHost(img), nodes[1]);
    });

    it("an inert image in a dialog has no host", () => {
      const env = createEnv({ site: "x" });
      const { img } = nest(env, [{ tag: "div", attrs: { role: "dialog" } }, "div"]);
      img.setAttribute("inert", "");
      assert.equal(env.api.findXPhotoHost(img), null);
    });

    it("wrappers directly under the dialog make the dialog the host", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, [{ tag: "div", attrs: { role: "dialog" } }, "span"]);
      assert.equal(env.api.findXPhotoHost(img), nodes[0]);
    });

    it("an image in a swipe-to-dismiss container is treated like one in a dialog", () => {
      const env = createEnv({ site: "x" });
      const { nodes, img } = nest(env, [{ tag: "div", attrs: { "data-testid": "swipe-to-dismiss" } }, "div"]);
      assert.equal(env.api.findXPhotoHost(img), nodes[1]);
    });

    it("an image in an inert dialog has no host", () => {
      const env = createEnv({ site: "x" });
      const { img } = nest(env, [{ tag: "div", attrs: { role: "dialog", inert: "" } }, "div"]);
      assert.equal(env.api.findXPhotoHost(img), null);
    });

    it("a dialog host inside a link is rejected", () => {
      const env = createEnv({ site: "x" });
      const { img } = nest(env, [{ tag: "a", attrs: { href: "/other" } }, { tag: "div", attrs: { role: "dialog" } }]);
      assert.equal(env.api.findXPhotoHost(img), null);
    });

    it("an image outside any photo or dialog has no host", () => {
      const env = createEnv({ site: "x" });
      const { img } = nest(env, ["div", "div"]);
      assert.equal(env.api.findXPhotoHost(img), null);
    });
  });

  describe("findHostEl", () => {
    describe("on X", () => {
      it("delegates to the X photo host", () => {
        const env = createEnv({ site: "x" });
        const { nodes, img } = nest(env, [tweetPhoto]);
        assert.equal(env.api.findHostEl(img), nodes[0]);
      });
    });

    describe("on TikTok", () => {
      it("a > picture > img skips the link and picture for the outer container", () => {
        const env = createEnv();
        const { nodes, img } = nest(env, ["div", "a", "picture"]);
        assert.equal(env.api.findHostEl(img), nodes[0]);
      });

      it("a > span > picture > img skips the wrappers in a row", () => {
        const env = createEnv();
        const { nodes, img } = nest(env, ["section", "a", "span", "picture"]);
        assert.equal(env.api.findHostEl(img), nodes[0]);
      });

      it("a direct safe container is kept", () => {
        const env = createEnv();
        const { nodes, img } = nest(env, ["div"]);
        assert.equal(env.api.findHostEl(img), nodes[0]);
      });

      it("wrappers whose outer element is body yield no host", () => {
        const env = createEnv();
        const { img } = nest(env, ["a", "picture"]);
        assert.equal(env.api.findHostEl(img), null);
      });

      it("an image directly under body yields no host", () => {
        const env = createEnv();
        const img = env.image({ src: X_SRC });
        assert.equal(env.api.findHostEl(img), null);
      });

      it("an image without a parent yields no host", () => {
        const env = createEnv();
        const img = env.image({ src: X_SRC });
        img.remove();
        assert.equal(env.api.findHostEl(img), null);
      });
    });

    describe("on Instagram", () => {
      it("a link ancestor is lifted out: the link's parent is the host, not the link", () => {
        const env = createEnv({ site: "instagram" });
        const { nodes, img } = nest(env, ["div", "a", "div"]);
        assert.equal(env.api.findHostEl(img), nodes[0]);
      });

      it("a link directly under body yields no host", () => {
        const env = createEnv({ site: "instagram" });
        const { img } = nest(env, ["a", "div"]);
        assert.equal(env.api.findHostEl(img), null);
      });

      it("a figure inside a link is lifted out of the link as well", () => {
        const env = createEnv({ site: "instagram" });
        const { nodes, img } = nest(env, ["section", "a", "figure"]);
        assert.equal(env.api.findHostEl(img), nodes[0]);
      });

      it("a figure ancestor is the host", () => {
        const env = createEnv({ site: "instagram" });
        const { nodes, img } = nest(env, ["div", "figure"]);
        assert.equal(env.api.findHostEl(img), nodes[1]);
      });

      it("a link as the fourth ancestor is still found", () => {
        const env = createEnv({ site: "instagram" });
        const { nodes, img } = nest(env, ["section", "a", "div", "div", "div"]);
        assert.equal(env.api.findHostEl(img), nodes[0]);
      });

      it("a link as the fifth ancestor is out of reach, but the direct parent is still lifted out of the link", () => {
        const env = createEnv({ site: "instagram" });
        const { nodes, img } = nest(env, ["section", "a", "div", "div", "div", "div"]);
        assert.equal(env.api.findHostEl(img), nodes[0]);
      });

      it("without a link or figure the direct parent is the host", () => {
        const env = createEnv({ site: "instagram" });
        const { nodes, img } = nest(env, ["div", "div"]);
        assert.equal(env.api.findHostEl(img), nodes[1]);
      });

      it("a covering overlay sibling raises the host one level", () => {
        const env = createEnv({ site: "instagram" });
        const grand = env.element("div");
        const direct = env.element("div", { parent: grand });
        direct.rect = { left: 0, top: 0, width: 100, height: 100 };
        const overlay = env.element("div", { parent: grand });
        overlay.rect = { left: 0, top: 0, width: 100, height: 100 };
        overlay.computed.position = "absolute";
        const img = env.image({ src: X_SRC, parent: direct });
        assert.equal(env.api.findHostEl(img), grand);
      });

      it("a link ancestor wins over the overlay check (host is the link's parent)", () => {
        const env = createEnv({ site: "instagram" });
        const grand = env.element("div");
        const link = env.element("a", { parent: grand });
        link.rect = { left: 0, top: 0, width: 100, height: 100 };
        const overlay = env.element("div", { parent: grand });
        overlay.rect = { left: 0, top: 0, width: 100, height: 100 };
        overlay.computed.position = "absolute";
        const img = env.image({ src: X_SRC, parent: link });
        assert.equal(env.api.findHostEl(img), grand);
      });

      it("an image without a parent yields no host", () => {
        const env = createEnv({ site: "instagram" });
        const img = env.image({ src: X_SRC });
        img.remove();
        assert.equal(env.api.findHostEl(img), null);
      });
    });
  });

  describe("hasOverlayingSibling", () => {
    const withSibling = (elRect, siblingRect, position = "absolute") => {
      const env = createEnv({ site: "instagram" });
      const parent = env.element("div");
      const el = env.element("div", { parent });
      el.rect = elRect;
      const sibling = env.element("div", { parent });
      sibling.rect = siblingRect;
      sibling.computed.position = position;
      return { env, el };
    };
    const BOX = { left: 0, top: 0, width: 100, height: 100 };

    it("an element without a parent has none", () => {
      const env = createEnv({ site: "instagram" });
      const el = env.element("div");
      el.remove();
      assert.equal(env.api.hasOverlayingSibling(el), false);
    });

    it("an element with zero width has none", () => {
      const { env, el } = withSibling({ left: 0, top: 0, width: 0, height: 100 }, BOX);
      assert.equal(env.api.hasOverlayingSibling(el), false);
    });

    it("an element with zero height has none", () => {
      const { env, el } = withSibling({ left: 0, top: 0, width: 100, height: 0 }, BOX);
      assert.equal(env.api.hasOverlayingSibling(el), false);
    });

    it("an element with no other child has none", () => {
      const env = createEnv({ site: "instagram" });
      const el = env.element("div", { parent: env.element("div") });
      el.rect = BOX;
      assert.equal(env.api.hasOverlayingSibling(el), false);
    });

    it("an absolutely positioned sibling covering the element counts", () => {
      const { env, el } = withSibling(BOX, BOX);
      assert.equal(env.api.hasOverlayingSibling(el), true);
    });

    it("a fixed sibling covering the element counts", () => {
      const { env, el } = withSibling(BOX, BOX, "fixed");
      assert.equal(env.api.hasOverlayingSibling(el), true);
    });

    it("a static sibling covering the element does not count", () => {
      const { env, el } = withSibling(BOX, BOX, "static");
      assert.equal(env.api.hasOverlayingSibling(el), false);
    });

    it("a relative sibling covering the element does not count", () => {
      const { env, el } = withSibling(BOX, BOX, "relative");
      assert.equal(env.api.hasOverlayingSibling(el), false);
    });

    it("an overlap of exactly 80 percent counts", () => {
      const { env, el } = withSibling(BOX, { left: 0, top: 0, width: 100, height: 80 });
      assert.equal(env.api.hasOverlayingSibling(el), true);
    });

    it("an overlap just under 80 percent does not count", () => {
      const { env, el } = withSibling(BOX, { left: 0, top: 0, width: 100, height: 79 });
      assert.equal(env.api.hasOverlayingSibling(el), false);
    });

    it("a sibling that only touches the edge does not count", () => {
      const { env, el } = withSibling(BOX, { left: 100, top: 0, width: 100, height: 100 });
      assert.equal(env.api.hasOverlayingSibling(el), false);
    });

    it("a sibling that overlaps horizontally but not vertically does not count", () => {
      const { env, el } = withSibling(BOX, { left: 0, top: 100, width: 100, height: 100 });
      assert.equal(env.api.hasOverlayingSibling(el), false);
    });

    it("a covering sibling after a non-overlapping one is still found", () => {
      const env = createEnv({ site: "instagram" });
      const parent = env.element("div");
      const el = env.element("div", { parent });
      el.rect = BOX;
      const far = env.element("div", { parent });
      far.rect = { left: 500, top: 500, width: 100, height: 100 };
      far.computed.position = "absolute";
      const cover = env.element("div", { parent });
      cover.rect = BOX;
      cover.computed.position = "absolute";
      assert.equal(env.api.hasOverlayingSibling(el), true);
    });
  });

  describe("Instagram isContentImage", () => {
    const check = (specs, imgOptions) => {
      const env = createEnv({ site: "instagram" });
      const { img } = nest(env, specs, imgOptions);
      return env.api.adapter.isContentImage(img);
    };
    const inArticle = ["article", "div"];

    it("an image in an article is content", () => {
      assert.equal(check(inArticle), true);
    });

    it("an image in a /p/ link is content", () => {
      assert.equal(check([{ tag: "a", attrs: { href: "/p/abc/" } }]), true);
    });

    it("an image in a /reel/ link is content", () => {
      assert.equal(check([{ tag: "a", attrs: { href: "/reel/abc/" } }]), true);
    });

    it("an image in a dialog is content", () => {
      assert.equal(check([{ tag: "div", attrs: { role: "dialog" } }]), true);
    });

    it("an image outside posts is not content", () => {
      assert.equal(check(["div"]), false);
    });

    it("an image in a link to something else is not content", () => {
      assert.equal(check([{ tag: "a", attrs: { href: "/explore/" } }]), false);
    });

    it("an image in a header is not content", () => {
      assert.equal(check(["header"]), false);
    });

    it("an image in a banner role is not content", () => {
      assert.equal(check([{ tag: "div", attrs: { role: "banner" } }]), false);
    });

    it("a header inside an article still excludes the image", () => {
      assert.equal(check(["article", "header"]), false);
    });

    it("an image right after a canvas ring is a story avatar", () => {
      const env = createEnv({ site: "instagram" });
      const article = env.element("article");
      env.element("canvas", { parent: article });
      const img = env.image({ src: X_SRC, parent: article });
      assert.equal(env.api.adapter.isContentImage(img), false);
    });

    it("a story button with a story label is excluded regardless of case", () => {
      assert.equal(check(["article", { tag: "div", attrs: { role: "button", "aria-label": "View STORY of someone" } }]), false);
    });

    it("a button role without a story label is not excluded", () => {
      assert.equal(check(["article", { tag: "div", attrs: { role: "button", "aria-label": "Like" } }]), true);
    });

    it("a story test id is excluded", () => {
      assert.equal(check(["article", { tag: "div", attrs: { "data-testid": "Story-Ring" } }]), false);
    });

    it("an image in a nav is not content", () => {
      assert.equal(check(["article", "nav"]), false);
    });

    it("an image in a button is not content", () => {
      assert.equal(check(["article", "button"]), false);
    });
  });

  describe("TikTok isContentImage", () => {
    const check = (specs) => {
      const env = createEnv();
      const { img } = nest(env, specs);
      return env.api.adapter.isContentImage(img);
    };
    const modal = { tag: "div", classes: "css-DivPhotoVideoContainer-x" };

    it("an image in the photo modal is content", () => {
      assert.equal(check([modal]), true);
    });

    it("an avatar inside the photo modal is not content", () => {
      assert.equal(check([modal, { tag: "div", classes: "css-DivAvatar-x" }]), false);
    });

    it("a button inside the photo modal is not content", () => {
      assert.equal(check([modal, "button"]), false);
    });

    const contentCases = [
      ["a video container", [{ tag: "div", classes: "css-DivVideoContainer-x" }]],
      ["a browser mode container", [{ tag: "div", classes: "css-DivBrowserModeContainer-x" }]],
      ["a feed item", [{ tag: "div", attrs: { "data-e2e": "recommend-feed-item" } }]],
      ["a user post item", [{ tag: "div", attrs: { "data-e2e": "user-post-item" } }]],
      ["a photo link", [{ tag: "a", attrs: { href: "/@u/photo/1" } }]],
      ["a video link", [{ tag: "a", attrs: { href: "/@u/video/1" } }]],
      ["the feed video section", [{ tag: "section", attrs: { "data-e2e": "feed-video" } }]],
    ];
    for (const [name, specs] of contentCases) {
      it(`an image in ${name} is content`, () => {
        assert.equal(check(specs), true);
      });
    }

    const excludedCases = [
      ["an avatar test id", [modal, { tag: "div", attrs: { "data-e2e": "browse-user-avatar" } }]],
      ["an Avatar class", [modal, { tag: "div", classes: "css-Avatar-x" }]],
      ["an icon wrapper", [modal, { tag: "div", classes: "css-IconWrapper-x" }]],
    ];
    for (const [name, specs] of excludedCases) {
      it(`an image in ${name} is not content`, () => {
        assert.equal(check(specs), false);
      });
    }

    it("an image outside any post is not content", () => {
      assert.equal(check(["div"]), false);
    });
  });

  describe("X isContentImage", () => {
    const check = (specs, imgOptions) => {
      const env = createEnv({ site: "x" });
      const { img } = nest(env, specs, imgOptions);
      return env.api.adapter.isContentImage(img);
    };

    it("an X image inside a tweet photo is content", () => {
      assert.equal(check([tweetPhoto]), true);
    });

    it("an image that is not from X's image CDN is not content", () => {
      assert.equal(check([tweetPhoto], { src: "https://example.com/a.jpg" }), false);
    });

    it("an X image outside any tweet photo is not content", () => {
      assert.equal(check(["div"]), false);
    });
  });
});
