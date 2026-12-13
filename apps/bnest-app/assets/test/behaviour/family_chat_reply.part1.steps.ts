// Step bindings for the reply scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature -- the `Message
// actions`, `Composing a reply`, `Reading a reply`, and `Keyboard reach of
// the message history` rules, plus the offline-queue and cross-revision
// rollback scenarios that carry a reply.
//
// Same room as `family_chat.steps.ts` (`support/browser_room.ts`): the
// production room booted from the shipped template, driven by the member's
// own pointer and keys.
import { asDouble } from "../support/boundary";
import type { StepDefinition, StepHandler } from "./family_chat.steps";
import {
  activePage,
  clickOn,
  hidden,
  messageRows,
  openRoomPage,
  otherMember,
  type Member,
  type Page,
  pointerDown,
  pointerMove,
  pointerUp,
  post,
  type PostOptions,
  pressKey,
  requireRow,
  server,
  settle,
  typeText,
  visitor,
  waitFor,
  watchPendingRows,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";

// What the room says, word for word as a member reads it. Compared as
// literals rather than through the production constants, so rewording
// one is a visible change a scenario catches.
export const COPIED_ANNOUNCEMENT = "Message copied.";

export const COPY_REFUSED_ANNOUNCEMENT =
  "Couldn't copy. Select the text manually.";

export const REPLY_UNAVAILABLE_REASON =
  "Send this message before replying to it";

export const JUMP_REFUSED_REMEDIATION =
  "That message is too far back to jump to.";

export const registry: StepDefinition[] = [];

export function step(
  expression: string,
  handler: (...args: string[]) => void | Promise<void>,
): void {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  registry.push({ expression, handler: wrapped });
}

// --- Shared helpers -------------------------------------------------------
export const AYAH = (): Member => otherMember("Ayah");

/** Refusals other than the attachmentIds shape the rolled-back fallback recovers from. */
export function unrecoveredRefusals(): string[] {
  return server().rejectedDocuments.filter(
    (refusal) => !refusal.includes("attachmentIds"),
  );
}

export function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export type Seed = Omit<PostOptions, "sender"> & { from?: "visitor" | "ayah" };

/**
 * Seeds the conversation the server holds and opens the room on it,
 * remembering the newest seeded message as the one the scenario names.
 * Every room serves replies: the shell always reports them on.
 */
export async function open(seed: Seed[] = []): Promise<Page> {
  for (const { from, ...message } of seed) {
    post({
      ...message,
      ...(message.senderKind === "system"
        ? {}
        : { sender: from === "visitor" ? visitor() : AYAH() }),
    });
  }
  const page = await openRoomPage();
  const newest = server().newest();
  if (newest) {
    remember("targetId", newest.id);
    remember("targetBody", newest.body);
  }
  return page;
}

export function targetId(): string {
  return recall<string>("targetId");
}

export function messageElement(messageId: string): HTMLElement {
  return requireRow(messageId);
}

export function requireTarget(): HTMLElement {
  return messageElement(targetId());
}

export function menuHost(): HTMLElement {
  return activePage().elements.messageActions;
}

export function menuButtons(
  host: HTMLElement = menuHost(),
): HTMLButtonElement[] {
  return [
    ...host.querySelectorAll<HTMLButtonElement>(
      '[data-role="family-chat-message-action"]',
    ),
  ];
}

export async function openMenuOn(element: HTMLElement): Promise<void> {
  const more = element.querySelector<HTMLElement>(
    '[data-role="family-chat-message-more"]',
  );
  if (!more) throw new Error("the rendered message has no actions control");
  await clickOn(more);
}

export async function chooseMenuItem(label: string): Promise<void> {
  const button = menuButtons().find((item) => item.textContent === label);
  if (!button) throw new Error(`the menu offers no ${JSON.stringify(label)}`);
  await clickOn(button);
}

export function quoteIn(element: HTMLElement): HTMLElement {
  const quote = element.querySelector<HTMLElement>(
    '[data-role="family-chat-message-quote"]',
  );
  if (!quote) throw new Error("the rendered message carries no quote");
  return quote;
}

export function graphemeCount(text: string): number {
  return [
    ...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text),
  ].length;
}

