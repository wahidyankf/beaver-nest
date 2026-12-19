import { STATUS } from "../../js/family_chat/outbox.js";
import {
  activePage,
  device,
  namespaceOf,
  openRoomPage,
  otherMember,
  reloadPage,
  requireRow,
  rowFor,
  sendThroughComposer,
  server,
  settle,
  shownStatus,
  useVisitor,
  visitor,
  waitFor,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  advanceToNextTimer,
  attemptsFor,
  clientMessageId,
  ensureConversation,
  assertThat,
  expectStatus,
  reopenRoom,
  step,
} from "./family_chat_steps_base.steps";

/** One second, one minute, and the ten minutes a stalled queue is left alone for, in milliseconds. */
const SECOND_MS = 1000;
const MINUTE_MS = 60_000;
const TEN_MINUTES_MS = 600_000;
/** The send failures a scenario lets happen before the queue gives up retrying. */
const FAILED_SENDS = 5;
/** How far a shown wait may stray from its backoff base: the client adds 20 percent jitter either way. */
const JITTER_LOW = 0.8;
const JITTER_HIGH = 1.2;
/** A week, the age past which a queued message counts as stale. */
const STALE_DAYS = 7;
/** The backoff bases the shown waits follow: one second, doubling for each failure (1, 2, 4, 8, and 16 seconds). */
const BACKOFF_GROWTH = 2;
const BACKOFF_BASES_MS = Array.from(
  { length: FAILED_SENDS },
  (_unused, failure) => SECOND_MS * BACKOFF_GROWTH ** failure,
);

// --- Rule: Resume, online reaction, backoff, and seven-day expiry ------------------

const DAY_MS = 86_400_000;

/**
 * A row a tab closed earlier left in IndexedDB, in the shape it writes.
 * @param {string} id - The row's client message id.
 * @param {string} body - The message text.
 * @param {number} createdAgoMs - How long ago the row was written.
 */
