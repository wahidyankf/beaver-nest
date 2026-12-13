import { asDom, asDouble } from "../support/boundary";
// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_keys.js` (ADR 005, decision 1, revised 2026-11-13). The rule follows the
// visitor's input type only: a coarse primary pointer (touch) makes Enter a new line and Shift+Enter a send; a fine
// primary pointer (desktop or laptop) makes Enter a send and Shift+Enter a new line. The screen width never decides.
// Each test states the pointer and the width it reports through a window stub, so the rule is checked without a browser.
import { vi, type Mock } from "vitest";

export interface ViewState {
  coarse: boolean;
  width: number;
}

// The window the keys read: `matchMedia("(pointer: coarse)")` and `innerWidth`. The width is here so that a rule which
// read it would change the outcome; no test expects the width to matter.
export function viewOf(state: ViewState): Window {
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

export function fakeKey(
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
    preventDefault: vi.fn<() => void>(),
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

export function fakeBox(
  value: string,
  disabled = false,
  readOnly = false,
): FakeBoxResult {
  const requestSubmit = vi.fn<() => void>();
  return {
    value,
    disabled,
    readOnly,
    dataset: asDouble<Record<string, string>>({}),
    form: { requestSubmit },
    requestSubmit,
  };
}

export const TOUCH = true;

export const FINE = false;

export function press(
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

export function sendPage(): {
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
export function pressDefaultCancelled(
  target: HTMLElement,
  type: string,
): boolean {
  const keyPress = new Event(type, { bubbles: true, cancelable: true });
  target.dispatchEvent(keyPress);
  return keyPress.defaultPrevented;
}
