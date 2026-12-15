"use strict";

// image-downloader.js の装飾・走査・状態管理（decorateImage / scanAllImages / applyState /
// checkContextInvalidated / storage 同期 / 起動）。DOM は偽物で、セレクタ解釈・矩形・computed style は
// テストが指定する。実ブラウザでの見た目（ボタンの重なり・hover）は未検証。
// hostの選定・画像判定は image-downloader-host.test.js、取得とダウンロードは image-downloader-download.test.js。

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { createEnv, ID } = require("./_image-downloader-env.js");

const KEY = ID.SCANNED_SRC_DATASET_KEY;
const FIRST = "https://p16-sign.tiktokcdn.com/first.jpg";
const SECOND = "https://p16-sign.tiktokcdn.com/second.jpg";
const buttonsIn = (host) => host.children.filter((el) => el.classList.contains(ID.BUTTON_CLASS));

/** TikTok の投稿カード（コンテンツ画像として通り、host になる）。 */
const postCard = (env, rect = { left: 0, top: 0, width: 500, height: 300 }) => {
  const card = env.element("div", { attrs: { "data-e2e": "feed-item" } });
  card.rect = rect;
  return card;
};
const photoIn = (env, card, src = FIRST, rect = { left: 10, top: 20, width: 200, height: 240 }) =>
  env.image({ src, parent: card, width: rect.width, height: rect.height, rect });

