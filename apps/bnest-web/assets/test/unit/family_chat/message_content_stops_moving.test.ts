// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/family_chat/message_content_stops.js`: which content of a Family Chat message
// is a tab stop, and only for the one message the history's stop is on (ADR 003, Decision 6, rules 2, 3, 5 and 7).
// Each test states one row of that rule and asserts on the attributes a browser would act on.
//
// happy-dom has no layout, so a scroll region's overflow is declared on the element (`scrollWidth` and `clientWidth`)
// the way a browser would measure it. The Playwright adapter measures real overflow.

import { describe, expect, it } from "vitest";
import { syncContentStops } from "../../../js/family_chat/message_content_stops.js";
import { drawnFigure } from "../../../js/diagrams/diagram_figure.js";
import { must } from "../../support/boundary";
import {
  BODY_OPEN,
  LINK_TABLE_CODE_HTML,
  itemsOf,
  listOf,
  messageWith,
  overflow,
  within,
} from "./message_content_stops_support";

function stopWithSource(): {
  stop: HTMLElement;
  list: HTMLElement;
  pre: HTMLElement;
} {
  const stop = messageWith("3", `${BODY_OPEN}<p>plain</p></div>`);
  const list = listOf(stop);
  const figure = drawnFigure({
    focusable: false,
    image: {
      height: 200,
      src: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E",
      width: 500,
    },
    kind: "Flowchart",
    source: "flowchart TD\n  A[Pick up] --> B[Dinner]",
  });
  within(stop, '[data-role="family-chat-message-body"]').append(figure);
  const pre = must(
    figure.querySelector<HTMLElement>(".bnest-diagram-source pre"),
    'figure.querySelector<HTMLElement>(".bnest-diagram-source pre")',
  );
  return { list, pre, stop };
}

describe("syncContentStops: moving the stop: lowering and naming", () => {
  it("lowers the old stop's content when the stop moves to another message", () => {
    const first = messageWith("2", LINK_TABLE_CODE_HTML);
    const second = messageWith(
      "3",
      `${BODY_OPEN}<p><a href="https://example.test/x">x</a></p></div>`,
    );
    const list = listOf(first, second);
    overflow(within(first, "table"));

    syncContentStops(itemsOf(list), first);
    expect(within(first, "table").tabIndex).toBe(0);

    syncContentStops(itemsOf(list), second);
    expect(within(first, "table").tabIndex).toBe(-1);
    expect(within(second, "a[href]").tabIndex).toBe(0);
    expect(within(first, "a[href]").tabIndex).toBe(-1);
  });
  it("removes a name it added when the region stops being the stop's", () => {
    const first = messageWith("2", LINK_TABLE_CODE_HTML);
    const second = messageWith("3", `${BODY_OPEN}<p>plain</p></div>`);
    const list = listOf(first, second);
    overflow(within(first, "pre"));

    syncContentStops(itemsOf(list), first);
    expect(within(first, "pre").getAttribute("aria-label")).toBe(
      "Code, scrollable",
    );

    syncContentStops(itemsOf(list), second);
    expect(within(first, "pre").hasAttribute("aria-label")).toBe(false);
    expect(within(first, "pre").hasAttribute("role")).toBe(false);
  });
  it("is idempotent: a second sync over the same DOM changes nothing", () => {
    const stop = messageWith("3", LINK_TABLE_CODE_HTML);
    const list = listOf(stop);
    overflow(within(stop, "table"));
    syncContentStops(itemsOf(list), stop);
    const before = list.innerHTML;

    syncContentStops(itemsOf(list), stop);

    expect(list.innerHTML).toBe(before);
  });
});

describe("syncContentStops: moving the stop: a sync that changes nothing", () => {
  it("adds and removes no node, so its own attribute changes cannot re-trigger the observer", () => {
    const stop = messageWith("3", LINK_TABLE_CODE_HTML);
    const list = listOf(stop);
    const nodesBefore = list.querySelectorAll("*").length;

    syncContentStops(itemsOf(list), stop);

    expect(list.querySelectorAll("*").length).toBe(nodesBefore);
  });
});

describe("syncContentStops: moving the stop: overflow", () => {
  it("raises a diagram canvas and its source once the picture overflows", () => {
    const stop = messageWith("3", `${BODY_OPEN}<p>plain</p></div>`);
    const list = listOf(stop);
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
    within(stop, '[data-role="family-chat-message-body"]').append(figure);
    syncContentStops(itemsOf(list), stop);
    expect(
      must(
        figure.querySelector<HTMLElement>(".bnest-diagram-canvas"),
        'figure.querySelector<HTMLElement>(".bnest-diagram-canvas")',
      ).tabIndex,
    ).toBe(-1);

    overflow(
      must(
        figure.querySelector<HTMLElement>(".bnest-diagram-canvas"),
        'figure.querySelector<HTMLElement>(".bnest-diagram-canvas")',
      ),
    );
    syncContentStops(itemsOf(list), stop);

    expect(
      must(
        figure.querySelector<HTMLElement>(".bnest-diagram-canvas"),
        'figure.querySelector<HTMLElement>(".bnest-diagram-canvas")',
      ).tabIndex,
    ).toBe(0);
    expect(
      must(
        figure.querySelector<HTMLElement>(".bnest-diagram-source > summary"),
        'figure.querySelector<HTMLElement>(".bnest-diagram-source > summary")',
      ).tabIndex,
    ).toBe(0);
  });
});

describe("syncContentStops: a diagram source that is closed", () => {
  // The source is laid out while it is closed, so a 1 px overflow there is measured. The closed source is not shown, so
  // its code block must not be a tab stop, or Tab from the source's summary lands in text the reader cannot see.

  it("keeps the closed source's code block out of the tab order, even when it overflows by a pixel", () => {
    const { stop, list, pre } = stopWithSource();
    overflow(pre);

    syncContentStops(itemsOf(list), stop);

    expect(pre.tabIndex).toBe(-1);
    expect(pre.hasAttribute("aria-label")).toBe(false);
  });

  it("raises the source's code block once the source is open and the block overflows", () => {
    const { stop, list, pre } = stopWithSource();
    overflow(pre);
    syncContentStops(itemsOf(list), stop);
    must(pre.closest("details"), 'pre.closest("details")').open = true;

    syncContentStops(itemsOf(list), stop);

    expect(pre.tabIndex).toBe(0);
    expect(pre.getAttribute("aria-label")).toBe("Code, scrollable");
  });
});
