// Key rules for the two chat message boxes, Family Chat and the Codex chat (ADR 005, decision 1, revised 2026-11-13).
//
// The visitor's primary pointer decides what Enter does. A touch primary pointer makes Enter a new line and Shift+Enter
// a send. A fine primary pointer (mouse, trackpad, or a laptop keyboard) makes Enter a send and Shift+Enter a new line.
// The screen width never decides. A key press that confirms an IME composition never sends. The Send button stays on
// every device. Both rooms read the same rule, so they cannot drift apart.

import { isElement } from "./conversation_drawer.js";

/**
 * @typedef {{key: string, shiftKey?: boolean, isComposing?: boolean, keyCode?: number}} KeyPress
 * @typedef {"send" | "newline" | "ignore"} KeyIntent
 */

/** The `keyCode` a browser reports for a key press an input method is still processing. */
const IME_PROCESSING_KEY_CODE = 229;
/** The root font size the `rem` lengths are written against. */
const ROOT_FONT_SIZE_PX = 16;
/** A viewport-height unit is this fraction of the window's height. */
const PERCENT = 100;

/**
 * Whether the visitor's primary pointer is a touch pointer (`pointer: coarse`). An iPad or a phone with a Bluetooth
 * keyboard counts as touch; a touchscreen laptop whose primary pointer is fine counts as desktop.
 * @param {Window | typeof globalThis} [view]
 * @returns {boolean}
 */
export function isTouchPointer(view = globalThis) {
  if (typeof view.matchMedia !== "function") {
    return false;
  }
  return view.matchMedia("(pointer: coarse)").matches;
}

/**
 * What a key press asks the message box to do, given the visitor's primary pointer.
 * @param {KeyPress} press
 * @param {boolean} [touch] - true when the primary pointer is a touch pointer
 * @returns {KeyIntent}
 */
export function keyIntent(
  { key, shiftKey = false, isComposing = false, keyCode = 0 },
  touch = false,
) {
  // Enter that confirms a composition belongs to the input method, not to the message. Safari reports that Enter with
  // keyCode 229 and isComposing false, so both signals are checked.
  if (isComposing || keyCode === IME_PROCESSING_KEY_CODE || key !== "Enter") {
    return "ignore";
  }
  const sends = touch ? shiftKey : !shiftKey;
  return sends ? "send" : "newline";
}

/**
 * Runs the send for one key press in a message box, in both rooms. A send press stops the browser's newline and runs
 * `send` once. A held key repeats its keydown, so a repeat stops the newline and runs nothing more.
 * @param {KeyPress & {repeat?: boolean, preventDefault: () => void}} press
 * @param {boolean} touch - true when the primary pointer is a touch pointer
 * @param {() => void} send
 * @returns {boolean} true when the press was a send key
 */
export function sendOnKey(press, touch, send) {
  if (keyIntent(press, touch) !== "send") {
    return false;
  }
  // The send key must not add a line to the draft it sends.
  press.preventDefault();
  if (!press.repeat) {
    send();
  }
  return true;
}

/**
 * Sends a Codex draft through the form's own submit path, so LiveView's `phx-submit` runs. A blank draft is not sent
 * unless photos are attached. A read-only box (Codex is replying) keeps keyboard focus but never sends, so a reply in progress cannot be sent twice.
 * @param {KeyboardEvent} event
 * @param {HTMLTextAreaElement} textarea
 * @param {boolean} [touch] - true when the primary pointer is a touch pointer
 * @returns {void}
 */
export function handleComposerKey(event, textarea, touch = false) {
  sendOnKey(event, touch, () => {
    if (textarea.disabled || textarea.readOnly) {
      return;
    }
    // A photo sends with an empty message: the box says so with data-has-attachments.
    if (
      textarea.value.trim() === "" &&
      textarea.dataset["hasAttachments"] !== "true"
    ) {
      return;
    }
    textarea.form?.requestSubmit();
  });
}

/** @param {Event} press */
function keepFocusOnSendPressEvent(press) {
  // Duck-typed (`isElement`): the page may belong to another window, where `instanceof` fails.
  const origin = press.target;
  if (!isElement(origin)) {
    return;
  }
  if (
    origin.closest(".composer-send, #chat-composer-form .send-button") === null
  ) {
    return;
  }
  press.preventDefault();
}

/**
 * Keeps keyboard focus in the Codex message box when a pointer or mouse press lands on its Send button. A browser moves
 * focus to a button it presses, and a button that turns disabled while it holds focus drops focus to the page, so on a
 * phone the on-screen keyboard closed after every tap. Cancelling the press's default keeps focus where it was. The
 * press still clicks the button, so the form still submits. Family Chat does the same (family_chat/mount_browser_composer.js).
 * @param {Window | typeof globalThis | Document | HTMLElement} target
 */
export function keepFocusOnSendPress(target) {
  target.addEventListener("pointerdown", keepFocusOnSendPressEvent);
  target.addEventListener("mousedown", keepFocusOnSendPressEvent);
}

/** The message-box roles both rooms use: the Codex box and the Family Chat box. */
export const COMPOSER_TEXTAREA_ROLES = new Set([
  "chat-composer",
  "family-chat-message-input",
]);