describe("image-downloader.js", () => {
  describe("decorateImage", () => {
    it("a content image gets one button in its host and a scanned mark", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      assert.deepStrictEqual(
        { buttons: buttonsIn(card).length, hostClass: card.className, mark: img.dataset[KEY] },
        { buttons: 1, hostClass: ID.HOST_CLASS, mark: FIRST }
      );
    });

    it("a host that is already positioned gets the positioned class instead", () => {
      const env = createEnv();
      const card = postCard(env);
      card.computed.position = "absolute";
      env.api.decorateImage(photoIn(env, card));
      assert.equal(card.className.includes(ID.HOST_POSITIONED_CLASS) && !card.classList.contains(ID.HOST_CLASS), true);
    });

    it("the button is offset from the host corner by the image position plus 24px on TikTok", () => {
      const env = createEnv();
      const card = postCard(env);
      env.api.decorateImage(photoIn(env, card));
      assert.deepStrictEqual(
        { top: buttonsIn(card)[0].style.top, left: buttonsIn(card)[0].style.left, right: buttonsIn(card)[0].style.right },
        { top: "44px", left: "34px", right: "auto" }
      );
    });

    it("two images on one host get separate buttons at their own offsets", () => {
      const env = createEnv();
      const card = postCard(env);
      env.api.decorateImage(photoIn(env, card, FIRST, { left: 10, top: 20, width: 200, height: 240 }));
      env.api.decorateImage(photoIn(env, card, SECOND, { left: 260, top: 20, width: 200, height: 240 }));
      assert.deepStrictEqual(buttonsIn(card).map((b) => b.style.left), ["34px", "284px"]);
    });

    describe("an Instagram image inside a link", () => {
      const IG = "https://scontent.cdninstagram.com/v/a.jpg";
      const setup = () => {
        const env = createEnv({ site: "instagram" });
        const article = env.element("article");
        const column = env.element("div", { parent: article });
        column.rect = { left: 0, top: 0, width: 400, height: 400 };
        const link = env.element("a", { attrs: { href: "/p/abc/" }, parent: column });
        const img = env.image({ src: IG, parent: link, rect: { left: 0, top: 0, width: 300, height: 300 } });
        return { env, column, link, img };
      };

      it("places the button right after the link as its sibling, never inside the link", () => {
        const { env, column, link, img } = setup();
        env.api.decorateImage(img);
        const button = buttonsIn(column)[0];
        assert.deepStrictEqual(
          {
            insideLink: buttonsIn(link).length,
            siblings: column.children.map((el) => el.tagName),
            hostClass: column.className,
            sibling: button.classList.contains("__cpa-img-dl-button-sibling"),
          },
          { insideLink: 0, siblings: ["A", "BUTTON"], hostClass: ID.HOST_CLASS, sibling: true }
        );
      });

      it("keeps a single sibling button on re-decoration and removes it with the host class on detach", () => {
        const { env, column, img } = setup();
        env.api.decorateImage(img);
        env.api.decorateImage(img);
        const once = buttonsIn(column).length;
        env.api.detachOverlayForImage(img);
        assert.deepStrictEqual({ once, after: buttonsIn(column).length, hostClass: column.className }, { once: 1, after: 0, hostClass: "" });
      });

      it("clicking the sibling button does not click the link", () => {
        const { env, link, column, img } = setup();
        env.api.decorateImage(img);
        const events = [];
        buttonsIn(column)[0].emit("click", { preventDefault: () => events.push("prevent"), stopPropagation: () => events.push("stop") });
        assert.deepStrictEqual({ events, linkClicks: link.clicks }, { events: ["prevent", "stop"], linkClicks: 0 });
      });
    });

    describe("the accessible name", () => {
      const named = (alt) => {
        const env = createEnv();
        env.chrome.i18n.getMessage = (key, subs) => (key === "imageDownloadButtonNamed" ? `NAMED:${subs[0]}` : key === "imageDownloadButtonLabel" ? "LABEL" : "");
        const card = postCard(env);
        const img = photoIn(env, card);
        if (alt !== undefined) img.setAttribute("alt", alt);
        env.api.decorateImage(img);
        const button = buttonsIn(card)[0];
        return { label: button.getAttribute("aria-label"), title: button.title };
      };

      it("uses the image alt when present, keeping the title as the plain label", () => {
        assert.deepStrictEqual(named("A red bicycle"), { label: "NAMED:A red bicycle", title: "LABEL" });
      });

      it("falls back to the plain label without an alt or with a blank one", () => {
        assert.deepStrictEqual([named(undefined).label, named("   ").label], ["LABEL", "LABEL"]);
      });

      it("truncates a long alt to 60 characters", () => {
        const label = named("x".repeat(200)).label;
        assert.equal(label, `NAMED:${"x".repeat(60)}…`);
      });

      it("falls back to English text when the messages are missing", () => {
        const env = createEnv();
        const card = postCard(env);
        const img = photoIn(env, card);
        img.setAttribute("alt", "Cat");
        env.api.decorateImage(img);
        assert.equal(buttonsIn(card)[0].getAttribute("aria-label"), "Download image: Cat");
      });
    });

    it("decorating the same image again keeps a single button", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      env.api.decorateImage(img);
      assert.equal(buttonsIn(card).length, 1);
    });

    it("decorating again follows an image that moved", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      img.rect = { left: 60, top: 20, width: 200, height: 240 };
      env.api.decorateImage(img);
      assert.equal(buttonsIn(card)[0].style.left, "84px");
    });

    it("a button removed by the site is rebuilt", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      const removed = buttonsIn(card)[0];
      removed.remove();
      env.api.decorateImage(img);
      assert.deepStrictEqual(
        { count: buttonsIn(card).length, sameButton: buttonsIn(card)[0] === removed },
        { count: 1, sameButton: false }
      );
    });

    it("an image moved to another host takes its button and class along", () => {
      const env = createEnv();
      const oldCard = postCard(env);
      const newCard = postCard(env);
      const img = photoIn(env, oldCard);
      env.api.decorateImage(img);
      newCard.appendChild(img);
      env.api.decorateImage(img);
      assert.deepStrictEqual(
        { oldButtons: buttonsIn(oldCard).length, oldClass: oldCard.className, newButtons: buttonsIn(newCard).length },
        { oldButtons: 0, oldClass: "", newButtons: 1 }
      );
    });

    it("a changed src replaces the button and updates the mark", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      const before = buttonsIn(card)[0];
      img.currentSrc = SECOND;
      env.api.decorateImage(img);
      assert.deepStrictEqual(
        { count: buttonsIn(card).length, replaced: buttonsIn(card)[0] !== before, mark: img.dataset[KEY] },
        { count: 1, replaced: true, mark: SECOND }
      );
    });

    it("a mark wiped by the site keeps the same button instead of adding another", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      const before = buttonsIn(card)[0];
      delete img.dataset[KEY];
      env.api.decorateImage(img);
      assert.deepStrictEqual({ count: buttonsIn(card).length, same: buttonsIn(card)[0] === before }, { count: 1, same: true });
    });

    it("a leftover mark without an owned button is cleared and the button is built", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      img.dataset[KEY] = FIRST;
      env.api.decorateImage(img);
      assert.deepStrictEqual({ count: buttonsIn(card).length, mark: img.dataset[KEY] }, { count: 1, mark: FIRST });
    });

    it("an image that shrinks below the threshold loses its button and mark", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      Object.assign(img, { naturalWidth: 100, naturalHeight: 100, width: 100, height: 100, clientWidth: 100, clientHeight: 100 });
      env.api.decorateImage(img);
      assert.deepStrictEqual({ count: buttonsIn(card).length, mark: img.dataset[KEY], hostClass: card.className }, { count: 0, mark: undefined, hostClass: "" });
    });

    it("a hidden slide loses only its own button", () => {
      const env = createEnv();
      const card = postCard(env);
      const first = photoIn(env, card, FIRST, { left: 10, top: 20, width: 200, height: 240 });
      const second = photoIn(env, card, SECOND, { left: 260, top: 20, width: 200, height: 240 });
      env.api.decorateImage(first);
      env.api.decorateImage(second);
      second.computed.display = "none";
      env.api.decorateImage(second);
      assert.deepStrictEqual({ left: buttonsIn(card).map((b) => b.style.left), hostClass: card.className }, { left: ["34px"], hostClass: ID.HOST_CLASS });
    });

    it("a slide shown again gets its button back", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      img.computed.display = "none";
      env.api.decorateImage(img);
      img.computed.display = "block";
      env.api.decorateImage(img);
      assert.equal(buttonsIn(card).length, 1);
    });

    it("an image outside any post leaves no button and no mark", () => {
      const env = createEnv();
      const img = env.image({ src: FIRST, parent: env.element("div") });
      env.api.decorateImage(img);
      assert.deepStrictEqual({ buttons: env.document.querySelectorAll(`.${ID.BUTTON_CLASS}`).length, mark: img.dataset[KEY] }, { buttons: 0, mark: undefined });
    });

    it("an image reused as an avatar under the same host loses its button", () => {
      const env = createEnv();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      card.classList.add("DivAvatar");
      env.api.decorateImage(img);
      assert.deepStrictEqual({ buttons: buttonsIn(card).length, mark: img.dataset[KEY], hostClass: card.className }, { buttons: 0, mark: undefined, hostClass: "DivAvatar" });
    });

    it("an image whose only safe ancestor is body gets no button", () => {
      const env = createEnv();
      const link = env.element("a", { attrs: { href: "/photo/1" } });
      const img = env.image({ src: FIRST, parent: link });
      env.api.decorateImage(img);
      assert.deepStrictEqual({ buttons: env.document.querySelectorAll(`.${ID.BUTTON_CLASS}`).length, mark: img.dataset[KEY] }, { buttons: 0, mark: undefined });
    });

    it("the Instagram button is offset by 16px", () => {
      const env = createEnv({ site: "instagram" });
      const article = env.element("article");
      const wrap = env.element("div", { parent: article });
      wrap.rect = { left: 0, top: 0, width: 500, height: 300 };
      env.api.decorateImage(env.image({ src: "https://scontent-nrt1-1.cdninstagram.com/a.jpg", parent: wrap, rect: { left: 10, top: 20, width: 300, height: 300 } }));
      assert.deepStrictEqual({ top: buttonsIn(wrap)[0].style.top, left: buttonsIn(wrap)[0].style.left }, { top: "36px", left: "26px" });
    });

    describe("an image that has not finished loading", () => {
      const pending = () => {
        const env = createEnv();
        const card = postCard(env);
        const img = photoIn(env, card);
        img.complete = false;
        env.enable();
        env.api.decorateImage(img);
        return { env, card, img };
      };

      it("registers one load listener", () => {
        const { img } = pending();
        assert.deepStrictEqual(img.listeners.map((l) => l.type), ["load"]);
      });

      it("syncs the button position once it loads and drops the listener", () => {
        const { card, img } = pending();
        img.rect = { left: 60, top: 20, width: 200, height: 240 };
        img.emit("load");
        assert.deepStrictEqual({ left: buttonsIn(card)[0].style.left, listeners: img.listeners.length }, { left: "84px", listeners: 0 });
      });

      it("drops the pending listener when the image is detached", () => {
        const { env, img } = pending();
        img.computed.display = "none";
        env.api.decorateImage(img);
        assert.equal(img.listeners.length, 0);
      });

      it("drops the pending listener when the feature is turned off", () => {
        const { env, img } = pending();
        env.disable();
        assert.equal(img.listeners.length, 0);
      });

      it("skips the sync after the extension context is invalidated", () => {
        const { env, card, img } = pending();
        const button = buttonsIn(card)[0];
        const handler = img.listeners[0].fn;
        img.rect = { left: 60, top: 20, width: 200, height: 240 };
        env.invalidateContext();
        handler();
        assert.equal(button.style.left, "34px");
      });
    });
  });

  describe("scanAllImages", () => {
    it("does nothing while the feature is off", () => {
      const env = createEnv();
      photoIn(env, postCard(env));
      env.api.scanAllImages();
      assert.equal(env.document.querySelectorAll(`.${ID.BUTTON_CLASS}`).length, 0);
    });

    it("does nothing after the extension context is invalidated", () => {
      const env = createEnv();
      env.enable();
      photoIn(env, postCard(env));
      env.invalidateContext();
      env.api.scanAllImages();
      assert.deepStrictEqual(
        { buttons: env.document.querySelectorAll(`.${ID.BUTTON_CLASS}`).length, styleReads: env.styleReads.length },
        { buttons: 0, styleReads: 0 }
      );
    });

    it("decorates every content image on the page", () => {
      const env = createEnv();
      env.enable();
      photoIn(env, postCard(env), FIRST);
      photoIn(env, postCard(env), SECOND);
      env.api.scanAllImages();
      assert.equal(env.document.querySelectorAll(`.${ID.BUTTON_CLASS}`).length, 2);
    });

    it("pauses the observer during the scan and observes the document again afterwards", () => {
      const env = createEnv();
      env.enable();
      const img = photoIn(env, postCard(env));
      const observer = env.observers[0];
      const seen = [];
      Object.defineProperty(img, "computed", { get() { seen.push(observer.connected); return {}; } });
      env.api.scanAllImages();
      assert.deepStrictEqual(
        { duringScan: [...new Set(seen)], connected: observer.connected, observeCalls: observer.targets.length },
        { duringScan: [false], connected: true, observeCalls: 2 }
      );
    });

    it("removes the button of an image that left the DOM and keeps the others", () => {
      const env = createEnv();
      env.enable();
      const card = postCard(env);
      const first = photoIn(env, card, FIRST, { left: 10, top: 20, width: 200, height: 240 });
      photoIn(env, card, SECOND, { left: 260, top: 20, width: 200, height: 240 });
      env.api.scanAllImages();
      first.remove();
      env.api.scanAllImages();
      assert.deepStrictEqual({ left: buttonsIn(card).map((b) => b.style.left), hostClass: card.className }, { left: ["284px"], hostClass: ID.HOST_CLASS });
    });

    it("removes the host class when the last image left the DOM", () => {
      const env = createEnv();
      env.enable();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.scanAllImages();
      img.remove();
      env.api.scanAllImages();
      assert.deepStrictEqual({ buttons: buttonsIn(card).length, hostClass: card.className }, { buttons: 0, hostClass: "" });
    });

    it("rethrows a failure in one image but still observes the document again", () => {
      const env = createEnv();
      env.enable();
      const img = photoIn(env, postCard(env));
      Object.defineProperty(img, "computed", { get() { throw new Error("style failure"); } });
      assert.throws(() => env.api.scanAllImages(), /style failure/);
      assert.equal(env.observers[0].connected, true);
    });

    it("does not observe again when the context was invalidated during the scan", () => {
      const env = createEnv();
      env.enable();
      const img = photoIn(env, postCard(env));
      Object.defineProperty(img, "computed", { get() { env.invalidateContext(); return {}; } });
      env.api.scanAllImages();
      assert.deepStrictEqual({ connected: env.observers[0].connected, observeCalls: env.observers[0].targets.length }, { connected: false, observeCalls: 1 });
    });

    it("does not observe again with an old observer when the feature was turned off and on during the scan", () => {
      const env = createEnv();
      env.enable();
      const img = photoIn(env, postCard(env));
      Object.defineProperty(img, "computed", { get() { env.disable(); env.enable(); return {}; } });
      env.api.scanAllImages();
      assert.deepStrictEqual(env.observers.map((o) => o.targets.length), [1, 1]);
    });

    it("does not observe again when the feature was turned off during the scan", () => {
      const env = createEnv();
      env.enable();
      const img = photoIn(env, postCard(env));
      Object.defineProperty(img, "computed", { get() { env.disable(); return {}; } });
      env.api.scanAllImages();
      assert.deepStrictEqual({ connected: env.observers[0].connected, observeCalls: env.observers[0].targets.length }, { connected: false, observeCalls: 1 });
    });
  });

  describe("applyState", () => {
    it("turning on starts an observer on the document with the TikTok attribute filter", () => {
      const env = createEnv();
      env.enable();
      assert.deepStrictEqual(
        env.observers.map((o) => ({ connected: o.connected, target: o.targets[0].target === env.document.documentElement, options: o.targets[0].options })),
        [{ connected: true, target: true, options: { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcset"] } }]
      );
    });

    it("turning on for X also watches the attributes X rewrites", () => {
      const env = createEnv({ site: "x" });
      env.enable();
      assert.deepStrictEqual(
        env.observers[0].targets[0].options.attributeFilter,
        ["src", "srcset", "href", "inert", "data-testid", "role", "style", "class"]
      );
    });

    it("turning on schedules the first scan after 200 ms", () => {
      const env = createEnv();
      env.enable();
      assert.deepStrictEqual(env.timers.map((t) => t.ms), [200]);
    });

    it("turning on listens for image loads until the feature is turned off", () => {
      const env = createEnv();
      env.enable();
      env.runTimers();
      const img = photoIn(env, postCard(env));
      env.document.dispatch("load", { target: img });
      const afterOn = env.timers.length;
      env.disable();
      env.runTimers();
      env.document.dispatch("load", { target: img });
      assert.deepStrictEqual({ afterOn, afterOff: env.timers.length }, { afterOn: 1, afterOff: 0 });
    });

    it("an image load without a button schedules a scan only once while one is pending", () => {
      const env = createEnv();
      env.enable();
      env.runTimers();
      const img = env.image({ src: FIRST, parent: postCard(env) });
      env.document.dispatch("load", { target: img });
      env.document.dispatch("load", { target: img });
      assert.equal(env.timers.length, 1);
    });

    it("an image load that already has a button does not schedule a scan", () => {
      const env = createEnv();
      env.enable();
      const img = photoIn(env, postCard(env));
      env.api.decorateImage(img);
      env.runTimers();
      env.document.dispatch("load", { target: img });
      assert.equal(env.timers.length, 0);
    });

    it("turning on again keeps one observer and schedules another scan", () => {
      const env = createEnv();
      env.enable();
      env.runTimers();
      env.enable();
      assert.deepStrictEqual({ observers: env.observers.length, timers: env.timers.map((t) => t.ms) }, { observers: 1, timers: [200] });
    });

    it("turning off disconnects the observer, aborts listeners and removes every button, class and mark", () => {
      const env = createEnv();
      env.enable();
      const card = postCard(env);
      const first = photoIn(env, card, FIRST, { left: 10, top: 20, width: 200, height: 240 });
      const second = photoIn(env, card, SECOND, { left: 260, top: 20, width: 200, height: 240 });
      env.api.scanAllImages();
      const signal = env.api.abortController.signal;
      env.disable();
      assert.deepStrictEqual(
        {
          connected: env.observers[0].connected, aborted: signal.aborted, observer: env.api.mutationObserver,
          buttons: buttonsIn(card).length, hostClass: card.className, marks: [first.dataset[KEY], second.dataset[KEY]],
        },
        { connected: false, aborted: true, observer: null, buttons: 0, hostClass: "", marks: [undefined, undefined] }
      );
    });

    it("turning off while already off does nothing", () => {
      const env = createEnv();
      env.disable();
      assert.deepStrictEqual({ observers: env.observers.length, timers: env.timers.length }, { observers: 0, timers: 0 });
    });

    for (const [name, patch] of [
      ["the master switch is false", (s, env) => ({ ...s, [env.master]: false })],
      ["the master switch is not exactly true", (s, env) => ({ ...s, [env.master]: 1 })],
      ["the features are missing", (s, env) => ({ [env.master]: true })],
      ["the features are null", (s, env) => ({ ...s, [env.features]: null })],
      ["the features are not an object", (s, env) => ({ ...s, [env.features]: "imageDownload" })],
      ["imageDownload is false", (s, env) => ({ ...s, [env.features]: { imageDownload: false } })],
      ["imageDownload is not exactly true", (s, env) => ({ ...s, [env.features]: { imageDownload: "true" } })],
    ]) {
      it(`stays off when ${name}`, () => {
        const env = createEnv();
        env.api.applyState(patch(env.settings(true), env));
        assert.equal(env.observers.length, 0);
      });
    }

    for (const site of ["instagram", "x"]) {
      it(`reads the ${site} master and feature keys`, () => {
        const env = createEnv({ site });
        env.enable();
        assert.equal(env.api.active, true);
      });
    }

    it("ignores the state after the extension context is invalidated", () => {
      const env = createEnv();
      env.invalidateContext();
      env.enable();
      assert.deepStrictEqual({ active: env.api.active, observers: env.observers.length }, { active: false, observers: 0 });
    });
  });

  describe("checkContextInvalidated", () => {
    const activeEnv = () => {
      const env = createEnv();
      env.enable();
      const card = postCard(env);
      const img = photoIn(env, card);
      env.api.decorateImage(img);
      return { env, card, img };
    };

    it("is false while the runtime id exists and leaves everything running", () => {
      const { env, card } = activeEnv();
      assert.deepStrictEqual(
        { result: env.api.checkContextInvalidated(), active: env.api.active, connected: env.observers[0].connected, buttons: buttonsIn(card).length },
        { result: false, active: true, connected: true, buttons: 1 }
      );
    });

    it("is true when chrome.runtime is missing", () => {
      const { env } = activeEnv();
      env.chrome.runtime = undefined;
      assert.equal(env.api.checkContextInvalidated(), true);
    });

    it("is true when the runtime id is gone", () => {
      const { env } = activeEnv();
      env.invalidateContext();
      assert.equal(env.api.checkContextInvalidated(), true);
    });

    it("is true when reading chrome.runtime throws", () => {
      const { env } = activeEnv();
      Object.defineProperty(env.chrome, "runtime", { get() { throw new Error("Extension context invalidated."); } });
      assert.equal(env.api.checkContextInvalidated(), true);
    });

    it("cleans up once: observer, abort, state and buttons", () => {
      const { env, card } = activeEnv();
      const signal = env.api.abortController.signal;
      env.invalidateContext();
      env.api.checkContextInvalidated();
      assert.deepStrictEqual(
        { active: env.api.active, connected: env.observers[0].connected, aborted: signal.aborted, observer: env.api.mutationObserver, controller: env.api.abortController, buttons: buttonsIn(card).length },
        { active: false, connected: false, aborted: true, observer: null, controller: null, buttons: 0 }
      );
    });

    it("stays true without reading chrome.runtime again", () => {
      const { env } = activeEnv();
      env.invalidateContext();
      env.api.checkContextInvalidated();
      let reads = 0;
      Object.defineProperty(env.chrome, "runtime", { get() { reads++; return { id: "extension-id" }; } });
      assert.deepStrictEqual({ result: env.api.checkContextInvalidated(), reads }, { result: true, reads: 0 });
    });

    it("is true without an observer or controller when it was never active", () => {
      const env = createEnv();
      env.invalidateContext();
      assert.deepStrictEqual({ result: env.api.checkContextInvalidated(), active: env.api.active }, { result: true, active: false });
    });

    it("still aborts and clears state when the observer fails to disconnect", () => {
      const { env } = activeEnv();
      const signal = env.api.abortController.signal;
      env.observers[0].disconnect = () => { throw new Error("disconnect failed"); };
      env.invalidateContext();
      env.api.checkContextInvalidated();
      assert.deepStrictEqual({ aborted: signal.aborted, active: env.api.active, observer: env.api.mutationObserver }, { aborted: true, active: false, observer: null });
    });

    it("still removes buttons when the abort throws", () => {
      const { env, card } = activeEnv();
      env.api.abortController.abort = () => { throw new Error("abort failed"); };
      env.invalidateContext();
      env.api.checkContextInvalidated();
      assert.deepStrictEqual({ active: env.api.active, controller: env.api.abortController, buttons: buttonsIn(card).length }, { active: false, controller: null, buttons: 0 });
    });

    it("is still true when removing the overlays throws", () => {
      const { env } = activeEnv();
      env.document.querySelectorAll = () => { throw new Error("query failed"); };
      env.invalidateContext();
      assert.deepStrictEqual({ result: env.api.checkContextInvalidated(), active: env.api.active }, { result: true, active: false });
    });
  });

  describe("storage change handling", () => {
    const started = async (options) => {
      const env = createEnv(options);
      await env.flush();
      env.pendingGet = env.gets[0];
      return env;
    };
    const change = (env, changes, area = "local") => env.changeListeners[0](changes, area);

    it("ignores a change outside the local area", async () => {
      const env = await started();
      change(env, { [env.master]: { newValue: true }, [env.features]: { newValue: { imageDownload: true } } }, "sync");
      assert.equal(env.api.active, false);
    });

    it("ignores a change to unrelated keys", async () => {
      const env = await started();
      change(env, { somethingElse: { newValue: true } });
      assert.deepStrictEqual({ active: env.api.active, reads: env.gets.length }, { active: false, reads: 1 });
    });

    it("applies a change of both keys at once without another storage read", async () => {
      const env = await started();
      change(env, { [env.master]: { newValue: true }, [env.features]: { newValue: { imageDownload: true } } });
      assert.deepStrictEqual({ active: env.api.active, reads: env.gets.length }, { active: true, reads: 1 });
    });

    it("discards a read that was in flight before a change of both keys", async () => {
      const env = await started();
      change(env, { [env.master]: { newValue: true }, [env.features]: { newValue: { imageDownload: true } } });
      env.pendingGet.callback({ [env.master]: false });
      assert.equal(env.api.active, true);
    });

    it("merges the stored features into a master-only change", async () => {
      const env = await started();
      change(env, { [env.master]: { newValue: true } });
      env.gets[1].callback({ [env.features]: { imageDownload: true } });
      assert.equal(env.api.active, true);
    });

    it("merges the stored master into a features-only change", async () => {
      const env = await started();
      change(env, { [env.features]: { newValue: { imageDownload: true } } });
      env.gets[1].callback({ [env.master]: true });
      assert.equal(env.api.active, true);
    });

    it("accumulates single-key changes so the second one applies from both", async () => {
      const env = await started();
      change(env, { [env.master]: { newValue: true } });
      change(env, { [env.features]: { newValue: { imageDownload: true } } });
      assert.equal(env.api.active, true);
    });

    it("requests the master and feature keys on a single-key change", async () => {
      const env = await started();
      change(env, { [env.master]: { newValue: true } });
      assert.deepStrictEqual(env.gets[1].keys, [env.master, env.features]);
    });

    it("discards an older read once a single-key change issued a newer one", async () => {
      const env = await started();
      change(env, { [env.master]: { newValue: true } });
      env.pendingGet.callback({ [env.master]: true, [env.features]: { imageDownload: true } });
      assert.equal(env.api.active, false);
    });

    it("keeps the changed value over a stale stored value", async () => {
      const env = await started();
      change(env, { [env.master]: { newValue: true }, [env.features]: { newValue: { imageDownload: true } } });
      change(env, { [env.master]: { newValue: false } });
      env.gets[1].callback({ [env.master]: true, [env.features]: { imageDownload: true } });
      assert.equal(env.api.active, false);
    });

    it("treats a deleted key as an explicit empty value", async () => {
      const env = await started();
      change(env, { [env.master]: { newValue: true }, [env.features]: { newValue: { imageDownload: true } } });
      change(env, { [env.master]: { newValue: undefined } });
      env.gets[1].callback({ [env.master]: true, [env.features]: { imageDownload: true } });
      assert.equal(env.api.active, false);
    });

    it("ignores a read that reports a storage error", async () => {
      const env = await started();
      env.chrome.runtime.lastError = { message: "failed" };
      env.pendingGet.callback({ [env.master]: true, [env.features]: { imageDownload: true } });
      assert.equal(env.api.active, false);
    });

    it("ignores a read that returns after the context was invalidated", async () => {
      const env = await started();
      env.invalidateContext();
      env.pendingGet.callback({ [env.master]: true, [env.features]: { imageDownload: true } });
      assert.equal(env.api.active, false);
    });
  });

  describe("startup", () => {
    it("reads the master and feature keys right away without a Localizer", async () => {
      const env = createEnv();
      await env.flush();
      assert.deepStrictEqual(env.gets.map((g) => g.keys), [[env.master, env.features]]);
    });

    it("applies the stored settings from the first read", async () => {
      const env = createEnv();
      await env.flush();
      env.gets[0].callback({ [env.master]: true, [env.features]: { imageDownload: true } });
      assert.equal(env.api.active, true);
    });

    it("waits for Localizer.ready before the first read", async () => {
      let release;
      const ready = new Promise((resolve) => { release = resolve; });
      const env = createEnv({ localizer: { ready } });
      await env.flush();
      const before = env.gets.length;
      release();
      await env.flush();
      assert.deepStrictEqual({ before, after: env.gets.length }, { before: 0, after: 1 });
    });

    it("still reads when Localizer.ready rejects", async () => {
      const env = createEnv({ localizer: { ready: Promise.reject(new Error("locale failed")) } });
      await env.flush();
      assert.equal(env.gets.length, 1);
    });

    it("registers its listeners once in the top frame", () => {
      const env = createEnv();
      assert.deepStrictEqual(
        { running: env.window.__cpaImageDownloaderRunning, changes: env.changeListeners.length, messages: env.messageListeners.length, pagehide: env.windowListeners.map((l) => l.type) },
        { running: true, changes: 1, messages: 1, pagehide: ["pagehide"] }
      );
    });

    it("a message from a sender other than the background is ignored without reading settings", async () => {
      const env = createEnv();
      await env.flush();
      const result = env.messageListeners[0]({ action: "any" }, {});
      assert.deepStrictEqual({ result, gets: env.gets.length }, { result: false, gets: 1 });
    });

    it("does nothing when another instance is already running in the frame", () => {
      const env = createEnv({ running: true });
      assert.deepStrictEqual({ changes: env.changeListeners.length, api: Object.keys(env.api) }, { changes: 0, api: [] });
    });

    it("does nothing inside an iframe", () => {
      const env = createEnv({ topFrame: false });
      assert.deepStrictEqual({ changes: env.changeListeners.length, api: Object.keys(env.api) }, { changes: 0, api: [] });
    });

    it("does nothing on an unsupported site", () => {
      const env = createEnv({ site: "unsupported" });
      assert.deepStrictEqual({ changes: env.changeListeners.length, api: Object.keys(env.api) }, { changes: 0, api: [] });
    });
  });
});
