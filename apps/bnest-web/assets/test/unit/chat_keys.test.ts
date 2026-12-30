import { asDouble } from "../support/boundary";
// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_keys.js` (ADR 005, decision 1, revised 2026-11-13). The rule follows the
// visitor's input type only: a coarse primary pointer (touch) makes Enter a new line and Shift+Enter a send; a fine
// primary pointer (desktop or laptop) makes Enter a send and Shift+Enter a new line. The screen width never decides.
// Each test states the pointer and the width it reports through a window stub, so the rule is checked without a browser.
import { describe, expect, it } from "vitest";
import {
  handleComposerKey,
  isTouchPointer,
  keyIntent,
} from "../../js/chat_keys.js";
import { FINE, TOUCH, fakeBox, fakeKey, viewOf } from "./chat_keys_support";

// The supported window widths: a small phone, a tablet, a laptop and a desktop.
const SMALL_PHONE_WIDTH = 320;
const TABLET_WIDTH = 768;
const LAPTOP_WIDTH = 1024;
const DESKTOP_WIDTH = 1440;
const WIDTHS = [SMALL_PHONE_WIDTH, TABLET_WIDTH, LAPTOP_WIDTH, DESKTOP_WIDTH];

describe("isTouchPointer", () => {
  it("reads the primary pointer only", () => {
    expect(isTouchPointer(viewOf({ coarse: TOUCH, width: 390 }))).toBe(true);
    expect(isTouchPointer(viewOf({ coarse: FINE, width: 390 }))).toBe(false);
  });

  it("gives the same answer at every width", () => {
    for (const width of WIDTHS) {
      expect(isTouchPointer(viewOf({ coarse: TOUCH, width }))).toBe(true);
      expect(isTouchPointer(viewOf({ coarse: FINE, width }))).toBe(false);
    }
  });
});

describe("keyIntent on a touch pointer", () => {
  it("starts a new line on Enter", () => {
    expect(keyIntent({ key: "Enter" }, TOUCH)).toBe("newline");
  });

  it("sends on Shift+Enter", () => {
    expect(keyIntent({ key: "Enter", shiftKey: true }, TOUCH)).toBe("send");
  });

  it("ignores Enter that confirms an IME composition, with or without Shift", () => {
    expect(keyIntent({ isComposing: true, key: "Enter" }, TOUCH)).toBe(
      "ignore",
    );
    expect(
      keyIntent({ isComposing: true, key: "Enter", shiftKey: true }, TOUCH),
    ).toBe("ignore");
  });

  it("ignores every other key", () => {
    expect(keyIntent({ key: "a" }, TOUCH)).toBe("ignore");
    expect(keyIntent({ key: "Escape", shiftKey: true }, TOUCH)).toBe("ignore");
  });
});

describe("keyIntent on a fine pointer", () => {
  it("sends on Enter", () => {
    expect(keyIntent({ key: "Enter" }, FINE)).toBe("send");
  });

  it("starts a new line on Shift+Enter", () => {
    expect(keyIntent({ key: "Enter", shiftKey: true }, FINE)).toBe("newline");
  });

  it("ignores Enter that confirms an IME composition, with or without Shift", () => {
    expect(keyIntent({ isComposing: true, key: "Enter" }, FINE)).toBe("ignore");
    expect(
      keyIntent({ isComposing: true, key: "Enter", shiftKey: true }, FINE),
    ).toBe("ignore");
  });

  it("ignores every other key", () => {
    expect(keyIntent({ key: "a" }, FINE)).toBe("ignore");
  });
});

describe("handleComposerKey: sending a draft", () => {
  it("sends a filled draft on Enter with a fine pointer, once, and stops the browser's newline", () => {
    const box = fakeBox("Hello");
    const keyPress = fakeKey({ key: "Enter" });

    handleComposerKey(
      asDouble<KeyboardEvent>(keyPress),
      asDouble<HTMLTextAreaElement>(box),
      FINE,
    );

    expect(keyPress.preventDefault).toHaveBeenCalledOnce();
    expect(box.form.requestSubmit).toHaveBeenCalledOnce();
  });
  it("sends a filled draft on Shift+Enter with a touch pointer, once", () => {
    const box = fakeBox("Hello");
    const keyPress = fakeKey({ key: "Enter", shiftKey: true });

    handleComposerKey(
      asDouble<KeyboardEvent>(keyPress),
      asDouble<HTMLTextAreaElement>(box),
      TOUCH,
    );

    expect(keyPress.preventDefault).toHaveBeenCalledOnce();
    expect(box.form.requestSubmit).toHaveBeenCalledOnce();
  });
});

describe("handleComposerKey: keys left to the browser", () => {
  it("leaves Enter alone on a touch pointer, so the browser inserts the new line", () => {
    const box = fakeBox("Hello");
    const keyPress = fakeKey({ key: "Enter" });

    handleComposerKey(
      asDouble<KeyboardEvent>(keyPress),
      asDouble<HTMLTextAreaElement>(box),
      TOUCH,
    );

    expect(keyPress.preventDefault).not.toHaveBeenCalled();
    expect(box.form.requestSubmit).not.toHaveBeenCalled();
  });
  it("leaves Shift+Enter alone on a fine pointer, so the browser inserts the new line", () => {
    const box = fakeBox("Hello");
    const keyPress = fakeKey({ key: "Enter", shiftKey: true });

    handleComposerKey(
      asDouble<KeyboardEvent>(keyPress),
      asDouble<HTMLTextAreaElement>(box),
      FINE,
    );

    expect(keyPress.preventDefault).not.toHaveBeenCalled();
    expect(box.form.requestSubmit).not.toHaveBeenCalled();
  });
});

describe("handleComposerKey: blank drafts, a disabled box and IME", () => {
  it("does not send a blank draft, on either pointer", () => {
    for (const coarse of [TOUCH, FINE]) {
      const box = fakeBox("   ");
      const keyPress = fakeKey({ key: "Enter", shiftKey: coarse });

      handleComposerKey(
        asDouble<KeyboardEvent>(keyPress),
        asDouble<HTMLTextAreaElement>(box),
        coarse,
      );

      expect(box.form.requestSubmit).not.toHaveBeenCalled();
    }
  });
  it("does not send while the box is disabled (a reply is in progress), on either pointer", () => {
    for (const coarse of [TOUCH, FINE]) {
      const box = fakeBox("Hello", true);
      const keyPress = fakeKey({ key: "Enter", shiftKey: coarse });

      handleComposerKey(
        asDouble<KeyboardEvent>(keyPress),
        asDouble<HTMLTextAreaElement>(box),
        coarse,
      );

      expect(box.form.requestSubmit).not.toHaveBeenCalled();
    }
  });
  it("never sends on an IME composition, on either pointer, and keeps the draft", () => {
    for (const coarse of [TOUCH, FINE]) {
      const box = fakeBox("Compose");
      const keyPress = fakeKey({
        isComposing: true,
        key: "Enter",
        shiftKey: coarse,
      });

      handleComposerKey(
        asDouble<KeyboardEvent>(keyPress),
        asDouble<HTMLTextAreaElement>(box),
        coarse,
      );

      expect(keyPress.preventDefault).not.toHaveBeenCalled();
      expect(box.form.requestSubmit).not.toHaveBeenCalled();
    }
  });
});
