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

/* oxlint-disable eslint/max-lines -- one suite covers roving focus end to end, and its fixtures are shared across the cases; splitting it would scatter them */
import { beforeEach, describe, expect, it, afterEach, vi } from "vitest";
import {
  createRovingFocus,
  rovingInvariantHolds,
} from "../../../js/family_chat/roving_focus.js";
import { messageNode } from "../../../js/family_chat/message_render.js";
import { drawnFigure } from "../../../js/diagrams/diagram_figure.js";
import { asDom, must } from "../../support/boundary";

function renderList(count: number): HTMLElement {
  const list = document.createElement("ol");
  for (let index = 0; index < count; index += 1) {
    list.append(
      messageNode(
        {
          id: String(1000 + index),
          body: `Message ${index}`,
          senderDisplayName: "Ayah",
          senderId: "u-ayah",
        },
        { pending: false, currentUserId: "u-me" },
      ),
    );
  }
  return list;
}

function tabIndexes(list: HTMLElement): number[] {
  return [...list.querySelectorAll('[data-role="family-chat-message"]')].map(
    (item) => asDom<HTMLElement>(item).tabIndex,
  );
}

function stopId(list: HTMLElement): string | undefined {
  const stop = list.querySelector<HTMLElement>(
    '[data-role="family-chat-message"][tabindex="0"]',
  );
  return stop?.dataset["messageId"];
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("rovingInvariantHolds: passing shapes", () => {
  it("holds when exactly one item is the tab stop and the rest are skipped", () => {
    const list = renderList(3);
    createRovingFocus(list).refresh();

    expect(rovingInvariantHolds(list)).toBe(true);
  });
  it("still holds when that control opts out of the tab order", () => {
    const list = renderList(3);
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
    const list = renderList(3);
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
    const list = renderList(3);
    createRovingFocus(list).refresh();
    must(
      list.querySelector<HTMLElement>('[tabindex="0"]'),
      "list.querySelector<HTMLElement>('[tabindex=\"0\"]')",
    ).tabIndex = -1;

    expect(rovingInvariantHolds(list)).toBe(false);
  });
  it("fails when two items are reachable -- Tab would stop in the history twice", () => {
    const list = renderList(3);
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
    list = renderList(50);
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

    for (let step = 0; step < 100; step += 1) roving.move("ArrowUp");
    expect(stopId(list)).toBe("1000");
    expect(rovingInvariantHolds(list)).toBe(true);

    for (let step = 0; step < 100; step += 1) roving.move("ArrowDown");
    expect(stopId(list)).toBe("1049");
    expect(rovingInvariantHolds(list)).toBe(true);
  });
});

describe("createRovingFocus: edges, jumps and reading the stop", () => {
  let list: HTMLElement;
  beforeEach(() => {
    list = renderList(50);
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
    list = renderList(50);
    document.body.replaceChildren(list);
  });
  it("keeps the stop where the reader left it when newer messages arrive", () => {
    const roving = createRovingFocus(list);
    roving.refresh();
    roving.move("ArrowUp");
    roving.move("ArrowUp");

    list.append(
      messageNode(
        { id: "2000", body: "Later", senderDisplayName: "Bunda" },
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

// The content half of the tab group (ADR 003, Decision 6). Each message carries the markup the server renders, so the
// links, tables and code blocks are the real elements a browser would stop on.

const BODY_OPEN =
  '<div phx-r class="message-content markdown-body family-chat-message-body" data-role="family-chat-message-body">';

function linkedList(count: number): HTMLElement {
  const list = document.createElement("ol");
  for (let index = 0; index < count; index += 1) {
    list.append(
      messageNode(
        {
          id: String(1000 + index),
          body: `Note ${index}`,
          bodyHtml: `${BODY_OPEN}<p>Note ${index} <a href="https://example.test/${index}">link ${index}</a></p></div>`,
          senderDisplayName: "Ayah",
          senderId: "u-ayah",
        },
        { pending: false, currentUserId: "u-me" },
      ),
    );
  }
  document.body.replaceChildren(list);
  return list;
}

function messageById(list: HTMLElement, id: string): HTMLElement {
  const item = list.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
  if (!item) throw new Error(`no message ${id}`);
  return item;
}

function overflow(element: HTMLElement): void {
  Object.defineProperty(element, "scrollWidth", {
    configurable: true,
    value: 1000,
  });
  Object.defineProperty(element, "clientWidth", {
    configurable: true,
    value: 300,
  });
}

/** Lets the coalesced MutationObserver callback run. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe("rovingInvariantHolds for message content: the stop", () => {
  it("holds for the stop with a link, an overflowing table, and a drawn diagram", () => {
    const list = linkedList(3);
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
        image: {
          src: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E",
          width: 200,
          height: 100,
        },
        kind: "Flowchart",
        source: "flowchart TD",
        focusable: false,
      }),
    );
    roving.refresh();

    expect(rovingInvariantHolds(list)).toBe(true);
  });
});

describe("rovingInvariantHolds for message content: failures", () => {
  it("fails when a link in a message that is not the stop is reachable by Tab", () => {
    const list = linkedList(3);
    createRovingFocus(list).refresh();
    must(
      messageById(list, "1000").querySelector<HTMLElement>("a[href]"),
      'messageById(list, "1000").querySelector<HTMLElement>("a[href]")',
    ).tabIndex = 0;

    expect(rovingInvariantHolds(list)).toBe(false);
  });
  it("fails when a control that is not message content is reachable inside the stop", () => {
    const list = linkedList(3);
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
    const list = linkedList(50);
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
    const list = linkedList(5);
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

describe("createRovingFocus raises only the stop's content: moving", () => {
  it("moves the raised content with moveTo, which a quote jump uses", () => {
    const list = linkedList(5);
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
    const list = linkedList(2);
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
    const list = linkedList(2);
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
    const list = linkedList(2);
    const roving = createRovingFocus(list);
    roving.refresh();
    const stop = messageById(list, "1001");
    const figure = drawnFigure({
      image: {
        src: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E",
        width: 500,
        height: 200,
      },
      kind: "Flowchart",
      source: "flowchart TD",
      focusable: false,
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
    const list = linkedList(2);
    const roving = createRovingFocus(list);
    roving.refresh();
    roving.disconnect();
    const stop = messageById(list, "1001");
    const figure = drawnFigure({
      image: {
        src: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E",
        width: 500,
        height: 200,
      },
      kind: "Flowchart",
      source: "flowchart TD",
      focusable: false,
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
