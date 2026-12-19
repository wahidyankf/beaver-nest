// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the key handlers of `js/family_chat/mount_browser_actions.js` (ADR 003, Decision 6,
// rule 4). The handlers act only when the key's target is the message element itself. A key pressed on content inside
// the message keeps its own meaning, so Enter follows a link, arrows scroll a table, and Escape returns to the message.
//
// The handlers are wired through `wireMessageActions`, the one entry point the room calls, on a real DOM.

import { beforeEach, describe, expect, it } from "vitest";
import { must } from "../../support/boundary";
import {
  build,
  keyDown,
  menuIsOpen,
} from "../../support/message_actions_harness";
import type { Harness } from "../../support/message_actions_harness";

import { present } from "../../support/guards";

/**
 * The Retry control of the failed message, which must be on the page.
 *
 * @param {Harness} harness - The page harness that shows the failed message.
 * @returns {HTMLElement} The Retry control.
 */
function retryControlOf(harness: Harness): HTMLElement {
  return present(
    harness
      .messageOf("3")
      .querySelector<HTMLElement>('[data-role="family-chat-message-retry"]'),
    "the failed message has no Retry control",
  );
}

describe("the key handlers: Enter and Space on the message", () => {
  let harness: Harness;
  beforeEach(() => {
    harness = build();
  });
  it("does not open the action menu for Enter pressed on a link inside the message", () => {
    const link = must(
      harness.messageOf("1").querySelector<HTMLElement>("a[href]"),
      'harness.messageOf("1").querySelector<HTMLElement>("a[href]")',
    );

    const event = keyDown(link, "Enter");

    expect(menuIsOpen(harness.host)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });
  it("opens the action menu for Enter pressed on the message itself", () => {
    const event = keyDown(harness.messageOf("1"), "Enter");

    expect(menuIsOpen(harness.host)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });
  it("opens the action menu for Space pressed on the message itself", () => {
    keyDown(harness.messageOf("1"), " ");

    expect(menuIsOpen(harness.host)).toBe(true);
  });
  it("does not open the action menu for Enter on a table, and leaves the key to the browser", () => {
    const table = must(
      harness.messageOf("2").querySelector<HTMLElement>("table"),
      'harness.messageOf("2").querySelector<HTMLElement>("table")',
    );

    const event = keyDown(table, "Enter");

    expect(menuIsOpen(harness.host)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });
  it("leaves Enter on a failed message's Retry control to that control", () => {
    const retry = retryControlOf(harness);

    const event = keyDown(retry, "Enter");

    expect(menuIsOpen(harness.host)).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe("the key handlers: the arrow keys", () => {
  let harness: Harness;
  beforeEach(() => {
    harness = build();
  });
  it("moves the stop on ArrowUp pressed on the message itself", () => {
    const event = keyDown(harness.messageOf("2"), "ArrowUp");

    expect(harness.store.rovingMove).toHaveBeenCalledWith("ArrowUp");
    expect(event.defaultPrevented).toBe(true);
  });
  it("does not move the stop for an arrow key on a table, so the table can scroll", () => {
    const table = must(
      harness.messageOf("2").querySelector<HTMLElement>("table"),
      'harness.messageOf("2").querySelector<HTMLElement>("table")',
    );

    const event = keyDown(table, "ArrowRight");

    expect(harness.store.rovingMove).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
  it("does not move the stop for an arrow key on a link", () => {
    const link = must(
      harness.messageOf("1").querySelector<HTMLElement>("a[href]"),
      'harness.messageOf("1").querySelector<HTMLElement>("a[href]")',
    );

    const event = keyDown(link, "ArrowDown");

    expect(harness.store.rovingMove).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe("the key handlers: Escape", () => {
  let harness: Harness;
  beforeEach(() => {
    harness = build();
  });
  it("returns focus from a link to its message on Escape, and does nothing else", () => {
    const message = harness.messageOf("1");
    const link = must(
      message.querySelector<HTMLElement>("a[href]"),
      'message.querySelector<HTMLElement>("a[href]")',
    );
    link.focus();

    keyDown(link, "Escape");

    expect(document.activeElement).toBe(message);
    expect(menuIsOpen(harness.host)).toBe(false);
  });
  it("leaves focus where it is on Escape pressed on the message itself", () => {
    const message = harness.messageOf("2");
    message.focus();

    keyDown(message, "Escape");

    expect(document.activeElement).toBe(message);
  });
});
