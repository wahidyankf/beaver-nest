// Plain Vitest unit coverage for `js/family_chat/focus_reveal.js`: how far the history scrolls when a keyboard move
// lands focus on a message. ADR 003, Decision 6 owns the rule; this file pins its geometry.
//
// The function reads only `getBoundingClientRect()` and `scrollTop`, so the fakes below are the whole contract. A
// real layout is FE_E2E's (`family-chat-history-scroll.steps.ts`), which proves the same rows in Chromium.

import { asDouble } from "../../support/boundary";
import { describe, expect, it } from "vitest";
import { revealInHistory } from "../../../js/family_chat/focus_reveal.js";

// The history's window: 100 to 500 on screen, 400 px tall.
const FRAME = { bottom: 500, height: 400, top: 100 };

// Where the history is scrolled before each reveal.
const START = 300;

function rect(
  top: number,
  height: number,
): { top: number; bottom: number; height: number } {
  return { bottom: top + height, height, top };
}

/**
 * A scroller whose frame is `FRAME` and whose content is scrolled to `scrollTop`.
 *
 * @param {number} scrollTop - How far the content is scrolled, in pixels.
 * @returns {object} The scroller double.
 */
function scroller(scrollTop: number): {
  scrollTop: number;
  getBoundingClientRect: () => { top: number; bottom: number; height: number };
} {
  return {
    getBoundingClientRect: () => rect(FRAME.top, FRAME.height),
    scrollTop,
  };
}

/**
 * A message at a given screen position, measured by its own rectangle.
 *
 * @param {number} top - The top edge on screen, in pixels.
 * @param {number} height - The height, in pixels.
 * @returns {object} The message double.
 */
function message(
  top: number,
  height: number,
): {
  getBoundingClientRect: () => { top: number; bottom: number; height: number };
} {
  return { getBoundingClientRect: () => rect(top, height) };
}

/**
 * Runs the reveal and returns where the history scrolled to.
 *
 * @param {{ top: number, height: number }} row - The top edge and height of the message to reveal.
 * @param {number} scrollTop - Where the history is scrolled to before the reveal.
 * @returns {number} The history's scroll position after the reveal.
 */
function revealed(
  row: Readonly<{ top: number; height: number }>,
  scrollTop: number,
): number {
  const history = scroller(scrollTop);
  revealInHistory(
    asDouble<HTMLElement>(message(row.top, row.height)),
    asDouble<HTMLElement>(history),
  );
  return history.scrollTop;
}

describe("revealInHistory", () => {
  it("scrolls a message above the window to the window's top edge", () => {
    // The message spans 40 to 80, so the history moves up 60 px to bring its top to 100.
    const topAligned = 240;
    expect(revealed({ height: 40, top: 40 }, START)).toBe(topAligned);
  });

  it("scrolls a message below the window to the window's bottom edge", () => {
    // The message spans 520 to 560, so the history moves down 60 px to bring its bottom to 500.
    const bottomAligned = 360;
    expect(revealed({ height: 40, top: 520 }, START)).toBe(bottomAligned);
  });

  it("aligns the top of a message taller than the window, even when its top is already inside", () => {
    // The message spans 150 to 750. Aligning its bottom would push its top above the window, so the top is
    // aligned: the history moves 50 px, and the first lines of the message show.
    const topAligned = 350;
    expect(revealed({ height: 600, top: 150 }, START)).toBe(topAligned);
  });

  it("aligns the top of a taller-than-window message that starts above the window", () => {
    // The message spans 40 to 640, so the history moves up 60 px to bring its top to 100.
    const topAligned = 240;
    expect(revealed({ height: 600, top: 40 }, START)).toBe(topAligned);
  });

  it("leaves the history alone when the message is already fully visible", () => {
    // The message spans 200 to 240, well inside the window, so a reader who is reading is not moved.
    expect(revealed({ height: 40, top: 200 }, START)).toBe(START);
  });

  it("leaves the history alone when the message's bottom edge sits exactly on the window's bottom edge", () => {
    // The message spans 460 to 500, touching the bottom edge: it is visible, so nothing scrolls.
    expect(revealed({ height: 40, top: 460 }, START)).toBe(START);
  });
});