/** @type {WeakSet<Event>} presses already handled by one composer install */
const handledKeyPresses = new WeakSet();

/**
 * The height a composer needs for its content, and whether the content scrolls past the cap.
 * @param {{scrollHeight: number, borderPx: number, capPx: number}} measure
 *   `scrollHeight` is the content and padding; `borderPx` is the textarea's own border; `capPx` is the most it may be.
 * @returns {{heightPx: number, scrolls: boolean}}
 */
export function composerHeightFor({ scrollHeight, borderPx, capPx }) {
  const wanted = scrollHeight + borderPx;
  return { heightPx: Math.min(wanted, capPx), scrolls: wanted > capPx };
}

/**
 * A CSS length in pixels, for the units the composer's cap is written in: `px`, `rem`, `min()` and `max()` of those,
 * and the window-height units `vh`, `svh` and `dvh` (resolved against `viewportHeightPx`). Any other value is NaN, so
 * the caller applies no cap rather than a wrong one.
 * @param {string} value
 * @param {number} [viewportHeightPx] - the window's height in CSS pixels, for the viewport-height units
 * @returns {number}
 */
export function lengthToPx(value, viewportHeightPx = Number.NaN) {
  const trimmed = value.trim();
  const fn = /^(?<name>min|max)\((?<args>.*)\)$/u.exec(trimmed);
  if (fn) {
    const parts = (fn.groups?.["args"] ?? "")
      .split(",")
      .map((part) => lengthToPx(part, viewportHeightPx));
    if (parts.some((part) => Number.isNaN(part))) {
      return Number.NaN;
    }
    return fn.groups?.["name"] === "min"
      ? Math.min(...parts)
      : Math.max(...parts);
  }
  const match = /^(?<amount>-?\d*\.?\d+)(?<unit>px|rem|vh|svh|dvh)$/u.exec(
    trimmed,
  );
  if (!match) {
    return Number.NaN;
  }
  const amount = Number(match.groups?.["amount"]);
  const unit = match.groups?.["unit"];
  if (unit === "rem") {
    return amount * ROOT_FONT_SIZE_PX;
  }
  if (unit === "px") {
    return amount;
  }
  return (amount / PERCENT) * viewportHeightPx;
}

/**
 * Sets a composer textarea to the height its draft needs, up to its styled
 * cap. The height resets to `auto` first, so the box can shrink again after
 * a send clears the draft. A box whose stylesheet already grows it
 * (`field-sizing: content`, the Codex box) is left to the stylesheet.
 * @param {HTMLElement} textarea
 */
export function fitComposerInput(textarea) {
  const view = textarea.ownerDocument.defaultView;
  const style = view ? view.getComputedStyle(textarea) : null;
  if (style?.fieldSizing === "content") {
    return;
  }
  textarea.style.height = "auto";
  const borderPx = textarea.offsetHeight - textarea.clientHeight;
  const cap = lengthToPx(
    style?.maxHeight ?? "",
    view?.innerHeight ?? Number.NaN,
  );
  const { heightPx, scrolls } = composerHeightFor({
    borderPx,
    capPx: Number.isNaN(cap) ? Number.POSITIVE_INFINITY : cap,
    scrollHeight: textarea.scrollHeight,
  });
  textarea.style.height = `${heightPx}px`;
  textarea.style.overflowY = scrolls ? "auto" : "hidden";
}

/**
 * Whether an event target is a composer message box. Duck-typed (`isElement`): the page may belong to another window,
 * where `instanceof` fails.
 * @param {EventTarget | null} target
 * @returns {target is HTMLTextAreaElement}
 */
function isComposerTextarea(target) {
  return (
    isElement(target) &&
    target.tagName === "TEXTAREA" &&
    COMPOSER_TEXTAREA_ROLES.has(target.dataset["role"] ?? "")
  );
}

/**
 * Whether an event is a key press, which every `keydown` a browser sends is.
 * @param {Event} event
 * @returns {event is KeyboardEvent}
 */
function isKeyPress(event) {
  return "key" in event;
}

/**
 * Listens for key presses in every composer message box on the page (both
 * rooms' roles) and keeps each box fitted to its draft. The pointer is read
 * at each key press, so a visitor who connects or disconnects a keyboard
 * gets the new rule without a reload. A press bubbling through two installs
 * (the page-wide one and a room's own form) sends once.
 * @param {Window | HTMLElement | Document} target
 * @param {Window | typeof globalThis} [view] - the window whose primary pointer decides the rule
 */
export function installComposerKeys(target, view = globalThis) {
  target.addEventListener("keydown", (event) => {
    if (handledKeyPresses.has(event)) {
      return;
    }
    const textarea = event.target;
    if (!isComposerTextarea(textarea) || !isKeyPress(event)) {
      return;
    }
    handledKeyPresses.add(event);
    handleComposerKey(event, textarea, isTouchPointer(view));
  });
  target.addEventListener("input", (event) => {
    const textarea = event.target;
    if (!isComposerTextarea(textarea)) {
      return;
    }
    fitComposerInput(textarea);
  });
}
