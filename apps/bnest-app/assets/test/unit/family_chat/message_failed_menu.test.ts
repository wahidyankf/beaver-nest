// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the action menu of a message that stopped at "Couldn't send": Retry sends it again,
// and Discard asks first, then removes the message and announces it. The menu is the one `wireMessageActions` renders.

import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  DISCARD_LABEL,
  RETRY_LABEL,
} from "../../../js/family_chat/message_actions.js";
import { DISCARDED_ANNOUNCEMENT } from "../../../js/family_chat/mount_browser_composer.js";
import {
  build,
  type Harness,
  keyDown,
} from "../../support/message_actions_harness";
import { must } from "../../support/boundary";

// happy-dom has no window.confirm, so the menu's confirmation is answered by a double for each test.
const savedConfirm = Object.getOwnPropertyDescriptor(window, "confirm");
function answerConfirm(answer: boolean): ReturnType<typeof vi.fn> {
  const confirm = vi.fn<(message?: string) => boolean>(() => answer);
  window.confirm = confirm;
  return confirm;
}
function restoreConfirm(): void {
  if (savedConfirm) Object.defineProperty(window, "confirm", savedConfirm);
  else Reflect.deleteProperty(window, "confirm");
}

describe("the action menu on a message that couldn't send", () => {
  let harness: Harness;
  beforeEach(() => {
    harness = build();
  });
  function menuItem(label: string): HTMLElement {
    openMenu();
    return must(
      harness.host.querySelector<HTMLElement>(`[data-action="${label}"]`),
      `the menu offers ${label}`,
    );
  }
  function openMenu(): void {
    keyDown(harness.messageOf("3"), "Enter");
  }
  it("sends the failed message again from Retry", () => {
    menuItem(RETRY_LABEL).click();

    expect(harness.outbox.retry).toHaveBeenCalledWith("3");
    expect(harness.outbox.discard).not.toHaveBeenCalled();
  });
  it("keeps the message when the member cancels Discard", () => {
    const confirm = answerConfirm(false);
    try {
      menuItem(DISCARD_LABEL).click();

      expect(confirm).toHaveBeenCalledOnce();
      expect(harness.outbox.discard).not.toHaveBeenCalled();
    } finally {
      restoreConfirm();
    }
  });
  it("discards the message once the member confirms, and announces it", () => {
    answerConfirm(true);
    try {
      menuItem(DISCARD_LABEL).click();

      expect(harness.outbox.discard).toHaveBeenCalledWith("3");
      expect(harness.store.removePending).toHaveBeenCalledWith("3");
      expect(harness.liveRegion.textContent).toBe(DISCARDED_ANNOUNCEMENT);
    } finally {
      restoreConfirm();
    }
  });
});
