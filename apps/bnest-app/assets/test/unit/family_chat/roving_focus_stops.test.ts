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
import { createRovingFocus } from "../../../js/family_chat/roving_focus.js";
import { drawnFigure } from "../../../js/diagrams/diagram_figure.js";
import { must } from "../../support/boundary";
import {
  linkedList,
  messageById,
  overflow,
  settle,
} from "./roving_focus_support";

// List sizes: a pair of messages, and a handful.
const PAIR = 2;
const HANDFUL = 5;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createRovingFocus raises only the stop's content: moving", () => {
  it("moves the raised content with moveTo, which a quote jump uses", () => {
    const list = linkedList(HANDFUL);
    const roving = createRovingFocus(list);
    roving.refresh();

    roving.moveTo("1001");

    expect(
      must(
        messageById(list, "1001").querySelector<HTMLElement>("a[href]"),
        'messageById(list, "1001").querySelector<HTMLElement>("a[href]")',
      ).tabIndex,
    ).toBe(0);
    expect(
      must(
        messageById(list, "1004").querySelector<HTMLElement>("a[href]"),
        'messageById(list, "1004").querySelector<HTMLElement>("a[href]")',
      ).tabIndex,
    ).toBe(-1);
  });
  it("re-measures a wide table when focus lands in the list, so a resize is picked up", () => {
    const list = linkedList(PAIR);
    const roving = createRovingFocus(list);
    roving.refresh();
    const stop = messageById(list, "1001");
    must(
      stop.querySelector('[data-role="family-chat-message-body"]'),
      "stop\n      .querySelector('[data-role=\"family-chat-message-body\"]')",
    ).insertAdjacentHTML("beforeend", "<table><tr><td>Rice</td></tr></table>");
    const table = must(
      stop.querySelector<HTMLElement>("table"),
      'stop.querySelector<HTMLElement>("table")',
    );
    roving.refresh();
    expect(table.tabIndex).toBe(-1);

    overflow(table);
    table.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

    expect(table.tabIndex).toBe(0);
  });
});

describe("createRovingFocus raises only the stop's content: measuring", () => {
  it("re-measures a code block when its diagram source opens, since an opened source can overflow", () => {
    const list = linkedList(PAIR);
    const roving = createRovingFocus(list);
    roving.refresh();
    const stop = messageById(list, "1001");
    must(
      stop.querySelector('[data-role="family-chat-message-body"]'),
      "stop\n      .querySelector('[data-role=\"family-chat-message-body\"]')",
    ).insertAdjacentHTML(
      "beforeend",
      '<details class="bnest-diagram-source"><summary>Diagram source</summary><pre><code>flowchart</code></pre></details>',
    );
    roving.refresh();
    const details = must(
      stop.querySelector<HTMLDetailsElement>("details"),
      'stop.querySelector<HTMLDetailsElement>("details")',
    );
    const code = must(
      stop.querySelector<HTMLElement>("pre"),
      'stop.querySelector<HTMLElement>("pre")',
    );
    expect(code.tabIndex).toBe(-1);

    overflow(code);
    details.open = true;
    details.dispatchEvent(new Event("toggle"));

    expect(code.tabIndex).toBe(0);
  });
});

describe("createRovingFocus raises only the stop's content: drawn diagrams", () => {
  it("picks up a diagram drawn into the stop after the list was rendered", async () => {
    const list = linkedList(PAIR);
    const roving = createRovingFocus(list);
    roving.refresh();
    const stop = messageById(list, "1001");
    const figure = drawnFigure({
      focusable: false,
      image: {
        height: 200,
        src: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E",
        width: 500,
      },
      kind: "Flowchart",
      source: "flowchart TD",
    });
    const canvas = must(
      figure.querySelector<HTMLElement>(".bnest-diagram-canvas"),
      'figure.querySelector<HTMLElement>(".bnest-diagram-canvas")',
    );
    overflow(canvas);

    must(
      stop.querySelector('[data-role="family-chat-message-body"]'),
      "stop\n      .querySelector('[data-role=\"family-chat-message-body\"]')",
    ).append(figure);
    await settle();

    expect(canvas.tabIndex).toBe(0);
  });
});

describe("createRovingFocus raises only the stop's content: observing", () => {
  it("stops observing the list after disconnect, so a later drawing is not picked up", async () => {
    const list = linkedList(PAIR);
    const roving = createRovingFocus(list);
    roving.refresh();
    roving.disconnect();
    const stop = messageById(list, "1001");
    const figure = drawnFigure({
      focusable: false,
      image: {
        height: 200,
        src: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E",
        width: 500,
      },
      kind: "Flowchart",
      source: "flowchart TD",
    });
    const canvas = must(
      figure.querySelector<HTMLElement>(".bnest-diagram-canvas"),
      'figure.querySelector<HTMLElement>(".bnest-diagram-canvas")',
    );
    overflow(canvas);
    must(
      stop.querySelector('[data-role="family-chat-message-body"]'),
      "stop\n      .querySelector('[data-role=\"family-chat-message-body\"]')",
    ).append(figure);
    await settle();

    expect(canvas.tabIndex).toBe(-1);
  });
});
