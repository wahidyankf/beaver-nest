import { asDom, must } from "../support/boundary";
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
import { installComposerKeys } from "../../js/chat_keys.js";
import {
  FINE,
  TOUCH,
  type ViewState,
  press,
  viewOf,
} from "./chat_keys_support";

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
  composerSubmitted = vi.fn<(event: Event) => void>((event) =>
    event.preventDefault(),
  );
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
