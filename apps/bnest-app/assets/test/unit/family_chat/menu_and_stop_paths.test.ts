// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for paths that change nothing: closing a menu that is already closed, syncing the manual
// actions of a failed row that already has them, and a key that does not move the history's roving stop.

import { describe, expect, it } from "vitest";
import { createMenuState } from "../../../js/family_chat/message_actions.js";
import { syncManualActions } from "../../../js/family_chat/message_manual_render.js";
import { STATUS } from "../../../js/family_chat/outbox_namespace.js";
import { createRovingFocus } from "../../../js/family_chat/roving_focus.js";

describe("paths that change nothing", () => {
  it("tells no listener when a closed menu is closed again", () => {
    const menu = createMenuState();
    let changes = 0;
    menu.onChange(() => {
      changes += 1;
    });

    menu.close();

    expect(changes).toBe(0);
  });
  it("adds no second set of manual actions to a failed row", () => {
    const row = document.createElement("li");

    syncManualActions(row, STATUS.FAILED);
    syncManualActions(row, STATUS.FAILED);

    expect(
      row.querySelectorAll('[data-role="family-chat-message-manual"]'),
    ).toHaveLength(1);
  });
  it("keeps the roving stop where it is for a key that does not move it", () => {
    document.body.innerHTML =
      '<ol><li data-role="family-chat-message" data-message-id="1"></li><li data-role="family-chat-message" data-message-id="2"></li></ol>';
    const list = document.querySelector("ol");
    if (!list) {
      throw new TypeError("no list");
    }
    const roving = createRovingFocus(list);
    roving.refresh();

    roving.move("Tab");

    expect(roving.current()?.dataset["messageId"]).toBe("2");
    roving.disconnect();
  });
});
