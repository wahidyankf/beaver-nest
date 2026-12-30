import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";
import { activePage, messageRows, pressKey } from "./support/browser_room";
import type { Page } from "./support/browser_room";
import { remember } from "./support/scenario_memory";
import type { StepDefinition, StepHandler } from "./family_chat.steps";
import { asDom } from "../support/boundary";

/** How many times the wide code line repeats its phrase: enough to overflow any bubble. */
const WIDE_CODE_REPEATS = 8;
/** How much of an element's text names it in a failure message. */
const NAME_LENGTH = 40;

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));

const CSS_DIR = path.resolve(here, "../../css");

// What the scenarios name as content. The Playwright adapter (`tests/support/family-chat-keyboard.ts`) names the same
// things, so a change here is a change there.
const NAMED_KINDS: Readonly<Record<string, string>> = {
  "code block": "pre",
  diagram: ".bnest-diagram-canvas",
  "quote card": ".family-chat-message-quote",
  table: "table",
};

// The selector each named kind is declared wide or fitting by.
export const SCROLL_SELECTORS: Readonly<Record<string, string>> = {
  "code block": "pre",
  diagram: ".bnest-diagram-canvas",
  table: "table",
};

// The focus rule each scroll region keeps in the shipped stylesheet (the own-bubble override is a separate rule).
export const FOCUS_RING_SUFFIXES: Readonly<Record<string, string>> = {
  "code block": "pre:focus-visible",
  diagram: ".bnest-diagram-canvas:focus-visible",
  table: "table:focus-visible",
};

// A markdown table whose cells are single words far wider than a phone bubble, so it overflows at 390 px.
const WIDE_TABLE = [
  "| Menu | Drink | Dessert | Notes | Seats |",
  "| ---- | ----- | ------- | ----- | ----- |",
  "| Nasigorengkampungspesialbuatkeluargakitasemua | Tehmanisdengansusuhangatbersamakeluarga | Kuehmangkokdaripasarpagihariinisegarsekali | Pedasnyasedanglebihenakdimakanbersama | Tigaorangdewasadanduaanakkecil |",
].join("\n");

const WIDE_CODE = "pickup-the-children-from-the-school-gate-".repeat(
  WIDE_CODE_REPEATS,
);

export const WIDE_BODIES: Readonly<Record<string, string>> = {
  "code block": `\`\`\`text\n${WIDE_CODE}\n\`\`\``,
  diagram: [
    "```mermaid",
    "flowchart LR",
    "  A[Pick up the children from the school gate] --> B[Cook dinner together at home] --> C[Eat together at the table]",
    "```",
  ].join("\n"),
  table: `Dinner plan:\n\n${WIDE_TABLE}`,
};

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

export function familyChatKeyboardSteps(): readonly StepDefinition[] {
  return registry;
}

