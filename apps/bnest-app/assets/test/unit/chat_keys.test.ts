/* oxlint-disable eslint/max-lines -- one suite covers chat keys end to end, and its fixtures are shared across the cases; splitting it would scatter them */
import { asDom, asDouble, must } from "../support/boundary";
// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_keys.js` (ADR 005, decision 1, revised 2026-11-13). The rule follows the
// visitor's input type only: a coarse primary pointer (touch) makes Enter a new line and Shift+Enter a send; a fine
// primary pointer (desktop or laptop) makes Enter a send and Shift+Enter a new line. The screen width never decides.
// Each test states the pointer and the width it reports through a window stub, so the rule is checked without a browser.

import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import {
  handleComposerKey,
  installComposerKeys,
  isTouchPointer,
  keepFocusOnSendPress,
  keyIntent,
  sendOnKey,
} from "../../js/chat_keys.js";

interface ViewState {
  coarse: boolean;
  width: number;
}

// The window the keys read: `matchMedia("(pointer: coarse)")` and `innerWidth`. The width is here so that a rule which
// read it would change the outcome; no test expects the width to matter.
function viewOf(state: ViewState): Window {
  return asDouble<Window>({
    get innerWidth() {
      return state.width;
    },
    matchMedia(query: string) {
      return {
        matches: query === "(pointer: coarse)" && state.coarse,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      };
    },
  });
}

type FakeKeyResult = {
  preventDefault: Mock;
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  repeat?: boolean;
};

function fakeKey(
  init: Partial<{
    key: string;
    shiftKey: boolean;
    isComposing: boolean;
    repeat: boolean;
  }>,
): FakeKeyResult {
  return {
    key: "Enter",
    shiftKey: false,
    isComposing: false,
    ...init,
    preventDefault: vi.fn(),
  };
}

type FakeBoxResult = {
  value: string;
  disabled: boolean;
  readOnly: boolean;
  dataset: Record<string, string>;
  form: { requestSubmit: Mock };
  requestSubmit: Mock;
};

function fakeBox(
  value: string,
  disabled = false,
  readOnly = false,
): FakeBoxResult {
  const requestSubmit = vi.fn();
  return {
    value,
    disabled,
    readOnly,
    dataset: asDouble<Record<string, string>>({}),
    form: { requestSubmit },
    requestSubmit,
  };
}

const TOUCH = true;
const FINE = false;

function press(
  box: HTMLTextAreaElement,
  init: { key: string; shiftKey?: boolean; isComposing?: boolean },
): void {
  box.dispatchEvent(
    new KeyboardEvent("keydown", {
      ...init,
      bubbles: true,
      cancelable: true,
    }),
  );
}

function sendPage(): {
  send: HTMLElement;
  box: HTMLElement;
  options: HTMLElement;
} {
  document.body.innerHTML = `
    <form id="chat-composer-form">
      <textarea data-role="chat-composer"></textarea>
      <button type="submit" class="send-button"><span>Send</span></button>
    </form>
    <button type="button" class="chat-options-toggle">Options</button>`;
  return {
    send: asDom<HTMLElement>(
      document.querySelector<HTMLElement>(".send-button span"),
    ),
    box: asDom<HTMLElement>(document.querySelector<HTMLElement>("textarea")),
    options: asDom<HTMLElement>(
      document.querySelector<HTMLElement>(".chat-options-toggle"),
    ),
  };
}

// Dispatches one press and reports whether its default was cancelled, which is what keeps focus where it is.
function pressDefaultCancelled(target: HTMLElement, type: string): boolean {
  const keyPress = new Event(type, { bubbles: true, cancelable: true });
  target.dispatchEvent(keyPress);
  return keyPress.defaultPrevented;
}