/** Replies to the named message the way a member does: menu, Reply, type, Send. */
export async function replyThroughMenu(
  target: HTMLElement,
  body: string,
): Promise<string | null> {
  const page = activePage();
  await openMenuOn(target);
  await chooseMenuItem("Reply");
  const queued = watchPendingRows(page);
  typeText(body);
  await clickOn(page.elements.send);
  await waitFor(() => queued.length > 0, "the reply to be queued");
  return queued[0] ?? null;
}

export function historyQueries(): number {
  return server().queries.filter(
    (query) =>
      query.operation === "FamilyChatMessages" &&
      query.memberId === visitor().id,
  ).length;
}

// --- Rule: Message actions ------------------------------------------------
step(
  "a visitor opens {string} with at least one committed message",
  async () => {
    await open([{ body: "Dinner is ready" }]);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Every message in the history has an actions control
step("every message in the history has an actions control", () => {
  const rows = messageRows();
  expect(rows.length > 0, "the history has messages");
  for (const row of rows) {
    expect(
      row.querySelector('[data-role="family-chat-message-more"]') !== null,
      `${row.dataset["messageId"]} has an actions control`,
    );
  }
});

step(
  "the visitor presses and holds for {int} milliseconds on that message",
  async (duration) => {
    const page = activePage();
    const element = requireTarget();
    pointerDown(element);
    page.clock.advance(Number(duration));
    await settle();
  },
);

step("the visitor opens the browser context menu on that message", async () => {
  const page = activePage();
  requireTarget().dispatchEvent(
    asDouble<Event>(
      new page.window.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await settle();
});

step("the visitor activates the actions control on that message", async () => {
  await openMenuOn(requireTarget());
});

// The browser selects the message's text while the press is held, as a long press does. The hold's clearing is what the
// Then step after it judges.
step(
  "the visitor presses and holds for {int} milliseconds on that message while the browser selects its text",
  async (duration) => {
    const page = activePage();
    const element = requireTarget();
    pointerDown(element);
    const body = element.querySelector(
      '[data-role="family-chat-message-body"]',
    );
    if (!body) throw new Error("the rendered message has no body");
    const range = page.document.createRange();
    range.selectNodeContents(body);
    const selection = page.window.getSelection();
    selection?.removeAllRanges();
    // The happy-dom selection takes its own Range class, which the DOM library's Range type does not match.
    selection?.addRange(
      asDouble<Parameters<NonNullable<typeof selection>["addRange"]>[0]>(range),
    );
    page.clock.advance(Number(duration));
    await settle();
  },
);

step("no text is selected in the room", () => {
  const selection = activePage().window.getSelection();
  expect(
    (selection?.toString() ?? "") === "",
    `the room has selected ${JSON.stringify(selection?.toString() ?? "")}`,
  );
});

step(
  "the visitor moves focus to the message and presses Enter on that message",
  async () => {
    requireTarget().focus();
    await pressKey("Enter");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member opens the message action menu
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Holding a message to open its menu clears the text the browser selects during the press
step("the message action menu opens for that message", () => {
  const host = menuHost();
  expect(!hidden(host), "the action menu did not open");
  expect(
    host.dataset["messageId"] === targetId(),
    `the menu opened for ${String(host.dataset["messageId"])}, not ${targetId()}`,
  );
});

step("keyboard focus is inside the menu", () => {
  const active = activePage().document.activeElement;
  expect(
    active !== null && menuHost().contains(active),
    "keyboard focus is not inside the menu",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Closing the menu returns focus to the message it came from
step("the message action menu is open for a committed message", async () => {
  await open([{ body: "Dinner is ready" }]);
  await openMenuOn(requireTarget());
});

step("the visitor presses Escape", async () => {
  await pressKey("Escape");
});

step("the menu closes", () => {
  expect(hidden(menuHost()), "the action menu is still open");
});

step("keyboard focus is on that same message", () => {
  expect(
    activePage().document.activeElement === requireTarget(),
    "keyboard focus did not return to the message the menu came from",
  );
});

step(
  "the visitor presses a message and moves more than {int} pixels before releasing",
  async (tolerance) => {
    const page = activePage();
    const [element] = messageRows(page);
    if (!element) throw new Error("the room shows no message to press");
    pointerDown(element, { clientX: 40, clientY: 80 });
    pointerMove(element, { clientX: 40, clientY: 80 + Number(tolerance) + 1 });
    page.clock.advance(1000);
    pointerUp(element);
    await settle();
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A press that turns into a scroll does not open the menu
step("no action menu opens", () => {
  expect(hidden(menuHost()), "a menu opened for a press that became a scroll");
});
