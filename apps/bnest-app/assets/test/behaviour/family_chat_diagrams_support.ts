import {
  committedFor,
  messageRows,
  rowFor,
  waitFor,
} from "./support/browser_room";
import { recall, recallOr, remember } from "./support/scenario_memory";
import type { StepDefinition, StepHandler } from "./family_chat.steps";
import { declarationsFor, lengthPx, resolveVars } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";

/** Enough two-byte characters to pass the 6,000-byte diagram cap within the 4,000-grapheme message limit. */
const OVERSIZED_PADDING = 3100;
/** The room's column has a gutter on each side. */
const BOTH_SIDES = 2;

// Each attempt waits about a millisecond, so this stays inside the Vitest test timeout (5 seconds) and a missed
// condition fails the scenario instead of leaving its page open.
export const SETTLE_ATTEMPTS = 2000;

// The messages the Given steps name by kind. The end-to-end adapter (`family-chat-diagrams.ts`) records the same
// strings, so a change here is a change there.
export function diagramBody(kind: string): string {
  if (kind === "oversized flowchart") {
    // Each "é" is two bytes, so the source passes the 6,000-byte cap while the message stays within the 4,000-grapheme
    // limit that a message body is checked against. The server refuses the diagram as too large.
    return `\`\`\`mermaid\nflowchart TD\n  A --> B\n%% ${"é".repeat(OVERSIZED_PADDING)}\n\`\`\``;
  }
  if (kind === "unsupported diagram") {
    return "```mermaid\narchitecture-beta\n  group api(cloud)[API]\n```";
  }
  if (kind === "five flowcharts") {
    // Four are drawn; the fifth is refused as surplus.
    return Array.from(
      { length: 5 },
      (_unused, index) =>
        `\`\`\`mermaid\nflowchart TD\n  A${index + 1} --> B${index + 1}\n\`\`\``,
    ).join("\n\n");
  }
  throw new Error(`no diagram message is named ${JSON.stringify(kind)}`);
}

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

// --- Then: a wide diagram's bubble on a desktop column -------------------------------------------------------------

/**
 * The message list's width at a viewport: the room's column less its gutters, as the shipped CSS sets them.
 * @param {Environment} env - The viewport the page is laid out for.
 * @returns {number} The width in CSS pixels.
 */
export function messageListWidthPx(env: Environment): number {
  const shell = declarationsFor(".family-chat-shell", env);
  const gutter = lengthPx(resolveVars(shell["--hearth-gutter"] ?? ""), env);
  const column = lengthPx(shell["max-width"] ?? "", env);
  return Math.min(column, env.width) - BOTH_SIDES * gutter;
}

export function familyChatDiagramSteps(): readonly StepDefinition[] {
  return registry;
}

export function assertThat(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

/**
 * The message the scenario is about: another member's (by server id) or the visitor's own send (by client id).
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

export function bodyOf(): HTMLElement | null {
  return (
    targetRow()?.querySelector<HTMLElement>(
      '[data-role="family-chat-message-body"]',
    ) ?? null
  );
}

/**
 * The rendered body of the target message; `committed` waits until the server's copy replaces a pending one.
 * @param {boolean} [committed] - Whether to wait for the server's committed copy.
 * @returns {Promise<HTMLElement>} The rendered body element.
 */
export async function settledBody(committed = true): Promise<HTMLElement> {
  await waitFor(
    () => {
      const row = targetRow();
      return (
        row !== null &&
        bodyOf() !== null &&
        (!committed || row.dataset["deliveryState"] === "committed")
      );
    },
    "the message to render",
    SETTLE_ATTEMPTS,
  );
  const body = bodyOf();
  if (!body) {
    throw new Error("the message renders no body element");
  }
  return body;
}

/**
 * The Markdown the member typed for this message, as the docstring holds it.
 * @returns {string} The typed Markdown.
 */
export function typedBody(): string {
  return recall<string>("typedBody");
}

/**
 * The diagram source of each mermaid fence the typed Markdown holds, in document order.
 * @param {string} typed - The Markdown the member typed.
 * @returns {string[]} The source inside each mermaid fence.
 */
export function fenceSourcesOf(typed: string): string[] {
  return [...typed.matchAll(/```mermaid\n(?<source>[\s\S]*?)\n```/gu)].map(
    (match) => match[1] ?? "",
  );
}

export function drawnFiguresIn(body: HTMLElement): HTMLElement[] {
  return [
    ...body.querySelectorAll<HTMLElement>(
      'figure[data-bnest-diagram-state="drawn"]',
    ),
  ];
}

export function labelledFigureIn(
  body: HTMLElement,
  label: string,
): HTMLElement | undefined {
  return drawnFiguresIn(body).find(
    (figure) =>
      figure
        .querySelector(".bnest-diagram-canvas")
        ?.getAttribute("aria-label")
        ?.startsWith(`${label}.`) === true,
  );
}

/**
 * The text of every code block a body shows, with the line break a fence keeps at its end removed.
 * @param {HTMLElement} body - The rendered message body.
 * @returns {string[]} The text of each code block.
 */
export function sourcesShownIn(body: HTMLElement): string[] {
  return [...body.querySelectorAll("pre")].map((pre) =>
    pre.textContent.replace(/\s+$/u, ""),
  );
}

// --- Given and When: what the messages are ---------------------------------------------

// The menu steps of family_chat_reply.steps.ts name their message by `targetId`, so a message a Given or When
// names is also the target for them.
export function nameTarget(id: string, body: string): void {
  remember("markdownTarget", id);
  remember("targetId", id);
  remember("typedBody", body);
}

// The diagram message is the row a drawn figure sits in. The scenario's last named message can be a later plain
// message, so this never reads the remembered target.
export function diagramRow(): HTMLElement {
  const row = messageRows().find(
    (candidate) => drawnFiguresIn(candidate).length > 0,
  );
  if (!row) {
    throw new Error("no message in the history holds a drawn diagram");
  }
  return row;
}