export function assertThat(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

export interface LastPress {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly target: Element | null;
  readonly defaultPrevented: boolean;
}

export function focusedElement(page: Page): Element {
  const active = page.document.activeElement;
  if (active === null || active === page.document.body) {
    throw new Error("no element holds keyboard focus");
  }
  return active;
}

/**
 * Whether `element` is the named content: a named kind, or a link or summary whose text is the name.
 * @param {Element} element - The element to check.
 * @param {string} name - The content name from the step.
 * @returns {boolean} Whether the element is that content.
 */
export function isNamed(element: Element, name: string): boolean {
  const selector = NAMED_KINDS[name];
  if (selector !== undefined) {
    return element.matches(selector);
  }
  return (
    element.matches("a[href], summary") && element.textContent.trim() === name
  );
}

export function describeFocus(element: Element | null): string {
  if (element === null) {
    return "nothing";
  }
  return (
    asDom<HTMLElement>(element).dataset["role"] ??
    `${element.tagName.toLowerCase()} ${element.textContent
      .trim()
      .slice(0, NAME_LENGTH)}`
  );
}

/**
 * The rendered row whose typed body contains `text`.
 * @param {Page} page - The page to search.
 * @param {string} text - Text the message body contains.
 * @returns {HTMLElement} The matching row.
 */
export function rowWithBody(page: Page, text: string): HTMLElement {
  const row = messageRows(page).find((candidate) =>
    (
      candidate.querySelector('[data-role="family-chat-message-body"]')
        ?.textContent ?? ""
    ).includes(text),
  );
  if (!row) {
    throw new Error(`no message shows the text ${JSON.stringify(text)}`);
  }
  return row;
}

export function linkNamed(page: Page, text: string): HTMLAnchorElement {
  const link = [
    ...page.elements.list.querySelectorAll<HTMLAnchorElement>("a[href]"),
  ].find((candidate) => candidate.textContent.trim() === text);
  if (!link) {
    throw new Error(`no link reads ${JSON.stringify(text)}`);
  }
  return link;
}

export function stopsIn(page: Page): HTMLElement[] {
  return [
    ...page.elements.list.querySelectorAll<HTMLElement>(
      '[data-role="family-chat-message"][tabindex="0"]',
    ),
  ];
}

/** The `KeyboardEvent.key` a feature's key name stands for, where the two differ. */
const KEY_VALUES: Readonly<Record<string, string>> = { Space: " " };

/**
 * Presses `key` (with Shift when named) and remembers what the page did with it.
 * @param {string} combo - The key, optionally prefixed with "Shift+".
 */
export async function pressAndRemember(combo: string): Promise<void> {
  const shiftKey = combo.startsWith("Shift+");
  const name = shiftKey ? combo.slice("Shift+".length) : combo;
  const key = KEY_VALUES[name] ?? name;
  const target = activePage().document.activeElement;
  const result = await pressKey(key, { shiftKey });
  remember("lastPress", {
    defaultPrevented: result.defaultPrevented,
    key,
    shiftKey,
    target,
  } satisfies LastPress);
}

// The tall message's text carries this marker; the layout model draws it TALL_ROW_PX tall, taller than the 400 px window.
export const TALL_MARKER = "tall-note-marker";

export const TALL_ROW_PX = 600;

// --- The stylesheet's declared focus rings ---------------------------------------------

const CSS_TEXT = ["chat_shared.css", "diagrams.css", "app.css"]
  .map((file) => readFileSync(path.resolve(CSS_DIR, file), "utf8"))
  .join("\n")
  .replaceAll(/\/\*[\s\S]*?\*\//gu, "");

/**
 * Whether a rule that ends in `suffix` (a `:focus-visible` selector) declares an outline other than `none`. A nested
 * `@media` block is read through its innermost rules, which is where the declarations are.
 * @param {string} suffix - The end of the selector to match.
 * @returns {boolean} Whether a visible focus outline is declared.
 */
export function focusRingDeclared(suffix: string): boolean {
  if (suffix === "") {
    return false;
  }
  for (const match of CSS_TEXT.matchAll(
    /(?<selector>[^{}]+)\{(?<body>[^{}]*)\}/gu,
  )) {
    const selectors = (match[1] ?? "").split(",").map((part) => part.trim());
    const declarations = match[2] ?? "";
    const outline = /(?:^|;|\s)outline\s*:\s*(?<value>[^;]+)/u.exec(
      declarations,
    )?.[1];
    if (
      selectors.some((selector) => selector.endsWith(suffix)) &&
      outline !== undefined &&
      !/^none\b/u.test(outline.trim())
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The number a seeded message's body ends with ("Message 19" is 19), or null when the body does not end in one.
 * @param {Element} element - The message row to read.
 * @returns {number | null} The trailing number, or null.
 */
export function bodyNumberOf(element: Element): number | null {
  const body =
    element.querySelector('[data-role="family-chat-message-body"]')
      ?.textContent ?? "";
  const match = /(?<count>\d+)\s*$/u.exec(body.trim());
  return match?.[1] === undefined ? null : Number(match[1]);
}
