import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { waitForRoomReady } from "../support/family-chat-resume";
import {
  gateRoomSocket,
  recordCatchUps,
  watchSubscriptions,
} from "../support/family-chat-socket";
import type { SocketGate } from "../support/family-chat-socket";
import {
  asAnotherMember,
  focusedMessageId,
  loadOlderUntilRendered,
  messageById,
  postFiller,
  postMessage,
  QUOTE,
  scenario,
  uniqueBody,
  waitForMessage,
} from "../support/family-chat-reply";
import {
  ensureRoomOpen,
  replyAsAnotherMember,
  requireIdentity,
} from "../support/family-chat-reply-room";

// The reading half of family_chat.feature's reply rules: how a quote reaches
// the visitor on each arrival path, and the bounded jump back to what it
// quotes. Split from `family-chat-reply.steps.ts` purely to stay under this
// project's max-lines lint budget; the keyboard journey and the tab stop are
// in `family-chat-reply-keyboard.steps.ts`.

const { Given, Then, When } = createBdd();

// Filler that pushes a message out of the newest page, and two pages up.
const FILLER_PAST_NEWEST_PAGE = 55;
const FILLER_TWO_PAGES_UP = 110;
// Long enough for a live push to have landed, had there been a socket.
const LIVE_PUSH_WAIT_MS = 1500;
// The first socket and the one opened after it dropped.
const SOCKETS_AFTER_REOPEN = 2;
// The start of a quoted message that its quote shows.
const QUOTED_PREFIX_LENGTH = 40;

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A reply carries its quote through each arrival path
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Highlighting respects reduced motion
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The original is above the loaded window
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The original is already on screen

// --- Quotes on every arrival path ----------------------------------------

Given(
  "another member has replied to one of the visitor's messages",
  async ({ page, browser }) => {
    await ensureRoomOpen(page);
    scenario.targetBody = uniqueBody("Quoted original");
    // The visitor posts the original, so the name the quote must carry is
    // this scenario's own identity -- known here, rather than read back off
    // the page the assertion is meant to be judging.
    scenario.targetSender = requireIdentity().admin.username;
    scenario.targetId = await postMessage(page, scenario.targetBody);
    await waitForMessage(page, scenario.targetId);
    scenario.replyBody = uniqueBody("Quoting reply");
    scenario.replyId = await replyAsAnotherMember(
      browser,
      scenario.replyBody,
      scenario.targetId,
    );
  },
);

When(
  "the reply reaches the visitor through the first history page",
  async ({ page }) => {
    await page.reload();
    await waitForRoomReady(page);
    await waitForMessage(page, scenario.replyId);
  },
);

When(
  "the reply reaches the visitor through an older history page",
  async ({ page, browser }) => {
    // Push the reply out of the newest page, then walk back to it the way a
    // reader would -- through the room's own "load older" path, not by
    // re-querying for it.
    await asAnotherMember(browser, requireIdentity(), async (other) =>
      postFiller(other, FILLER_PAST_NEWEST_PAGE, "Filler"),
    );
    await page.reload();
    await waitForRoomReady(page);
    await loadOlderUntilRendered(page, scenario.replyId);
  },
);

When(
  "the reply reaches the visitor through the live subscription",
  async ({ page }) => {
    // The room was already open and subscribed when the reply committed, so
    // this arrival is the socket's, not a fetch's.
    await waitForMessage(page, scenario.replyId);
  },
);

/**
 * Reopens the room with its socket routed through a gate, and cuts that
 * socket once the room is subscribed on it -- a socket the room was really
 * receiving on, not its first connect.
 * @param {Page} page - The Family Chat page.
 * @returns {Promise<SocketGate>} The gate that holds the room's socket.
 */
async function openThenDropSubscribedSocket(page: Page): Promise<SocketGate> {
  const gate = await gateRoomSocket(page);
  const subscriptions = watchSubscriptions(page);
  await page.reload();
  await waitForRoomReady(page);
  // Ready comes before the room opens its socket and subscribes on it.
  await expect.poll(() => subscriptions.acknowledged).toBe(1);
  expect(gate.openedAt).toHaveLength(1);
  await gate.drop();
  return gate;
}

When(
  "the reply reaches the visitor through reconnect catch-up after a dropped socket",
  async ({ page, browser }) => {
    const catchUps = recordCatchUps(page);
    const gate = await openThenDropSubscribedSocket(page);

    // Committed while this browser holds no socket at all, so no live push
    // can bring it.
    scenario.replyBody = uniqueBody("Catch-up reply");
    scenario.replyId = await replyAsAnotherMember(
      browser,
      scenario.replyBody,
      scenario.targetId,
    );
    // Long enough for a live push to have landed, had there been a socket.
    await page.waitForTimeout(LIVE_PUSH_WAIT_MS);
    expect(await messageById(page, scenario.replyId).count()).toBe(0);
    expect(gate.openedAt).toHaveLength(1);

    gate.restore();
    await waitForMessage(page, scenario.replyId);
    // It arrived in a catch-up page, asked for after a new socket opened.
    expect(gate.openedAt.length).toBeGreaterThanOrEqual(SOCKETS_AFTER_REOPEN);
    const reopenedAt = gate.openedAt[1] ?? Number.POSITIVE_INFINITY;
    // Polled: the recorder notes a page once it has read the response body,
    // which can land a moment after the room has already drawn the reply.
    await expect
      .poll(() =>
        catchUps.some(
          (catchUp) =>
            catchUp.answeredAt >= reopenedAt &&
            catchUp.ids.includes(scenario.replyId),
        ),
      )
      .toBe(true);
  },
);

