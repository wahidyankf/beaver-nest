import { expect } from "vitest";
import { currentRegion, openRegion } from "./support/scroll_scene";
import {
  contrastRatio,
  declarationsFor,
  hexOf,
  resolveVars,
} from "../support/shipped_css";
import { remember, recall } from "./support/scenario_memory";
import {
  CONVERSATION_BOX_PX,
  CORAL_RING,
  LONG_CONVERSATION_PX,
  laidOut,
  pixels,
  scrolls,
  step,
} from "./codex_layout.part1.steps";
import { ringOf } from "./codex_layout.part2.steps";
import { TEXT_CONTRAST_MIN } from "../support/wcag_contrast";

/** The least share of the column, in percent, the bubble around a drawn diagram takes. */
const DIAGRAM_BUBBLE_MIN_PERCENT = 80;

step(
  "a focused table and a focused code block show the coral focus ring",
  () => {
    for (const selector of [
      ".markdown-body table:focus-visible",
      ".markdown-body pre:focus-visible",
    ]) {
      expect(ringOf(selector), `${selector} focus ring`).toBe(CORAL_RING);
    }
  },
);

step("a focused diagram source shows the coral focus ring", () => {
  expect(
    ringOf(".bnest-diagram-source summary:focus-visible"),
    "the diagram source focus ring",
  ).toBe(CORAL_RING);
});

// --- Then: a conversation that keeps room on a small screen, and a panel bounded by the window --------------------
/** The touch target every header control keeps (the touch rules above), counted as one row of the header. */
export const CONTROL_ROW_PX = 44;

/**
 * A percentage in a declared value, as a number (`86%` is 86); NaN when the value is not a percentage.
 * @param {string | undefined} value - The declared value.
 * @returns {number} The percentage, or NaN.
 */
function percentOf(value: string | undefined): number {
  const match = /^(?<percent>\d+(?:\.\d+)?)%$/u.exec(
    resolveVars(value ?? "").trim(),
  );
  return match ? Number(match[1]) : Number.NaN;
}

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex panel fits the window on a tablet, a landscape phone and a desktop
step("the Codex panel is no taller than the window", () => {
  const env = laidOut();
  const height = pixels(
    declarationsFor(".chat-panel", env)["height"],
    "the Codex panel height",
    env,
  );
  expect(
    height,
    `the panel is ${height} px on a ${env.height} px window`,
  ).toBeLessThanOrEqual(env.height);
});

step("the conversation holds three long Codex replies", () => {
  openRegion(LONG_CONVERSATION_PX, CONVERSATION_BOX_PX);
});

step("the conversation scrolls inside the panel", () => {
  const env = laidOut();
  const declared = declarationsFor(".conversation", env);
  expect(scrolls(declared, "y"), "the conversation does not scroll").toBe(true);
  // The conversation really overflows its box (the scene holds the three replies), so the scroll has content to show.
  const { metrics } = currentRegion();
  expect(
    metrics.content,
    "the conversation is not taller than its box",
  ).toBeGreaterThan(metrics.box);
  expect(
    pixels(declared["min-height"] ?? "0", "the conversation min-height", env),
    "the conversation cannot shrink",
  ).toBe(0);
});

step(
  "the reply bubble takes at least 80 percent of the conversation width",
  () => {
    const env = laidOut();
    const share = percentOf(
      declarationsFor(".message-assistant:has(.bnest-diagram-canvas)", env)[
        "width"
      ],
    );
    expect(
      share,
      "the bubble around a drawn diagram is not a share of the column",
    ).toBeGreaterThanOrEqual(DIAGRAM_BUBBLE_MIN_PERCENT);
  },
);

step(
  "the repository write toggle text has a contrast ratio of at least 4.5 to 1",
  () => {
    // The pill is checked in both states: its text on its paper (read-only) and on its coral-ink (writes enabled).
    const env = laidOut();
    for (const selector of [
      ".repository-access-badge",
      ".repository-access-badge-write",
    ]) {
      const declared = declarationsFor(selector, env);
      const ratio = contrastRatio(
        hexOf(declared["color"] ?? ""),
        hexOf(declared["background"] ?? ""),
      );
      expect(ratio, `${selector} text contrast`).toBeGreaterThanOrEqual(
        TEXT_CONTRAST_MIN,
      );
    }
  },
);

// --- Then: the header row on a landscape phone and a narrow phone, and the composer's cap ------------------------
/** One line of Chrome's default text in a header control, with its padding and border, as the e2e's one-line bound. */
export const LINE_OF_TEXT_PX = 24;

export const COMPOSER_LABEL_PX = 20;

export const CONVERSATION_SHARE_CAPPED = 0.25;

/**
 * The composer draft's line count for the scenario, as the step before it recorded it.
 * @returns {number} The number of lines.
 */
export function draftLines(): number {
  return recall<number>("codexDraftLines");
}

step(
  "the visitor types a draft of {int} lines into the Codex message box",
  (count) => {
    // The message box grows with the draft in the browser (field-sizing) and is capped by the window's height. The
    // measured growth is the Playwright adapter's; here the draft's line count is kept for the budget.
    remember("codexDraftLines", Number(count));
  },
);
