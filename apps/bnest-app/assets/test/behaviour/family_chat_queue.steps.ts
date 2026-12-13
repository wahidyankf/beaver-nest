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

// --- Rule: Resume, online reaction, backoff, and seven-day expiry ------------------

const DAY_MS = 24 * 60 * 60 * 1000;

/** A row a tab closed earlier left in IndexedDB, in the shape it writes. */
function seedQueuedRow(id: string, body: string, createdAgoMs: number): void {
  const now = device().now;
  device().persistence.seed(namespaceOf(visitor()), {
    clientMessageId: id,
    body,
    status: STATUS.RETRYING,
    attempt: 1,
    retryCount: 0,
    createdAt: now - createdAgoMs,
    nextRetryAt: now + 1000,
  });
  remember("clientMessageId", id);
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Reopening the app resumes queued sends
step("the visitor has a queued message left over from a closed session", () => {
  ensureConversation();
  seedQueuedRow(
    "a1b2c3d4-0000-4000-8000-000000000040",
    "Left over from a closed tab",
    60_000,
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
  for (let failure = 1; failure <= 5; failure += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each result is recorded in order and feeds the next step
    await waitFor(
      () => attemptsFor(id ?? "").length === failure,
      `attempt ${failure}`,
    );
    // oxlint-disable-next-line eslint/no-await-in-loop -- each result is recorded in order and feeds the next step
    await expectStatus(id ?? "", STATUS.RETRYING);
    const failedAt = attemptsFor(id ?? "").at(-1)?.at ?? 0;
    const due = page.clock.nextDueAt();
    if (due === null)
      throw new Error(`no retry was scheduled after failure ${failure}`);
    waits.push(due - failedAt);
    if (failure < 5) advanceToNextTimer(page);
  }
  remember("waits", waits);
});

step(
  "the shown waits grow roughly 1, 2, 4, 8, 16 seconds and never exceed 60 seconds",
  () => {
    const waits = recall<number[]>("waits");
    const bases = [1000, 2000, 4000, 8000, 16_000];
    assertThat(waits.length === bases.length, `measured ${waits.length} waits`);
    bases.forEach((base, index) => {
      const wait = waits[index] ?? Number.NaN;
      assertThat(
        wait >= base * 0.8 && wait <= base * 1.2 && wait <= 60_000,
        `wait ${index + 1} was ${wait} ms against a ${base} ms base`,
      );
    });
  },
);

step(
  "the visitor has a queued message created more than seven days ago",
  () => {
    ensureConversation();
    seedQueuedRow(
      "a1b2c3d4-0000-4000-8000-000000000044",
      "Queued a week ago",
      7 * DAY_MS + 60_000,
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
  activePage().clock.advance(10 * 60 * 1000);
  await settle();
  const attempts = attemptsFor(id).length;
  assertThat(attempts === 0, `the expired message was sent ${attempts} times`);
});