function seedQueuedRow(id: string, body: string, createdAgoMs: number): void {
  const { now } = device();
  device().persistence.seed(namespaceOf(visitor()), {
    attempt: 1,
    body,
    clientMessageId: id,
    createdAt: now - createdAgoMs,
    nextRetryAt: now + SECOND_MS,
    retryCount: 0,
    status: STATUS.RETRYING,
  });
  remember("clientMessageId", id);
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Reopening the app resumes queued sends
step("the visitor has a queued message left over from a closed session", () => {
  ensureConversation();
  seedQueuedRow(
    "a1b2c3d4-0000-4000-8000-000000000040",
    "Left over from a closed tab",
    MINUTE_MS,
  );
});

step("the visitor reopens {string}", async (pathname) => {
  await reopenRoom(pathname);
});

step(
  "the queued message resumes toward Sent without visitor action",
  async () => {
    // Nothing is pressed between the reopen and this: whatever sends it is
    // the room's own resume.
    await expectStatus(clientMessageId(), STATUS.SENT);
    assertThat(
      attemptsFor(clientMessageId()).length > 0,
      "the left-over message never reached the server",
    );
  },
);

step("a fresh visitor opens {string}", async (pathname) => {
  useVisitor(otherMember("Fresh"));
  ensureConversation();
  await openRoomPage({ pathname });
});

step("the visitor reloads the page", async () => {
  await reloadPage();
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A queued message survives a real browser reload while offline
step("the message is durably queued for a closed tab to resume", async () => {
  const id = clientMessageId();
  const stored = device()
    .persistence.rowsFor(namespaceOf(visitor()))
    .some((row) => row.clientMessageId === id);
  assertThat(
    stored,
    "the queued message has no row in the device's outbox store",
  );
  // This page's runtime is new: the row it renders came back from storage.
  await waitFor(() => rowFor(id) !== null, "the reloaded room to show it");
  assertThat(
    shownStatus(requireRow(id)) !== STATUS.SENT,
    "the message was already sent",
  );
});

step("a queued message shows status {string}", async (status) => {
  server().setSendOutcome(visitor().id, "offline");
  const id = await sendThroughComposer("Waiting for the network");
  assertThat(id !== null, "the room refused to queue the message");
  remember("clientMessageId", id);
  await expectStatus(id ?? "", status);
  const page = activePage();
  const due = page.clock.nextDueAt();
  assertThat(
    due !== null && due > page.clock.now(),
    "the message has no backoff timer pending",
  );
  remember("attemptsBefore", attemptsFor(id ?? "").length);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A waiting message is sent as soon as the connection returns
step("the device reports it is back online", async () => {
  const page = activePage();
  server().setSendOutcome(visitor().id, "commit");
  remember("eventAt", page.clock.now());
  page.window.dispatchEvent(new page.window.Event("online"));
  await settle();
});

step(
  "the message starts sending at once and reaches status {string} without waiting out the countdown",
  async (status) => {
    const attempts = attemptsFor(clientMessageId());
    const before = recall<number>("attemptsBefore");
    assertThat(
      attempts.length === before + 1,
      `the online event led to ${attempts.length - before} attempts`,
    );
    assertThat(
      attempts.at(-1)?.at === recall<number>("eventAt"),
      "the retry waited for its backoff timer instead",
    );
    await expectStatus(clientMessageId(), status);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Each failed automatic retry waits longer than the last, up to one minute
step("a queued message fails five times with a retryable result", async () => {
  const page = activePage();
  server().setSendOutcome(visitor().id, "offline");
  const id = await sendThroughComposer("Retry me");
  assertThat(id !== null, "the room refused to queue the message");
  const waits: number[] = [];
  for (let failure = 1; failure <= FAILED_SENDS; failure += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each result is recorded in order and feeds the next step
    await waitFor(
      () => attemptsFor(id ?? "").length === failure,
      `attempt ${failure}`,
    );
    // oxlint-disable-next-line eslint/no-await-in-loop -- each result is recorded in order and feeds the next step
    await expectStatus(id ?? "", STATUS.RETRYING);
    const failedAt = attemptsFor(id ?? "").at(-1)?.at ?? 0;
    const due = page.clock.nextDueAt();
    if (due === null) {
      throw new Error(`no retry was scheduled after failure ${failure}`);
    }
    waits.push(due - failedAt);
    if (failure < FAILED_SENDS) {
      advanceToNextTimer(page);
    }
  }
  remember("waits", waits);
});

step(
  "the shown waits grow roughly 1, 2, 4, 8, 16 seconds and never exceed 60 seconds",
  () => {
    const waits = recall<number[]>("waits");
    const bases = BACKOFF_BASES_MS;
    assertThat(waits.length === bases.length, `measured ${waits.length} waits`);
    for (const [index, base] of bases.entries()) {
      const wait = waits[index] ?? Number.NaN;
      assertThat(
        wait >= base * JITTER_LOW &&
          wait <= base * JITTER_HIGH &&
          wait <= MINUTE_MS,
        `wait ${index + 1} was ${wait} ms against a ${base} ms base`,
      );
    }
  },
);

step(
  "the visitor has a queued message created more than seven days ago",
  () => {
    ensureConversation();
    seedQueuedRow(
      "a1b2c3d4-0000-4000-8000-000000000044",
      "Queued a week ago",
      STALE_DAYS * DAY_MS + MINUTE_MS,
    );
    remember(
      "seededRows",
      device().persistence.rowsFor(namespaceOf(visitor())),
    );
  },
);

step("the message is not automatically retried", async () => {
  const id = clientMessageId();
  await expectStatus(id, STATUS.FAILED);
  activePage().clock.advance(TEN_MINUTES_MS);
  await settle();
  const attempts = attemptsFor(id).length;
  assertThat(attempts === 0, `the expired message was sent ${attempts} times`);
});
