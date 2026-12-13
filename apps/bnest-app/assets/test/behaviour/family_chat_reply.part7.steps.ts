// Step bindings for the reply scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature -- the `Message
// actions`, `Composing a reply`, `Reading a reply`, and `Keyboard reach of
// the message history` rules, plus the offline-queue and cross-revision
// rollback scenarios that carry a reply.
//
// Same room as `family_chat.steps.ts` (`support/browser_room.ts`): the
// production room booted from the shipped template, driven by the member's
// own pointer and keys.
import { asDom } from "../support/boundary";
import { rovingInvariantHolds } from "../../js/family_chat/roving_focus.js";
import {
  activePage,
  committedFor,
  hidden,
  isRendered,
  type Page,
  pressKey,
  rowFor,
  settle,
  tabOrder,
  typeText,
  waitFor,
  watchPendingRows,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  type Seed,
  expect,
  menuHost,
  messageElement,
  open,
  quoteIn,
  requireTarget,
  step,
  targetId,
} from "./family_chat_reply.part1.steps";
import {
  pressAndRecord,
  pressUntil,
  recordFocus,
} from "./family_chat_reply.part6.steps";

step(
  "the visitor moves focus into the history, selects a message, opens the menu, chooses {string}, types, and sends",
  async (label) => {
    const page = activePage();
    const trail: HTMLElement[] = [];
    remember("focusTrail", trail);
    const isMessage = (): boolean =>
      asDom<HTMLElement | null>(page.document.activeElement)?.dataset?.[
        "role"
      ] === "family-chat-message";
    await pressUntil(trail, "Tab", 20, isMessage);
    expect(isMessage(), "Tab never reached the history");
    await pressUntil(
      trail,
      "ArrowUp",
      5,
      () => page.document.activeElement === requireTarget(),
    );
    expect(
      page.document.activeElement === requireTarget(),
      "the arrows never reached the message",
    );
    await pressAndRecord(trail, "Enter");
    await pressUntil(
      trail,
      "Tab",
      5,
      () => page.document.activeElement?.textContent === label,
    );
    expect(
      page.document.activeElement?.textContent === label,
      `keyboard focus never reached ${JSON.stringify(label)}`,
    );
    await pressAndRecord(trail, "Enter");
    typeText("Oke, aku siap");
    const queued = watchPendingRows(page);
    // A keyboard visitor has a fine pointer, so Enter sends and Shift+Enter starts a new line (ADR 005, decision 1).
    await pressAndRecord(trail, "Enter");
    await waitFor(() => queued.length > 0, "Enter to send the reply");
    remember("clientMessageId", queued[0]);
    await waitFor(
      () => committedFor(queued[0] ?? "") !== undefined,
      "the reply to commit",
    );
    await settle();
    recordFocus(trail);
  },
);

step("the sent message renders a quote of the selected message", async () => {
  const committed = committedFor(recall<string>("clientMessageId"));
  if (!committed) throw new Error("nothing was committed");
  await waitFor(
    () => rowFor(committed.id) !== null,
    "the sent message to reconcile",
  );
  const quote = quoteIn(messageElement(committed.id));
  expect(
    quote.dataset["targetMessageId"] === targetId(),
    `the sent message quotes ${String(quote.dataset["targetMessageId"])}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The whole journey works from the keyboard alone
step("focus is never left on a control the visitor cannot operate", () => {
  const page = activePage();
  const trail = recall<HTMLElement[]>("focusTrail");
  expect(trail.length > 0, "no keyboard focus was recorded");
  for (const focused of trail.slice(0, -1)) {
    // Each stop was operable when focus was on it; one that has since been
    // removed with its menu is fine, one that was never usable is not.
    expect(
      !asDom<HTMLButtonElement>(focused).disabled,
      `focus landed on a disabled ${focused.dataset["role"] ?? focused.tagName}`,
    );
  }
  const last = asDom<HTMLElement>(trail.at(-1));
  expect(
    last === page.elements.input && page.document.activeElement === last,
    `focus ended on ${String(last.dataset["role"] ?? last.tagName)}`,
  );
  expect(
    isRendered(last) && !page.elements.input.disabled,
    "focus ended on an unusable input",
  );
  expect(hidden(menuHost()), "the menu was left open behind the composer");
});

step("the history holds {int} messages", async (count) => {
  const seed: Seed[] = [];
  for (let index = 0; index < Number(count); index += 1) {
    seed.push({ body: `Message ${index}` });
  }
  await open(seed);
});

function rovingStop(page: Page): HTMLElement {
  const stop = page.elements.list.querySelector<HTMLElement>(
    '[data-role="family-chat-message"][tabindex="0"]',
  );
  if (!stop) throw new Error("the history offers no tab stop");
  return stop;
}

step(
  "the visitor presses Tab from the control before the history",
  async () => {
    const page = activePage();
    const order = tabOrder(page.document);
    const stopIndex = order.indexOf(rovingStop(page));
    const before = order[stopIndex - 1];
    if (stopIndex <= 0 || !before)
      throw new Error("nothing precedes the history in tab order");
    before.focus();
    await pressKey("Tab");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Tab does not walk through every message in the room
step("focus enters the history exactly once", async () => {
  const page = activePage();
  const inHistory = (): boolean =>
    page.elements.list.contains(page.document.activeElement);
  expect(inHistory(), "Tab did not enter the history");
  expect(
    rovingInvariantHolds(page.elements.list),
    "the history holds more than one tab stop",
  );
  await pressKey("Tab");
  expect(!inHistory(), "a second Tab stayed inside the history");
});

step("the arrow keys move between messages", async () => {
  const page = activePage();
  await pressKey("Tab", { shiftKey: true });
  const before = page.document.activeElement;
  expect(
    before === rovingStop(page),
    "Shift+Tab did not return to the history",
  );
  await pressKey("ArrowUp");
  const after = asDom<HTMLElement | null>(page.document.activeElement);
  expect(after !== before, "ArrowUp did not move between messages");
  expect(
    after?.dataset["role"] === "family-chat-message",
    "ArrowUp moved focus off the message list",
  );
});
