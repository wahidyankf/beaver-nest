// Step bindings for the touch and short-screen layout scenarios of specs/apps/bnest/app-fe/behaviours/chat.feature
// (tag `@fe-vitest-unit`): control sizes on a touch pointer, the composer text size, the scroll cues and height caps
// of replies, and the focus rings.
//
// happy-dom has no layout engine, so each Then checks the declared values the shipped stylesheet gives the page for
// the scenario's viewport and pointer (`support/shipped_css.ts`). The rendered boxes are measured in Chromium by
// `bnest-app-fe-e2e`, which owns the same step texts. A reply's markup is the canned fixture the server and
// Playwright use, so the elements a Then names are the ones a reader would see.
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { declarationsFor } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";
import { remember } from "./support/scenario_memory";
import { CODEX_TEMPLATE } from "./support/send_hint";
import { laidOut, pixels, scrolls, step } from "./codex_layout.part1.steps";

/** The message box's cap: 9.25rem at a 16 px root, or this share of the window, whichever is less. */
const CAP_REM = 9.25;
const ROOT_FONT_PX = 16;
const CAP_WINDOW_SHARE = 0.22;
/** Decimal places a laid-out length is compared to. */
const LENGTH_DIGITS = 3;

// --- Then: a long unbroken draft keeps the panel, the composer and Send inside the screen ------------------------
step(
  "the visitor types an unbroken {int} character address into the Codex message box",
  (length) => {
    // The Playwright adapter types the address and measures the boxes. The length is kept so the scenario reads as
    // the draft it names; the declared widths below are what keep a long line from widening the panel.
    remember("codexUnbrokenDraft", Number(length));
  },
);

/**
 *  The shell keeps the panel inside the window: a grid window pairs the conversation rail sidebar (a fixed-minimum
 * column no draft can widen) with the capped panel column, while a phone shell stacks the rail strip above the panel
 * instead of gridding them side by side.
 * @param {Environment} env - The viewport the page is laid out for.
 * @param {string} label - The window's name for failure messages.
 */
function expectShellWithinWindow(env: Environment, label: string): void {
  const shell = declarationsFor(".chat-shell", env);
  if (shell["display"] === "grid") {
    expect(shell["grid-template-columns"], label).toBe(
      "minmax(12rem, 16rem) minmax(0, 46rem)",
    );
  } else {
    expect(
      shell["display"],
      "the phone shell grids the rail beside the panel",
    ).toBe("block");
  }
}

step("the Codex chat panel is inside the screen", () => {
  // No shell column may grow to fit its content, and the panel keeps no automatic minimum width, so the
  // panel stays within the window whatever the draft holds.
  const env = laidOut();
  expectShellWithinWindow(env, "the shell's column is sized to its content");
  expect(
    declarationsFor(".chat-panel", env)["min-width"],
    "the panel keeps an automatic minimum width",
  ).toBe("0");
});

step(
  "the Send button is on screen and is not covered by the message box",
  () => {
    // The message box's inline size may not come from its content: with field-sizing the box would otherwise take the
    // width of its longest unbroken line and cover Send. Its width is the composer's cell, and Send keeps its column.
    const env = laidOut();
    expect(
      declarationsFor(".composer textarea", env)["contain"],
      "the message box's inline size comes from its content",
    ).toBe("inline-size");
    expect(
      declarationsFor(".composer", env)["grid-template-columns"],
      "the composer's columns",
    ).toBe("minmax(0, 1fr) auto");
  },
);

step("the Codex page does not scroll sideways", () => {
  // The page is as wide as its shell, and no shell column can grow past the window, so nothing overflows
  // sideways. The Playwright adapter compares the document's scroll width with its client width.
  expectShellWithinWindow(
    laidOut(),
    "the shell's column can grow past the window",
  );
});

function messageBoxCapPx(env: Environment): number {
  // Five lines of the 16 px body text at a 1.5 line height (7.5rem), plus the box's own padding and border (1.75rem),
  // or 22 percent of the window, whichever is less.
  return Math.min(CAP_REM * ROOT_FONT_PX, CAP_WINDOW_SHARE * env.height);
}

