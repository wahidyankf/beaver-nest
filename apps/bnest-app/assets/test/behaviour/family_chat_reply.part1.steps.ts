import type { StepDefinition, StepHandler } from "./family_chat.steps";
import {
  activePage,
  clickOn,
  messageRows,
  openRoomPage,
  otherMember,
  pointerDown,
  post,
  requireRow,
  server,
  settle,
  typeText,
  visitor,
  waitFor,
  watchPendingRows,
} from "./support/browser_room";
import type { Member, Page, PostOptions } from "./support/browser_room";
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
  handler: (...args: readonly string[]) => void | Promise<void>,
): void {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  registry.push({ expression, handler: wrapped });
}

// --- Shared helpers -------------------------------------------------------
export const ayah = (): Member => otherMember("Ayah");

/**
 * Refusals other than the attachmentIds shape the rolled-back fallback recovers from.
 * @returns {string[]} The refused documents that the fallback does not recover from.
 */
export function unrecoveredRefusals(): string[] {
  return server().rejectedDocuments.filter(
    (refusal) => !refusal.includes("attachmentIds"),
  );
}

export function expect(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

export type Seed = Omit<PostOptions, "sender"> & {
  readonly from?: "visitor" | "ayah";
};

/**
 * Seeds the conversation the server holds and opens the room on it,
 * remembering the newest seeded message as the one the scenario names.
 * Every room serves replies: the shell always reports them on.
 * @param {readonly Seed[]} [seed] - The messages the server holds before the room opens, oldest first.
 * @returns {Promise<Page>} The opened room page.
 */
export async function open(seed: readonly Seed[] = []): Promise<Page> {
  for (const { from, ...message } of seed) {
    post({
      ...message,
      ...(message.senderKind === "system"
        ? {}
        : { sender: from === "visitor" ? visitor() : ayah() }),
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
  if (!more) {
    throw new Error("the rendered message has no actions control");
  }
  await clickOn(more);
}

export async function chooseMenuItem(label: string): Promise<void> {
  const button = menuButtons().find((item) => item.textContent === label);
  if (!button) {
    throw new Error(`the menu offers no ${JSON.stringify(label)}`);
  }
  await clickOn(button);
}

export function quoteIn(element: HTMLElement): HTMLElement {
  const quote = element.querySelector<HTMLElement>(
    '[data-role="family-chat-message-quote"]',
  );
  if (!quote) {
    throw new Error("the rendered message carries no quote");
  }
  return quote;
}

export function graphemeCount(text: string): number {
  return [
    ...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text),
  ].length;
}

/**
 * Replies to the named message the way a member does: menu, Reply, type, Send.
 * @param {HTMLElement} target - The message row to reply to.
 * @param {string} body - The reply text to type.
 * @returns {Promise<string | null>} The queued reply's client id, or null when nothing was queued.
 */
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
