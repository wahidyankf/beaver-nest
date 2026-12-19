// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for presses `wireMessageActions` (`js/family_chat/mount_browser_actions.js`) leaves
// alone: a long press or right click outside any message, a click whose target is not an element, and a click in the
// menu host when no menu was opened. The room is the shared action-menu harness.

import { beforeEach, describe, expect, it } from "vitest";
import { build, menuIsOpen } from "../../support/message_actions_harness";
import type { Harness } from "../../support/message_actions_harness";

describe("message actions: presses outside a message", () => {
  let harness: Harness;
  beforeEach(() => {
    harness = build();
  });
  it("keeps the browser's own menu for a right click outside any message", () => {
    const press = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });

    harness.list.dispatchEvent(press);

    expect(press.defaultPrevented).toBe(false);
    expect(menuIsOpen(harness.host)).toBe(false);
  });
  it("opens no menu for a click whose target is not an element", () => {
    const text = document.createTextNode("text");
    harness.list.append(text);

    text.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(menuIsOpen(harness.host)).toBe(false);
  });
  it("moves focus nowhere for a click in the menu host when no menu was opened", () => {
    const before = document.activeElement;

    harness.host.click();

    expect(document.activeElement).toBe(before);
  });
});
