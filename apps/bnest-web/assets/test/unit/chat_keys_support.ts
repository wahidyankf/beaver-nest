import { asDom, asDouble } from "../support/boundary";
// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_keys.js` (ADR 005, decision 1, revised 2026-11-13). The rule follows the
// visitor's input type only: a coarse primary pointer (touch) makes Enter a new line and Shift+Enter a send; a fine
// primary pointer (desktop or laptop) makes Enter a send and Shift+Enter a new line. The screen width never decides.
// Each test states the pointer and the width it reports through a window stub, so the rule is checked without a browser.
import { vi } from "vitest";
import type { Mock } from "vitest";

export interface ViewState {
  coarse: boolean;
  width: number;
}

// The window the keys read: `matchMedia("(pointer: coarse)")` and `innerWidth`. The width is here so that a rule which
// read it would change the outcome; no test expects the width to matter.
export function viewOf(state: Readonly<ViewState>): Window {
  return asDouble<Window>({
    get innerWidth() {
      return state.width;
    },
    matchMedia(query: string) {
      return {
        addEventListener() {
          // The double never delivers an event.
        },
        matches: query === "(pointer: coarse)" && state.coarse,
        media: query,
        removeEventListener() {
          // The double never delivers an event.
        },
      };
    },
  });
}

interface FakeKeyResult {
  preventDefault: Mock;
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  repeat?: boolean;
}

export function fakeKey(
  init: Partial<{
    key: string;
    shiftKey: boolean;
    isComposing: boolean;
    repeat: boolean;
  }>,
): FakeKeyResult {
  return {
    isComposing: false,
    key: "Enter",
    shiftKey: false,
    ...init,
    preventDefault: vi.fn<() => void>(),
  };
}

interface FakeBoxResult {
  value: string;
  disabled: boolean;
  readOnly: boolean;
  dataset: Record<string, string>;
  form: { requestSubmit: Mock };
  requestSubmit: Mock;
}

export function fakeBox(
  value: string,
  disabled = false,
  readOnly = false,
): FakeBoxResult {
  const requestSubmit = vi.fn<() => void>();
  return {
    dataset: asDouble<Record<string, string>>({}),
    disabled,
    form: { requestSubmit },
    readOnly,
    requestSubmit,
    value,
  };
}

export const TOUCH = true;

export const FINE = false;

export function press(
  box: HTMLTextAreaElement,
  init: Readonly<{ key: string; shiftKey?: boolean; isComposing?: boolean }>,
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
    box: asDom<HTMLElement>(document.querySelector<HTMLElement>("textarea")),
    options: asDom<HTMLElement>(
      document.querySelector<HTMLElement>(".chat-options-toggle"),
    ),
    send: asDom<HTMLElement>(
      document.querySelector<HTMLElement>(".send-button span"),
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
