// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/family_chat/roving_focus.js`: the
// history's one tab group (the stop message and its reachable content) and
// the arrow-key movement that carries it. ADR 003, Decision 6 owns these rules.
//
// This file asks for a real DOM because the contract *is* a DOM contract:
// "exactly one `tabindex="0"` among the message items" is not a statement
// about data, and checking it against a hand-built stand-in would prove
// only that the stand-in agrees with itself. Where focus actually lands
// when the browser applies these attributes is FE_E2E's.

import { beforeEach, describe, expect, it, afterEach, vi } from "vitest";
import {
  createRovingFocus,
  rovingInvariantHolds,
} from "../../../js/family_chat/roving_focus.js";
import { messageNode } from "../../../js/family_chat/message_render.js";
import { must } from "../../support/boundary";
import { renderList, stopId, tabIndexes } from "./roving_focus_support";

// List sizes: a short list, and a long one with more arrow presses than messages.
const SHORT_LIST = 3;
const LONG_LIST = 50;
const MORE_PRESSES_THAN_MESSAGES = 100;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("rovingInvariantHolds: passing shapes", () => {
  it("holds when exactly one item is the tab stop and the rest are skipped", () => {
    const list = renderList(SHORT_LIST);
    createRovingFocus(list).refresh();

    expect(rovingInvariantHolds(list)).toBe(true);
  });
  it("still holds when that control opts out of the tab order", () => {
    const list = renderList(SHORT_LIST);
    createRovingFocus(list).refresh();
    const inner = document.createElement("button");
    inner.type = "button";
    inner.tabIndex = -1;
    must(
      list.querySelector('[data-role="family-chat-message"]'),
      "list.querySelector('[data-role=\"family-chat-message\"]')",
    ).append(inner);

    expect(rovingInvariantHolds(list)).toBe(true);
  });
  it("holds vacuously for an empty history: there is nothing to reach", () => {
    expect(rovingInvariantHolds(renderList(0))).toBe(true);
  });
});

describe("rovingInvariantHolds: failing shapes", () => {
  it("fails when a control inside a message is reachable by Tab", () => {
    // How the quote card first got in: a `<button>` with no `tabindex` is
    // tabbable by default, so one stop per reply appears *inside* the list
    // while every list item still reads correctly. A real browser found it;
    // the invariant is now the thing that would.
    const list = renderList(SHORT_LIST);
    createRovingFocus(list).refresh();
    expect(rovingInvariantHolds(list)).toBe(true);

    const inner = document.createElement("button");
    inner.type = "button";
    must(
      list.querySelector('[data-role="family-chat-message"]'),
      "list.querySelector('[data-role=\"family-chat-message\"]')",
    ).append(inner);

    expect(rovingInvariantHolds(list)).toBe(false);
  });
  it("fails when no item is reachable -- the history would be unreachable by Tab", () => {
    const list = renderList(SHORT_LIST);
    createRovingFocus(list).refresh();
    must(
      list.querySelector<HTMLElement>('[tabindex="0"]'),
      "list.querySelector<HTMLElement>('[tabindex=\"0\"]')",
    ).tabIndex = -1;

    expect(rovingInvariantHolds(list)).toBe(false);
  });
  it("fails when two items are reachable -- Tab would stop in the history twice", () => {
    const list = renderList(SHORT_LIST);
    createRovingFocus(list).refresh();
    const items = list.querySelectorAll<HTMLElement>(
      '[data-role="family-chat-message"]',
    );
    must(items[0], "items[0]").tabIndex = 0;
    must(items[1], "items[1]").tabIndex = 0;

    expect(rovingInvariantHolds(list)).toBe(false);
  });
});

describe("createRovingFocus: the stop and arrows", () => {
  let list: HTMLElement;
  beforeEach(() => {
    list = renderList(LONG_LIST);
    document.body.replaceChildren(list);
  });
  it("puts the single stop on the newest message on first render", () => {
    createRovingFocus(list).refresh();

    expect(tabIndexes(list).filter((value) => value === 0)).toHaveLength(1);
    expect(stopId(list)).toBe("1049");
  });
  it("moves the stop up and down with the arrow keys", () => {
    const roving = createRovingFocus(list);
    roving.refresh();

    roving.move("ArrowUp");
    expect(stopId(list)).toBe("1048");

    roving.move("ArrowUp");
    expect(stopId(list)).toBe("1047");

    roving.move("ArrowDown");
    expect(stopId(list)).toBe("1048");
  });
  it("never leaves the list at either end", () => {
    const roving = createRovingFocus(list);
    roving.refresh();

    for (let step = 0; step < MORE_PRESSES_THAN_MESSAGES; step += 1) {
      roving.move("ArrowUp");
    }
    expect(stopId(list)).toBe("1000");
    expect(rovingInvariantHolds(list)).toBe(true);

    for (let step = 0; step < MORE_PRESSES_THAN_MESSAGES; step += 1) {
      roving.move("ArrowDown");
    }
    expect(stopId(list)).toBe("1049");
    expect(rovingInvariantHolds(list)).toBe(true);
  });
});

describe("createRovingFocus: edges, jumps and reading the stop", () => {
  let list: HTMLElement;
  beforeEach(() => {
    list = renderList(LONG_LIST);
    document.body.replaceChildren(list);
  });
  it("jumps to the oldest loaded and the newest with Home and End", () => {
    const roving = createRovingFocus(list);
    roving.refresh();

    roving.move("Home");
    expect(stopId(list)).toBe("1000");

    roving.move("End");
    expect(stopId(list)).toBe("1049");
  });
  it("keeps exactly one stop through every movement", () => {
    const roving = createRovingFocus(list);
    roving.refresh();

    for (const key of ["ArrowUp", "ArrowUp", "Home", "ArrowDown", "End"]) {
      roving.move(key);
      expect(rovingInvariantHolds(list)).toBe(true);
    }
  });
  it("moves the stop to a jump target, so a reader lands on it rather than past it", () => {
    const roving = createRovingFocus(list);
    roving.refresh();

    roving.moveTo("1020");

    expect(stopId(list)).toBe("1020");
    expect(rovingInvariantHolds(list)).toBe(true);
  });
  it("reads the stop back, so the menu knows which message Enter acts on", () => {
    const roving = createRovingFocus(list);
    roving.refresh();
    roving.move("ArrowUp");

    expect(roving.current()?.dataset["messageId"]).toBe("1048");
  });
});

describe("createRovingFocus: newer arrivals and a missing stop", () => {
  let list: HTMLElement;
  beforeEach(() => {
    list = renderList(LONG_LIST);
    document.body.replaceChildren(list);
  });
  it("keeps the stop where the reader left it when newer messages arrive", () => {
    const roving = createRovingFocus(list);
    roving.refresh();
    roving.move("ArrowUp");
    roving.move("ArrowUp");

    list.append(
      messageNode(
        { body: "Later", id: "2000", senderDisplayName: "Bunda" },
        { pending: false },
      ),
    );
    roving.refresh();

    // Moving the stop to an arrival the reader has not reached would drag a
    // screen reader away from what they were reading.
    expect(stopId(list)).toBe("1047");
    expect(rovingInvariantHolds(list)).toBe(true);
  });
  it("falls back to the newest message when the stop's message is gone", () => {
    const roving = createRovingFocus(list);
    roving.refresh();
    roving.move("Home");

    must(
      list.querySelector('[data-message-id="1000"]'),
      "list.querySelector('[data-message-id=\"1000\"]')",
    ).remove();
    roving.refresh();

    expect(stopId(list)).toBe("1049");
    expect(rovingInvariantHolds(list)).toBe(true);
  });
});
