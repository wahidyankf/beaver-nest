import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import {
  attemptsFor,
  delivery,
  expectCommitted,
  interfereWithSends,
  expectRowStatus,
  pendingRow,
  sendThroughComposer,
  stopInterfering,
} from "../support/family-chat-delivery";
import {
  currentUserId,
  expectStored,
  roomNamespace,
  storedOutboxRows,
} from "../support/family-chat-outbox-store";
import { waitForRoomReady } from "../support/family-chat-resume";
import { uniqueBody } from "../support/family-chat-reply";
import { ensureRoomOpen } from "../support/family-chat-reply-room";

// Steps for family_chat.feature's delivery rules in a real browser: a send's status,
// a rejected send, the per-room queue bound, resuming a closed session's
// queue, the online event, the backoff sequence, and the seven-day expiry (in
// `family-chat-expiry.steps.ts`). Each
// is the real room's outbox against the real server, with only the network
// between them changed (`interfereWithSends`).

const { Given, Then, When } = createBdd();

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A 101st waiting message in one room is refused with a retry-or-discard hint
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A waiting message is sent as soon as the connection returns
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Each failed automatic retry waits longer than the last, up to one minute
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Reopening the app resumes queued sends

// The backoff starts at 1 s and doubles for each of the first five waits.
const FIRST_BACKOFF_MS = 1000;
const BACKOFF_FACTOR = 2;
const BACKOFF_WAITS = 5;
const BACKOFF_BASES_MS = Array.from(
  { length: BACKOFF_WAITS },
  (_unused, index) => FIRST_BACKOFF_MS * BACKOFF_FACTOR ** index,
);
// The longest any backoff wait may grow.
const MAX_BACKOFF_MS = 60_000;
// Each wait is jittered to between 0.8 and 1.2 of its base.
const JITTER_FLOOR = 0.8;
const JITTER_CEILING = 1.2;
// After four failures the next automatic try is 8 s (at least 6.4 s) away.
const FAILURES_BEFORE_LONG_WAIT = 4;
const LONG_WAIT_BASE_MS = 8000;
// Five failures and the attempt that follows them.
const ATTEMPTS_AFTER_FIVE_FAILURES = 6;
// A retry this soon after coming online is the online reaction, not the timer.
const ONLINE_RETRY_WITHIN_MS = 1500;
// A slow network, so "Sending" is on screen long enough to be read.
const SLOW_SEND_MS = 2000;
// The outbox of one room holds at most 100 messages.
const OUTBOX_CAPACITY = 100;
// How long each wait for send attempts may take.
const LONG_WAIT_TIMEOUT_MS = 20_000;
const ONLINE_RETRY_TIMEOUT_MS = 2000;
const FIVE_FAILURES_TIMEOUT_MS = 60_000;
// Time between the browser's request and this process seeing it, either
// side of a wait.
const OBSERVATION_SLACK_MS = 400;
const QUIET_WINDOW_MS = 3500;

let onlineAt = 0;
let attemptsBeforeOnline = 0;

/**
 * Holds the scenario until `count` sends of `body` have been attempted.
 * @param {Page} page - The Family Chat page whose sends are counted.
 * @param {string} body - The message body.
 * @param {number} count - The number of attempts to wait for.
 * @param {number} timeout - How long to wait, in milliseconds.
 */
async function awaitAttempts(
  page: Parameters<typeof attemptsFor>[0],
  body: string,
  count: number,
  timeout: number,
): Promise<void> {
  await expect
    .poll(() => attemptsFor(page, body).length, { timeout })
    .toBeGreaterThanOrEqual(count);
}

// --- Online send status ----------------------------------------------------

When(
  "the visitor sends the family chat message {string}",
  async ({ page }, body: string) => {
    await waitForRoomReady(page);
    await interfereWithSends(page, SLOW_SEND_MS);
    await sendThroughComposer(page, body);
  },
);

When(
  "the visitor sends a family chat message the server rejects as invalid",
  async ({ page }) => {
    await waitForRoomReady(page);
    await interfereWithSends(page, "reject");
    await sendThroughComposer(page, uniqueBody("Rejected send"));
  },
);

Then("no automatic retry is attempted", async ({ page }) => {
  const attempts = attemptsFor(page, delivery.body);
  expect(attempts.map((attempt) => attempt.errorCode)).toEqual([
    "VALIDATION_FAILED",
  ]);
  // Longer than the first two retry waits together could ever be.
  await page.waitForTimeout(QUIET_WINDOW_MS);
  expect(attemptsFor(page, delivery.body)).toHaveLength(1);
  await expectRowStatus(page, delivery.body, "Couldn't send");
});

// --- Bounded per-room outbox ----------------------------------------------

Given(
  "the visitor already has {int} messages waiting to send in this room",
  async ({ page }, count: number) => {
    await waitForRoomReady(page);
    await interfereWithSends(page, "abort");
    const prefix = uniqueBody("Queued");
    for (let index = 0; index < count; index += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each message is composed and sent before the next, as a member would.
      await sendThroughComposer(page, `${prefix} ${index}`);
    }
    const namespace = roomNamespace(await currentUserId(page));
    await expect
      .poll(
        async () => {
          const rows = await storedOutboxRows(page);
          return rows.filter((row) => row.namespace === namespace).length;
        },
        { timeout: 30_000 },
      )
      .toBe(count);
  },
);

