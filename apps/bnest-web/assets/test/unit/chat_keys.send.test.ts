import { asDom, asDouble } from "../support/boundary";
// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_keys.js` (ADR 005, decision 1, revised 2026-11-13). The rule follows the
// visitor's input type only: a coarse primary pointer (touch) makes Enter a new line and Shift+Enter a send; a fine
// primary pointer (desktop or laptop) makes Enter a send and Shift+Enter a new line. The screen width never decides.
// Each test states the pointer and the width it reports through a window stub, so the rule is checked without a browser.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  handleComposerKey,
  installComposerKeys,
  keepFocusOnSendPress,
  keyIntent,
  sendOnKey,
} from "../../js/chat_keys.js";
import {
  FINE,
  TOUCH,
  fakeBox,
  fakeKey,
  press,
  pressDefaultCancelled,
  sendPage,
  viewOf,
} from "./chat_keys_support";
import type { ViewState } from "./chat_keys_support";

// One listener and one spy serve the four composer groups below; the
// listener is installed once, by the first test that needs it.
let composerState: ViewState = { coarse: FINE, width: 1440 };

beforeAll(() => {
  composerState = { coarse: FINE, width: 1440 };
});

// --- Input methods, held keys, and the width rule (round 3) -------------------------------------------------------
describe("an input method's Enter (keyCode 229)", () => {
  it("is ignored on either pointer, with or without Shift, so Safari's composition Enter never sends", () => {
    for (const touch of [TOUCH, FINE]) {
      for (const shiftKey of [false, true]) {
        expect(keyIntent({ key: "Enter", keyCode: 229, shiftKey }, touch)).toBe(
          "ignore",
        );
      }
    }
  });
});

describe("a held Enter", () => {
  it("does not send again on a repeat, and still stops the browser's newline", () => {
    const box = fakeBox("Hello");
    const keyPress = fakeKey({ key: "Enter", repeat: true });

    handleComposerKey(
      asDouble<KeyboardEvent>(keyPress),
      asDouble<HTMLTextAreaElement>(box),
      FINE,
    );

    expect(keyPress.preventDefault).toHaveBeenCalledOnce();
    expect(box.form.requestSubmit).not.toHaveBeenCalled();
  });
});

describe("sendOnKey, the rule both message boxes share (Family Chat and Codex)", () => {
  it("runs the send once on a send press and stops the browser's newline", () => {
    for (const coarse of [TOUCH, FINE]) {
      const send = vi.fn<() => void>();
      const keyPress = fakeKey({ key: "Enter", shiftKey: coarse });

      const sent = sendOnKey(keyPress, coarse, send);

      expect(sent).toBe(true);
      expect(keyPress.preventDefault).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledOnce();
    }
  });

  it("does not run the send again for a held send key, and still stops the newline", () => {
    for (const coarse of [TOUCH, FINE]) {
      const send = vi.fn<() => void>();
      const keyPress = fakeKey({
        key: "Enter",
        repeat: true,
        shiftKey: coarse,
      });

      sendOnKey(keyPress, coarse, send);

      expect(keyPress.preventDefault).toHaveBeenCalledOnce();
      expect(send).not.toHaveBeenCalled();
    }
  });

  it("leaves a newline press alone, so the browser inserts the line", () => {
    const send = vi.fn<() => void>();
    const keyPress = fakeKey({ key: "Enter" });

    expect(sendOnKey(keyPress, TOUCH, send)).toBe(false);
    expect(keyPress.preventDefault).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("a read-only Codex box while a reply is in progress (U1)", () => {
  it("never sends from a read-only box, on either pointer, and keeps the draft", () => {
    for (const coarse of [TOUCH, FINE]) {
      const box = fakeBox("Next question", false, true);
      const keyPress = fakeKey({ key: "Enter", shiftKey: coarse });

      handleComposerKey(
        asDouble<KeyboardEvent>(keyPress),
        asDouble<HTMLTextAreaElement>(box),
        coarse,
      );

      expect(box.form.requestSubmit).not.toHaveBeenCalled();
      expect(box.value).toBe("Next question");
    }
  });
});

describe("keepFocusOnSendPress on a page", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("cancels the default of a pointer press and a mouse press on the Send button, so focus stays in the box", () => {
    const { send } = sendPage();
    keepFocusOnSendPress(globalThis);
    expect(pressDefaultCancelled(send, "pointerdown")).toBe(true);
    expect(pressDefaultCancelled(send, "mousedown")).toBe(true);
  });

  it("leaves presses on the message box and on other buttons alone", () => {
    const { box, options } = sendPage();
    keepFocusOnSendPress(globalThis);
    expect(pressDefaultCancelled(box, "pointerdown")).toBe(false);
    expect(pressDefaultCancelled(box, "mousedown")).toBe(false);
    expect(pressDefaultCancelled(options, "mousedown")).toBe(false);
  });
});

describe("a photo sends with a blank message", () => {
  it("sends a blank draft when the box says photos are attached", () => {
    const box = { ...fakeBox("  "), dataset: { hasAttachments: "true" } };
    const keyPress = fakeKey({ key: "Enter" });

    handleComposerKey(
      asDouble<KeyboardEvent>(keyPress),
      asDouble<HTMLTextAreaElement>(box),
      FINE,
    );

    expect(box.form.requestSubmit).toHaveBeenCalledOnce();
  });

  it("still does not send a blank draft when no photo is attached", () => {
    const box = { ...fakeBox("  "), dataset: { hasAttachments: "false" } };
    const keyPress = fakeKey({ key: "Enter" });

    handleComposerKey(
      asDouble<KeyboardEvent>(keyPress),
      asDouble<HTMLTextAreaElement>(box),
      FINE,
    );

    expect(box.form.requestSubmit).not.toHaveBeenCalled();
  });
});

describe("installComposerKeys: the family chat box", () => {
  it("sends the family draft on Enter with a fine pointer, photos or not", () => {
    installComposerKeys(document, viewOf(composerState));
    composerState.coarse = FINE;
    document.body.innerHTML = `
      <form id="family-form"><textarea id="family-box" data-role="family-chat-message-input" data-has-attachments="false"></textarea></form>`;
    const box = asDom<HTMLTextAreaElement>(
      document.querySelector<HTMLTextAreaElement>("#family-box"),
    );
    box.value = "Kabar";
    let submitted = 0;
    document
      .querySelector("#family-form")
      ?.addEventListener("submit", (event) => {
        event.preventDefault();
        submitted += 1;
      });

    press(box, { key: "Enter" });
    expect(submitted).toBe(1);
  });

  it("keeps focus across a press on the family Send button", () => {
    document.body.innerHTML = `
      <form id="family-form-2">
        <textarea data-role="family-chat-message-input"></textarea>
        <button type="submit" class="composer-send family-chat-send" data-role="family-chat-send"><span>Send</span></button>
      </form>`;
    keepFocusOnSendPress(globalThis);
    const send = asDom<HTMLElement>(
      document.querySelector<HTMLElement>(".family-chat-send span"),
    );
    expect(pressDefaultCancelled(send, "pointerdown")).toBe(true);
    expect(pressDefaultCancelled(send, "mousedown")).toBe(true);
  });
});
