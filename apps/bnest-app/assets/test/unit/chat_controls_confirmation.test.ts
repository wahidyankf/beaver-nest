// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/chat_controls.js` (ADR 005, decisions 2 to 4): the options panel, the Clear chat
// confirmation and its focus, Escape, and the raw or rendered view of a visitor message. The listeners are delegated on
// the document, so they are installed once and each test rebuilds only the page markup.

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  installChatControlsOnce,
  PANEL_PAGE,
  click,
  el,
  openConfirmation,
  tapOutside,
} from "./chat_controls_support";

beforeAll(() => {
  installChatControlsOnce();
});

describe("the Clear chat confirmation follows the options panel: closing", () => {
  beforeEach(() => {
    document.body.innerHTML = PANEL_PAGE;
  });
  it("a tap outside the panel closes the panel and the confirmation together", () => {
    openConfirmation();
    tapOutside();

    expect(el("[data-role='chat-options']").classList.contains("is-open")).toBe(
      false,
    );
    expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
  });
  it("the toggle closing the panel also closes the confirmation", () => {
    openConfirmation();
    click("[data-role='chat-options-toggle']");

    expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
  });
  it("reopening the panel shows no stale confirmation", () => {
    openConfirmation();
    tapOutside();
    click("[data-role='chat-options-toggle']");

    expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
  });
  it("Escape closes an open confirmation even when focus is outside its group", () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      "<button type='button' data-role='outside'>Outside</button>",
    );
    const outside = el("[data-role='outside']");
    outside.focus();
    // Focus leaving the group closes the confirmation first (see the focusout test below). This checks the keyboard
    // fallback for a confirmation that is still open while focus sits elsewhere.
    el("[data-role='clear-chat-confirm']").hidden = false;
    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    outside.dispatchEvent(escape);

    expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
    expect(escape.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(outside);
  });
});

describe("the Clear chat confirmation follows the options panel: focus", () => {
  beforeEach(() => {
    document.body.innerHTML = PANEL_PAGE;
  });
  it("focus leaving the confirmation group closes it without moving focus", () => {
    openConfirmation();
    document.body.insertAdjacentHTML(
      "beforeend",
      "<button type='button' data-role='outside'>Outside</button>",
    );
    const outside = el("[data-role='outside']");
    outside.focus();
    el("[data-role='clear-chat-cancel']").dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: outside }),
    );

    expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
    expect(document.activeElement).toBe(outside);
  });
  it("focus moving between the confirmation's own buttons keeps it open", () => {
    openConfirmation();
    el("[data-role='clear-chat-cancel']").dispatchEvent(
      new FocusEvent("focusout", {
        bubbles: true,
        relatedTarget: el("[data-role='clear-chat-yes']"),
      }),
    );

    expect(el("[data-role='clear-chat-confirm']").hidden).toBe(false);
  });
});

describe("the Clear chat confirmation follows the options panel: presses", () => {
  beforeEach(() => {
    document.body.innerHTML = PANEL_PAGE;
  });
  it("a press that starts on Yes keeps the confirmation open when the browser releases focus", () => {
    openConfirmation();
    const yes = el("[data-role='clear-chat-yes']");
    // Safari does not focus a button on click, so the focusout of this press has no new target.
    yes.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    el("[data-role='clear-chat-cancel']").dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
    );

    expect(el("[data-role='clear-chat-confirm']").hidden).toBe(false);
    yes.dispatchEvent(new Event("pointerup", { bubbles: true }));
  });
  it("a press that starts outside the group still closes the confirmation when focus is released", () => {
    openConfirmation();
    document.body.insertAdjacentHTML(
      "beforeend",
      "<p data-role='conversation'>Conversation</p>",
    );
    el("[data-role='conversation']").dispatchEvent(
      new Event("pointerdown", { bubbles: true }),
    );
    el("[data-role='clear-chat-cancel']").dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, relatedTarget: null }),
    );

    expect(el("[data-role='clear-chat-confirm']").hidden).toBe(true);
    el("[data-role='conversation']").dispatchEvent(
      new Event("pointerup", { bubbles: true }),
    );
  });
});