When("the visitor attempts to queue one more message", async ({ page }) => {
  await sendThroughComposer(page, uniqueBody("One more message"));
});

Then("the new message is not queued", async ({ page }) => {
  await expect(pendingRow(page, delivery.body)).toHaveCount(0);
  const namespace = roomNamespace(await currentUserId(page));
  const storedRows = await storedOutboxRows(page);
  const rows = storedRows.filter((row) => row.namespace === namespace);
  expect(rows).toHaveLength(OUTBOX_CAPACITY);
  expect(rows.some((row) => row.body === delivery.body)).toBe(false);
  expect(attemptsFor(page, delivery.body)).toHaveLength(0);
});

Then(
  "the composer explains the retry-or-discard remediation",
  async ({ page }) => {
    const remediation = page.locator('[data-role="family-chat-remediation"]');
    await expect(remediation).toBeVisible();
    await expect(remediation).toContainText(/retry/iu);
    await expect(remediation).toContainText(/discard/iu);
  },
);

// --- Resume and the online event ------------------------------------------

Given(
  "the visitor has a queued message left over from a closed session",
  async ({ page }) => {
    await ensureRoomOpen(page);
    await interfereWithSends(page, "abort");
    await sendThroughComposer(page, uniqueBody("Left over"));
    await expectStored(page, delivery.body);
    // The session ends: its document, and every timer and socket it held,
    // are gone before the network comes back.
    await page.goto("about:blank");
    await stopInterfering(page);
  },
);

Then(
  "the queued message resumes toward Sent without visitor action",
  async ({ page }) => {
    await expectCommitted(page, delivery.body);
  },
);

Given(
  "a queued message shows status {string}",
  async ({ page }, status: string) => {
    await waitForRoomReady(page);
    await interfereWithSends(page, "abort");
    await sendThroughComposer(page, uniqueBody("Backing off"));
    await awaitAttempts(
      page,
      delivery.body,
      FAILURES_BEFORE_LONG_WAIT,
      LONG_WAIT_TIMEOUT_MS,
    );
    await stopInterfering(page);
    await expectRowStatus(page, delivery.body, status);
  },
);

When("the device reports it is back online", async ({ page }) => {
  // The browser's own connectivity flips, so the event the room hears is
  // the one Chromium fires, not one dispatched by the test. Coming back
  // online is the only event this can produce.
  attemptsBeforeOnline = attemptsFor(page, delivery.body).length;
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  onlineAt = Date.now();
});

Then(
  "the message starts sending at once and reaches status {string} without waiting out the countdown",
  async ({ page }, status: string) => {
    expect(status).toBe("Sent");
    const before = attemptsBeforeOnline;
    await awaitAttempts(
      page,
      delivery.body,
      before + 1,
      ONLINE_RETRY_TIMEOUT_MS,
    );
    const retry = attemptsFor(page, delivery.body)[before];
    const lastFailure = attemptsFor(page, delivery.body)[before - 1];
    if (!retry || !lastFailure) {
      throw new Error("no retry was attempted");
    }
    expect(retry.at - onlineAt).toBeLessThan(ONLINE_RETRY_WITHIN_MS);
    // Well before the earliest moment the backoff timer could have fired.
    expect(retry.at - lastFailure.at).toBeLessThan(
      JITTER_FLOOR * LONG_WAIT_BASE_MS,
    );
    await expectCommitted(page, delivery.body);
  },
);

When(
  "a queued message fails five times with a retryable result",
  async ({ page }) => {
    await waitForRoomReady(page);
    await interfereWithSends(page, "abort");
    await sendThroughComposer(page, uniqueBody("Five failures"));
    await awaitAttempts(
      page,
      delivery.body,
      ATTEMPTS_AFTER_FIVE_FAILURES,
      FIVE_FAILURES_TIMEOUT_MS,
    );
  },
);

Then(
  "the shown waits grow roughly 1, 2, 4, 8, 16 seconds and never exceed 60 seconds",
  ({ page }) => {
    const times = attemptsFor(page, delivery.body).map((attempt) => attempt.at);
    const waits = BACKOFF_BASES_MS.map(
      (_base, index) => (times[index + 1] ?? 0) - (times[index] ?? 0),
    );
    for (const [index, base] of BACKOFF_BASES_MS.entries()) {
      const wait = waits[index] ?? 0;
      expect(
        wait,
        `wait ${index + 1} of ${JSON.stringify(waits)}`,
      ).toBeGreaterThanOrEqual(JITTER_FLOOR * base - OBSERVATION_SLACK_MS);
      expect(
        wait,
        `wait ${index + 1} of ${JSON.stringify(waits)}`,
      ).toBeLessThanOrEqual(
        Math.min(JITTER_CEILING * base, MAX_BACKOFF_MS) + OBSERVATION_SLACK_MS,
      );
    }
  },
);
