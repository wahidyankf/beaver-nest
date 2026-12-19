// The gestures family_chat.feature's reply scenarios need from a real
// browser: a held pointer whose event stream the application actually sees,
// and the keyboard route to the same menu.
//
// Split from `family-chat-reply.ts` because that file reached its 300-line
// budget, and because these three are the only helpers here that depend on
// a live layout settling rather than on the room's markup.

import type { Locator, Page } from "@playwright/test";

export const MESSAGE = "[data-role=family-chat-message]";

const MENU = "[data-role=family-chat-message-actions]";

/** How long past the hold threshold the pointer may wait for the menu. */
const HOLD_SETTLE_MS = 2000;
// A message's box is read up to this many times, this far apart, until two reads agree.
const BOX_READS = 40;
const BOX_READ_INTERVAL_MS = 50;
// The press lands at the middle of the message's box.
const MIDDLE = 2;

export function messageById(page: Page, messageId: string): Locator {
  return page.locator(`${MESSAGE}[data-message-id="${messageId}"]`);
}

/**
 * The press-and-hold gesture, as a real pointer event stream rather than a
 * synthesised one: `mouse.down`, a wait longer than the 500 ms threshold
 * with the pointer genuinely held, then `mouse.up`.
 */
/**
 * The element's box once two consecutive reads agree, so a press is aimed at
 * where the message is rather than where it was.
 *
 * @param {Locator} locator - The element to measure.
 * @returns {Promise<{ height: number; width: number; x: number; y: number }>} The element's settled box.
 */
async function settledBoundingBox(
  locator: Locator,
): Promise<{ height: number; width: number; x: number; y: number }> {
  let previous = await locator.boundingBox();
  for (let attempt = 0; attempt < BOX_READS; attempt += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each read must follow the one it is compared against.
    await locator.page().waitForTimeout(BOX_READ_INTERVAL_MS);
    // oxlint-disable-next-line eslint/no-await-in-loop -- same.
    const current = await locator.boundingBox();
    if (
      previous &&
      current &&
      previous.x === current.x &&
      previous.y === current.y &&
      previous.height === current.height
    ) {
      return current;
    }
    previous = current;
  }
  throw new Error("message box never settled");
}

export async function pressAndHold(
  page: Page,
  messageId: string,
  holdMs: number,
): Promise<void> {
  const message = messageById(page, messageId);
  await message.scrollIntoViewIfNeeded();
  // A box read while the room is still settling is a box the press misses:
  // the room scrolls itself on resume, on a newly rendered page, and on an
  // arrival, and a pointer put down on the coordinates a message used to
  // occupy lands on whatever is there now -- which opens no menu at all,
  // and reports as "the menu never opened". Two agreeing reads mean the
  // layout has stopped moving.
  const box = await settledBoundingBox(message);
  const x = box.x + box.width / MIDDLE;
  const y = box.y + box.height / MIDDLE;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(holdMs);
  // Releasing a fixed few milliseconds after the threshold races the
  // application's own `setTimeout(HOLD_DURATION_MS)`: the release calls
  // `gesture.end()`, which clears that timer, so any event-loop delay
  // longer than the margin means the menu never opens. A 50 ms margin
  // survived a quiet machine and lost roughly one run in twelve under a
  // full suite -- with no `pointercancel` and no DOM mutation in the
  // trace, only a timer that had not fired yet. The pointer therefore
  // stays down until the menu appears, which is what a person holding a
  // message does; `holdMs` remains the minimum it is held for, and a hold
  // that genuinely opens nothing still releases and still fails the
  // assertion that follows.
  try {
    await page.locator(MENU).waitFor({
      state: "visible",
      timeout: HOLD_SETTLE_MS,
    });
  } catch {
    // A hold that opens nothing still has to release, so the assertion
    // that follows reports the closed menu rather than this timeout.
  }
  await page.mouse.up();
}

export async function openMenuWithKeyboard(
  page: Page,
  messageId: string,
): Promise<void> {
  await messageById(page, messageId).focus();
  await page.keyboard.press("Enter");
}
