// Step bindings for the `@fe-vitest-unit` scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature -- every rule
// except the reply ones, which `family_chat_reply.steps.ts` binds.
//
// Every scenario runs the production room the way a browser does
// (`support/browser_room.ts`): the shipped template, a fresh copy of
// `js/family_chat.js` per page load, and the member's own input. A When acts
// the way a member or the network does -- typing, pressing a key, clicking,
// the connection going away -- and a Then reads what the room rendered or
// what reached the server, never a flag the room keeps about itself.

import type { SendAttempt } from "../support/graphql_server";
import { STATUS } from "../../js/family_chat/outbox.js";
import {
  activePage,
  closePage,
  committedFor,
  hasActivePage,
  messageRows,
  openRoomPage,
  otherMember,
  post,
  requireRow,
  rowFor,
  server,
  shownStatus,
  visitor,
  waitFor,
} from "./support/browser_room";
import type { Page, Member } from "./support/browser_room";
import { recall } from "./support/scenario_memory";

/** The messages a conversation holds when a step names no count. */
const DEFAULT_CONVERSATION = 3;

export type StepContext = Readonly<Record<string, unknown>>;

export type StepHandler = (
  context: StepContext,
  ...args: readonly string[]
) => StepContext | Promise<StepContext>;

export interface StepDefinition {
  readonly expression: string;
  readonly handler: StepHandler;
}

const registry: StepDefinition[] = [];

export function step(
  expression: string,
  handler: (...args: readonly string[]) => void | Promise<void>,
): void {
  registry.push({
    expression,
    handler: async (context, ...args) => {
      await handler(...args);
      return context;
    },
  });
}

export function familyChatSteps(): readonly StepDefinition[] {
  return registry;
}

export function assertThat(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

export const ayah = (): Member => otherMember("Ayah");

/**
 * The family room as a visitor usually finds it: a few messages in.
 * @param {number} [count] - How many messages the room holds.
 */
export function ensureConversation(count = DEFAULT_CONVERSATION): void {
  if (server().messages.length > 0) {
    return;
  }
  for (let index = 1; index <= count; index += 1) {
    post({ body: `Kabar rumah ${index}`, sender: ayah() });
  }
}

/**
 * Opens the room, closing whatever this member had open first.
 * @param {string} pathname - The room path to open.
 * @returns {Promise<Page>} The opened page.
 */
export async function reopenRoom(pathname: string): Promise<Page> {
  if (hasActivePage()) {
    await closePage(activePage());
  }
  return openRoomPage({ pathname });
}

export function clientMessageId(): string {
  return recall<string>("clientMessageId");
}

export function attemptsFor(
  id: string,
  memberId = visitor().id,
): SendAttempt[] {
  return server().sendAttempts.filter(
    (attempt) =>
      attempt.clientMessageId === id && attempt.memberId === memberId,
  );
}

/**
 * Lets the page's timers run up to their next deadline.
 * @param {Page} page - The page whose timers run.
 * @returns {number} The milliseconds advanced.
 */
export function advanceToNextTimer(page: Page): number {
  const due = page.clock.nextDueAt();
  if (due === null) {
    throw new Error("the page has no timer pending");
  }
  page.clock.advance(due - page.clock.now());
  return due;
}

export async function expectStatus(
  id: string,
  expected: string,
): Promise<void> {
  if (expected === STATUS.SENT) {
    await waitFor(() => {
      const committed = committedFor(id);
      return (
        committed !== undefined &&
        rowFor(committed.id) !== null &&
        rowFor(id) === null
      );
    }, `message ${id} to reach Sent`).catch((error: unknown) => {
      const row = rowFor(id);
      throw new Error(
        `${String(error)} (attempts ${JSON.stringify(attemptsFor(id).map((attempt) => attempt.outcome))}, ` +
          `committed ${String(committedFor(id)?.id)}, pending row ${row ? JSON.stringify(shownStatus(row)) : "none"})`,
      );
    });
    const committed = committedFor(id);
    const copies = messageRows().filter(
      (row) => row.dataset["messageId"] === committed?.id,
    );
    assertThat(copies.length === 1, `Sent rendered ${copies.length} copies`);
    assertThat(
      activePage().elements.outboxStatus.textContent === "",
      "the outbox status still reports a pending send",
    );
    return;
  }
  await waitFor(
    () => rowFor(id) !== null && shownStatus(requireRow(id)) === expected,
    `message ${id} to show ${JSON.stringify(expected)}`,
  );
}