step(
  "the message box stops at its height cap and scrolls the rest of the draft",
  () => {
    // The cap is the value the stylesheet gives the box at this window's height. The draft that overflows it is
    // measured in Chromium by the Playwright adapter; removing the cap makes this step fail, because no value is left.
    const env = laidOut();
    const cap = pixels(
      declarationsFor(".composer textarea", env)["max-height"],
      "the message box cap",
      env,
    );
    expect(cap, "the message box cap").toBeCloseTo(
      messageBoxCapPx(env),
      LENGTH_DIGITS,
    );
  },
);

// --- Budget rows (chat.feature, the Rules "Codex chat conversation has most of a phone screen" and "Codex chat on touch
// and short screens"). The numeric budgets are measured in Chromium by `bnest-app-fe-e2e`: codex-phone-layout.steps.ts,
// codex_follow_layout.steps.ts and codex_header_access.steps.ts own the same step texts and hold the floors and limits
// in their own code. The Thens here prove what the declared rules and the production template give the layout: the
// conversation takes the room the header and the composer leave, neither of those grows, the panel is fixed to the
// window, and the composer follows the conversation. No height in pixels is asserted here.
export const CODEX_ROOM_TEMPLATE = [
  readFileSync(CODEX_TEMPLATE, "utf8"),
  // The shared composer renders the Send button after the textarea slot;
  // its source follows the call site, so fragment order still reads as
  // render order.
  readFileSync(
    path.join(path.dirname(CODEX_TEMPLATE), "../components/chat_components.ex"),
    "utf8",
  ),
].join("\n");

/**
 * Whether a declared flex value lets a box grow: the `flex-grow` of `flex`, or the `flex-grow` when it is declared.
 * @param {Readonly<Record<string, string>>} declared - The box's declarations.
 * @returns {boolean} Whether the box grows.
 */
export function growsIn(declared: Readonly<Record<string, string>>): boolean {
  const grow =
    declared["flex-grow"] ?? declared["flex"]?.split(/\s+/u)[0] ?? "0";
  return Number(grow) > 0;
}

/**
 * The place of a template fragment in chat_live.ex, failing when the fragment is missing.
 * @param {string} fragment - The template text to find.
 * @returns {number} Its index in the template.
 */
export function codexTemplateIndex(fragment: string): number {
  const index = CODEX_ROOM_TEMPLATE.indexOf(fragment);
  expect(index, `chat_live.ex has no ${fragment}`).toBeGreaterThanOrEqual(0);
  return index;
}

/** The header comes first, the conversation second and the composer last, in the template and in the page. */
export function headerConversationComposerInOrder(): void {
  const header = codexTemplateIndex('class="chat-header"');
  const conversation = codexTemplateIndex('id="chat-conversation"');
  const composer = codexTemplateIndex('class="composer"');
  expect(
    header < conversation && conversation < composer,
    "the header, the conversation and the composer are not in that order",
  ).toBe(true);
}

/**
 * The conversation takes the room left over and scrolls its own messages; the header and the composer do not grow.
 * @param {Environment} env - The viewport the page is laid out for.
 */
export function conversationTakesTheRoomLeft(env: Environment): void {
  const conversation = declarationsFor(".conversation", env);
  expect(
    growsIn(conversation),
    ".conversation does not take the room the header and the composer leave",
  ).toBe(true);
  expect(
    conversation["min-height"],
    ".conversation can be taller than its track",
  ).toBe("0");
  expect(
    scrolls(conversation, "y"),
    ".conversation does not scroll its messages",
  ).toBe(true);
  for (const selector of [".chat-header", ".composer"]) {
    expect(
      growsIn(declarationsFor(selector, env)),
      `${selector} grows into the room the conversation needs`,
    ).toBe(false);
  }
}

/**
 * The header keeps its controls on rows that wrap, so a narrow phone adds a row instead of shrinking a control.
 * @param {Environment} env - The viewport the page is laid out for.
 */
export function headerKeepsControlsOnRows(env: Environment): void {
  const header = declarationsFor(".chat-header", env);
  expect(
    header["flex-wrap"],
    "the header does not wrap its controls onto rows",
  ).toBe("wrap");
  expect(header["height"], "the header has a fixed height").toBe("auto");
}
