import type { Page } from "@playwright/test";
import { openFamilyChatRoom, ROOM_ROUTE } from "./family-chat";
import { waitForRoomReady } from "./family-chat-resume";
import {
  trackRoomSubscription,
  waitForRoomSubscribed,
} from "./family-chat-socket";
import {
  asAnotherMember,
  postMessage,
  waitForMessage,
} from "./family-chat-reply";
import type { InstanceIdentities } from "./instance-identities";

// The room-lifecycle half of the reply scenarios' support: who the visitor
// is, and how a scenario gets a committed message to act on. Split from
// `family-chat-reply.ts` purely to stay under this project's max-lines lint
// budget.

let identity: InstanceIdentities | null = null;

export function requireIdentity(): InstanceIdentities {
  if (!identity) {
    throw new Error("no family chat visitor has opened the room");
  }
  return identity;
}

/**
 * A scenario gets its own instance and browser page, so the room is opened once per scenario. A later step
 * of the same scenario that finds the room already open must not log in again: doing so would discard the
 * read position and socket state the earlier step established.
 *
 * @param {Page} page - The member's page.
 */
export async function ensureRoomOpen(page: Page): Promise<void> {
  if (page.url().includes(ROOM_ROUTE)) {
    await waitForRoomReady(page);
    await waitForRoomSubscribed(page);
    return;
  }
  trackRoomSubscription(page);
  identity = await openFamilyChatRoom(page);
  await waitForRoomSubscribed(page);
}

/**
 * A committed message from another member, present in the rendered window.
 *
 * @param {Page} page - The first member's page.
 * @param {Parameters<typeof asAnotherMember>[0]} browser - The browser to open the other member in.
 * @param {string} body - The message body.
 * @returns {Promise<string>} The committed server id of the message.
 */
export async function seedOtherMemberMessage(
  page: Page,
  browser: Parameters<typeof asAnotherMember>[0],
  body: string,
): Promise<string> {
  const id = await asAnotherMember(browser, requireIdentity(), async (other) =>
    postMessage(other, body),
  );
  await waitForMessage(page, id);
  return id;
}

/**
 * A reply from another member to `targetId`, committed but not awaited.
 *
 * @param {Parameters<typeof asAnotherMember>[0]} browser - The browser to open the other member in.
 * @param {string} body - The reply body.
 * @param {string} targetId - The id of the message replied to.
 * @returns {Promise<string>} The committed server id of the reply.
 */
export async function replyAsAnotherMember(
  browser: Parameters<typeof asAnotherMember>[0],
  body: string,
  targetId: string,
): Promise<string> {
  return asAnotherMember(browser, requireIdentity(), async (other) =>
    postMessage(other, body, targetId),
  );
}

/**
 * Focuses the last operable control that comes before the history in tab order. Which control that is depends on
 * the room: "Load older messages" is that control only while an earlier page exists, and a room that fits in one
 * page disables it, so the control before the history is then the one ahead of it. Throws when none is found.
 *
 * @param {Page} page - The page showing the room.
 */
export async function focusControlBeforeHistory(page: Page): Promise<void> {
  // The room's first render replaces the history's rows. A focus set before that render lands on a row that is then
  // removed, and focus falls to the page body, so the room is waited for first.
  await waitForRoomReady(page);
  await waitForRoomSubscribed(page);
  const focused = await page.evaluate(() => {
    const history = document.querySelector('[data-role="family-chat-history"]');
    if (!history) {
      return false;
    }
    const operable = [
      ...document.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
      ),
    ];
    // Document order, so "before the history" is an index comparison.
    const documentOrder = [...document.querySelectorAll("*")];
    const historyIndex = documentOrder.indexOf(history);
    const ahead = operable.filter(
      (control) =>
        !history.contains(control) &&
        control.tabIndex >= 0 &&
        control.getClientRects().length > 0 &&
        documentOrder.indexOf(control) < historyIndex,
    );
    const before = ahead.at(-1);
    before?.focus();
    return before !== undefined && document.activeElement === before;
  });
  if (!focused) {
    throw new Error("no operable control comes before the history");
  }
}