Then(
  "the reply renders a quote naming the original sender",
  async ({ page }) => {
    const quote = messageById(page, scenario.replyId).locator(QUOTE);
    await expect(quote).toBeVisible();
    // "Naming the original sender" is the whole claim; asserting only that
    // a quote is present would pass on a quote naming anybody.
    await expect(quote).toContainText(scenario.targetSender);
  },
);

Then("the quote shows the original message text", async ({ page }) => {
  await expect(
    messageById(page, scenario.replyId).locator(QUOTE),
  ).toContainText(scenario.targetBody.slice(0, QUOTED_PREFIX_LENGTH));
});

// --- Jumping to the original ---------------------------------------------

Given(
  "a reply and the message it quotes are both loaded",
  async ({ page, browser }) => {
    await ensureRoomOpen(page);
    scenario.targetBody = uniqueBody("Jump original");
    scenario.targetId = await postMessage(page, scenario.targetBody);
    scenario.replyBody = uniqueBody("Jump reply");
    scenario.replyId = await replyAsAnotherMember(
      browser,
      scenario.replyBody,
      scenario.targetId,
    );
    await page.reload();
    await waitForRoomReady(page);
    await waitForMessage(page, scenario.replyId);
    await waitForMessage(page, scenario.targetId);
  },
);

Given(
  "a reply quotes a message two older pages above the loaded window",
  async ({ page, browser }) => {
    await ensureRoomOpen(page);
    scenario.targetBody = uniqueBody("Distant original");
    scenario.targetId = await postMessage(page, scenario.targetBody);
    await asAnotherMember(browser, requireIdentity(), async (other) =>
      postFiller(other, FILLER_TWO_PAGES_UP, "Distance"),
    );
    scenario.replyBody = uniqueBody("Distant reply");
    scenario.replyId = await replyAsAnotherMember(
      browser,
      scenario.replyBody,
      scenario.targetId,
    );
    await page.reload();
    await waitForRoomReady(page);
    await waitForMessage(page, scenario.replyId);
    // The premise of the scenario, asserted rather than assumed: the target
    // really is outside the loaded window.
    await expect(messageById(page, scenario.targetId)).toHaveCount(0);
  },
);

When("the visitor activates the quote", async ({ page }) => {
  await messageById(page, scenario.replyId).locator(QUOTE).click();
});

Then("the history scrolls to the original message", async ({ page }) => {
  await expect(messageById(page, scenario.targetId)).toBeInViewport();
});

Then("that message is highlighted", async ({ page }) => {
  await expect(messageById(page, scenario.targetId)).toHaveAttribute(
    "data-jump-highlight",
    /.+/u,
  );
});

Then("keyboard focus moves to it", async ({ page }) => {
  await expect.poll(async () => focusedMessageId(page)).toBe(scenario.targetId);
});

Then(
  "older pages are loaded until the original is present",
  async ({ page }) => {
    await expect(messageById(page, scenario.targetId)).toHaveCount(1, {
      timeout: 20_000,
    });
  },
);

Then("the history scrolls to it", async ({ page }) => {
  await expect(messageById(page, scenario.targetId)).toBeInViewport();
});

// --- Reduced motion -------------------------------------------------------

Given("the visitor's system requests reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

When("the visitor jumps to a quoted message", async ({ page, browser }) => {
  await ensureRoomOpen(page);
  scenario.targetBody = uniqueBody("Reduced motion original");
  scenario.targetId = await postMessage(page, scenario.targetBody);
  scenario.replyBody = uniqueBody("Reduced motion reply");
  scenario.replyId = await replyAsAnotherMember(
    browser,
    scenario.replyBody,
    scenario.targetId,
  );
  await page.reload();
  await waitForRoomReady(page);
  await waitForMessage(page, scenario.replyId);
  await messageById(page, scenario.replyId).locator(QUOTE).click();
});

Then("the message is marked without an animated pulse", async ({ page }) => {
  const target = messageById(page, scenario.targetId);
  await expect(target).toHaveAttribute("data-jump-highlight", /.+/u);
  // The computed style under a real media query, which is the only place
  // `prefers-reduced-motion` actually resolves.
  const animationName = await target.evaluate(
    (element) => globalThis.getComputedStyle(element).animationName,
  );
  expect(animationName).toBe("none");
});
