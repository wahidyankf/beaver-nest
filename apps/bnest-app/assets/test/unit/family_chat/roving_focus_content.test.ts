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
import { drawnFigure } from "../../../js/diagrams/diagram_figure.js";
import { must } from "../../support/boundary";
import { linkedList, messageById, overflow } from "./roving_focus_support";

// List sizes: a few messages, a handful, and many.
const FEW_MESSAGES = 3;
const HANDFUL = 5;
const MANY_MESSAGES = 50;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("rovingInvariantHolds for message content: the stop", () => {
  it("holds for the stop with a link, an overflowing table, and a drawn diagram", () => {
    const list = linkedList(FEW_MESSAGES);
    const roving = createRovingFocus(list);
    roving.refresh();
    const stop = messageById(list, "1002");
    const body = must(
      stop.querySelector('[data-role="family-chat-message-body"]'),
      "stop.querySelector('[data-role=\"family-chat-message-body\"]')",
    );
    body.insertAdjacentHTML(
      "beforeend",
      "<table><tr><td>Rice</td></tr></table>",
    );
    roving.refresh();
    overflow(
      must(
        stop.querySelector<HTMLElement>("table"),
        'stop.querySelector<HTMLElement>("table")',
      ),
    );
    roving.refresh();
    body.append(
      drawnFigure({
        focusable: false,
        image: {
          height: 100,
          src: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E",
          width: 200,
        },
        kind: "Flowchart",
        source: "flowchart TD",
      }),
    );
    roving.refresh();

    expect(rovingInvariantHolds(list)).toBe(true);
  });
});

describe("rovingInvariantHolds for message content: failures", () => {
  it("fails when a link in a message that is not the stop is reachable by Tab", () => {
    const list = linkedList(FEW_MESSAGES);
    createRovingFocus(list).refresh();
    must(
      messageById(list, "1000").querySelector<HTMLElement>("a[href]"),
      'messageById(list, "1000").querySelector<HTMLElement>("a[href]")',
    ).tabIndex = 0;

    expect(rovingInvariantHolds(list)).toBe(false);
  });
  it("fails when a control that is not message content is reachable inside the stop", () => {
    const list = linkedList(FEW_MESSAGES);
    createRovingFocus(list).refresh();
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    must(
      messageById(list, "1002").querySelector(
        '[data-role="family-chat-message-body"]',
      ),
      'messageById(list, "1002")\n      .querySelector(\'[data-role="family-chat-message-body"]\')',
    ).append(checkbox);

    expect(rovingInvariantHolds(list)).toBe(false);
  });
});

describe("createRovingFocus raises only the stop's content: the stop", () => {
  it("leaves one link reachable among fifty messages that each carry one", () => {
    const list = linkedList(MANY_MESSAGES);
    createRovingFocus(list).refresh();

    const reachable = [...list.querySelectorAll<HTMLElement>("a[href]")].filter(
      (link) => link.tabIndex >= 0,
    );
    expect(reachable).toHaveLength(1);
    expect(
      reachable[0]?.closest<HTMLElement>("[data-message-id]")?.dataset[
        "messageId"
      ],
    ).toBe("1049");
    expect(rovingInvariantHolds(list)).toBe(true);
  });
  it("moves the raised content with the stop on arrow keys", () => {
    const list = linkedList(HANDFUL);
    const roving = createRovingFocus(list);
    roving.refresh();

    roving.move("ArrowUp");

    expect(
      must(
        messageById(list, "1004").querySelector<HTMLElement>("a[href]"),
        'messageById(list, "1004").querySelector<HTMLElement>("a[href]")',
      ).tabIndex,
    ).toBe(-1);
    expect(
      must(
        messageById(list, "1003").querySelector<HTMLElement>("a[href]"),
        'messageById(list, "1003").querySelector<HTMLElement>("a[href]")',
      ).tabIndex,
    ).toBe(0);
    expect(rovingInvariantHolds(list)).toBe(true);
  });
});