describe("isTouchPointer", () => {
  it("reads the primary pointer only", () => {
    expect(isTouchPointer(viewOf({ coarse: TOUCH, width: 390 }))).toBe(true);
    expect(isTouchPointer(viewOf({ coarse: FINE, width: 390 }))).toBe(false);
  });

  it("gives the same answer at every width", () => {
    for (const width of [320, 768, 1024, 1440]) {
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
    expect(keyIntent({ key: "Enter", isComposing: true }, TOUCH)).toBe(
      "ignore",
    );
    expect(
      keyIntent({ key: "Enter", shiftKey: true, isComposing: true }, TOUCH),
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
    expect(keyIntent({ key: "Enter", isComposing: true }, FINE)).toBe("ignore");
    expect(
      keyIntent({ key: "Enter", shiftKey: true, isComposing: true }, FINE),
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
        key: "Enter",
        shiftKey: coarse,
        isComposing: true,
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

// One listener and one spy serve the four composer groups below; the
// listener is installed once, by the first test that needs it.
let composerState: ViewState = { coarse: FINE, width: 1440 };
let composerSubmitted: Mock<(event: Event) => void>;

beforeAll(() => {
  composerState = { coarse: FINE, width: 1440 };
});

// The listener lives on the document, so it is installed once per test file; a second install would send twice.
function composerPage(
  value: string,
  view: Window,
): { box: HTMLTextAreaElement; view: Window } {
  document.body.innerHTML = `
      <form id="form"><textarea id="box" data-role="chat-composer"></textarea></form>
      <textarea id="other" data-role="other"></textarea>`;
  const box = asDom<HTMLTextAreaElement>(
    document.querySelector<HTMLTextAreaElement>("#box"),
  );
  box.value = value;
  composerSubmitted = vi.fn((event: Event) => event.preventDefault());
  document
    .querySelector("#form")
    ?.addEventListener("submit", (event) => composerSubmitted(event));
  return { box, view };
}

describe("installComposerKeys on a page: the pointer", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("follows the pointer at each key press: a switch from fine to touch changes what Enter does", () => {
    installComposerKeys(document, viewOf(composerState));
    const { box } = composerPage("First", viewOf(composerState));

    press(box, { key: "Enter" });
    expect(composerSubmitted).toHaveBeenCalledOnce();

    composerState.coarse = TOUCH;
    box.value = "Second";
    press(box, { key: "Enter" });
    expect(composerSubmitted).toHaveBeenCalledOnce();

    press(box, { key: "Enter", shiftKey: true });
    expect(composerSubmitted).toHaveBeenCalledTimes(2);

    composerState.coarse = FINE;
    press(box, { key: "Enter" });
    expect(composerSubmitted).toHaveBeenCalledTimes(3);
  });
});

describe("installComposerKeys on a page: sending", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("sends one message per send press, and a press while the box is disabled sends nothing", () => {
    composerState.coarse = FINE;
    const { box } = composerPage("First", viewOf(composerState));

    press(box, { key: "Enter" });
    expect(composerSubmitted).toHaveBeenCalledOnce();

    box.disabled = true;
    press(box, { key: "Enter" });
    expect(composerSubmitted).toHaveBeenCalledOnce();
  });
  it("does not send an IME composition, on either pointer, and keeps the draft", () => {
    for (const coarse of [TOUCH, FINE]) {
      composerState.coarse = coarse;
      const { box } = composerPage("Still composing", viewOf(composerState));

      press(box, { key: "Enter", shiftKey: coarse, isComposing: true });

      expect(composerSubmitted).not.toHaveBeenCalled();
      expect(box.value).toBe("Still composing");
    }
  });
});

describe("installComposerKeys on a page: textareas", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("ignores a key press in a textarea that is not the Codex message box", () => {
    composerState.coarse = FINE;
    composerPage("Hello", viewOf(composerState));
    const other = must(
      document.querySelector<HTMLTextAreaElement>("#other"),
      "other",
    );

    other.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(composerSubmitted).not.toHaveBeenCalled();
  });
});

describe("installComposerKeys on a page: viewport widths", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it.each([320, 768, 1024, 1440])(
    "keeps the same behaviour at a %i pixel window: fine Enter sends, touch Enter makes a new line",
    (width) => {
      composerState.width = width;
      composerState.coarse = FINE;
      const { box } = composerPage("Width check", viewOf(composerState));
      press(box, { key: "Enter" });
      expect(composerSubmitted).toHaveBeenCalledOnce();

      composerState.coarse = TOUCH;
      box.value = "Width check";
      press(box, { key: "Enter" });
      expect(composerSubmitted).toHaveBeenCalledOnce();
    },
  );
});

// --- Input methods, held keys, and the width rule (round 3) -------------------------------------------------------

describe("an input method's Enter (keyCode 229)", () => {
  it("is ignored on either pointer, with or without Shift, so Safari's composition Enter never sends", () => {
    for (const touch of [TOUCH, FINE]) {
      for (const shiftKey of [false, true]) {
        expect(keyIntent({ key: "Enter", shiftKey, keyCode: 229 }, touch)).toBe(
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
      const send = vi.fn();
      const keyPress = fakeKey({ key: "Enter", shiftKey: coarse });

      const sent = sendOnKey(keyPress, coarse, send);

      expect(sent).toBe(true);
      expect(keyPress.preventDefault).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledOnce();
    }
  });

  it("does not run the send again for a held send key, and still stops the newline", () => {
    for (const coarse of [TOUCH, FINE]) {
      const send = vi.fn();
      const keyPress = fakeKey({
        key: "Enter",
        shiftKey: coarse,
        repeat: true,
      });

      sendOnKey(keyPress, coarse, send);

      expect(keyPress.preventDefault).toHaveBeenCalledOnce();
      expect(send).not.toHaveBeenCalled();
    }
  });

  it("leaves a newline press alone, so the browser inserts the line", () => {
    const send = vi.fn();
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
    keepFocusOnSendPress(window);
    expect(pressDefaultCancelled(send, "pointerdown")).toBe(true);
    expect(pressDefaultCancelled(send, "mousedown")).toBe(true);
  });

  it("leaves presses on the message box and on other buttons alone", () => {
    const { box, options } = sendPage();
    keepFocusOnSendPress(window);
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
    keepFocusOnSendPress(window);
    const send = asDom<HTMLElement>(
      document.querySelector<HTMLElement>(".family-chat-send span"),
    );
    expect(pressDefaultCancelled(send, "pointerdown")).toBe(true);
    expect(pressDefaultCancelled(send, "mousedown")).toBe(true);
  });
});
