import { committedFor, rowFor, waitFor } from "./support/browser_room";
import { recallOr } from "./support/scenario_memory";
import type { StepDefinition, StepHandler } from "./family_chat.steps";

// The bodies the formatted-message scenarios send. Each has a recorded production rendering in
// `support/family_chat_rendered_bodies.json`; a change to one of them needs that file regenerated.
export const TWO_LINES = "First line\nSecond line";

export const WIDE_MESSAGE =
  "![Wide banner](https://images.example.test/banner.png)\n\n" +
  "| Day | Dinner | Chores | Notes | Shopping | Reminders |\n" +
  "| --- | --- | --- | --- | --- | --- |\n" +
  "| Monday | Soup and bread | Laundry | Call grandma | Milk, eggs, rice | Dentist at ten |";

export const PHONE_WIDTH_PX = 390;

const registry: StepDefinition[] = [];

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

export function familyChatMarkdownSteps(): readonly StepDefinition[] {
  return registry;
}

export function assertThat(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

/**
 * The row the scenario is about: the message another member sent (remembered by its server id), or the visitor's
 * own send (remembered by its client id, shown pending until it commits). Null while it is not rendered yet.
 * @returns {HTMLElement | null} The target message row, or null when it is not rendered.
 */
export function targetRow(): HTMLElement | null {
  const key = recallOr<string | null>(
    "markdownTarget",
    recallOr<string | null>("clientMessageId", null),
  );
  if (key === null) {
    throw new Error("no earlier step named a message");
  }
  const committed = committedFor(key);
  return rowFor(committed?.id ?? key);
}

/**
 * The rendered body of the target message; `committed` waits until the server's copy replaces a pending one.
 * @param {boolean} [committed] - Whether to wait for the server's committed copy.
 * @returns {Promise<HTMLElement>} The rendered body element.
 */
export async function renderedBody(committed = true): Promise<HTMLElement> {
  await waitFor(() => {
    const row = targetRow();
    return (
      row !== null &&
      (!committed || row.dataset["deliveryState"] === "committed")
    );
  }, "the message to render");
  const body = targetRow()?.querySelector<HTMLElement>(
    '[data-role="family-chat-message-body"]',
  );
  if (!body) {
    throw new Error("the message renders no body element");
  }
  return body;
}

export function linksIn(body: HTMLElement): HTMLAnchorElement[] {
  return [...body.querySelectorAll<HTMLAnchorElement>("a[href]")];
}

export function quoteOf(row: HTMLElement): HTMLElement {
  const quote = row.querySelector<HTMLElement>(
    '[data-role="family-chat-message-quote"]',
  );
  if (!quote) {
    throw new Error("the reply carries no quote");
  }
  return quote;
}

// --- Then: what the room rendered --------------------------------------------------

// The own bubble's inline elements, each checked for body contrast (the same colours the unit proof reads from the
// shipped stylesheet). The Playwright adapter measures the rendered colours of the same elements.
export const OWN_INLINE_ELEMENTS: readonly {
  label: string;
  selector: string;
}[] = [
  { label: "the struck text", selector: ".markdown-body del" },
  { label: "the link", selector: ".markdown-body a" },
  { label: "the inline code", selector: ".markdown-body code" },
  { label: "the quote", selector: ".markdown-body blockquote" },
  { label: "the table cell", selector: ".markdown-body td" },
];
