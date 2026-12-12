// Step bindings for the `@fe-vitest-unit` scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature -- every rule
// except the reply ones, which `family_chat_reply.steps.ts` binds.
//
// Every scenario runs the production room the way a browser does
// (`support/browser_room.ts`): the shipped template, a fresh copy of
// `js/family_chat.js` per page load, and the member's own input. A When acts
// the way a member or the network does -- typing, pressing a key, clicking,
// the connection going away -- and a Then reads what the room rendered or
// what reached the server, never a flag the room keeps about itself.

/* oxlint-disable eslint/max-lines -- one suite covers family chat end to end, and its fixtures are shared across the cases; splitting it would scatter them */
import type { SendAttempt } from "../support/graphql_server";
import {
  MESSAGE_PAGE_SIZE,
  CONTEXT_PAGE_SIZE,
} from "../../js/family_chat/page_source.js";
import { STATUS } from "../../js/family_chat/outbox.js";
import {
  assertHintTakesNoRow,
  FAMILY_TEMPLATE,
  hintAsSeen,
  hintEnvironment,
} from "./support/send_hint";
import {
  AUTHENTICATED_MARKER,
  loadServiceWorker,
} from "../support/service_worker";
import { declarationsFor, type Environment } from "../support/shipped_css";
import {
  activate,
  activePage,
  announcement,
  clickOn,
  closePage,
  committedFor,
  computedStyleOf,
  createDevice,
  device,
  dropSockets,
  hasActivePage,
  hidden,
  isInView,
  isRendered,
  messageRows,
  namespaceOf,
  offsetInHistory,
  openHomePage,
  openRoomPage,
  otherMember,
  type Page,
  post,
  pressKey,
  reconnectSockets,
  reloadPage,
  requireRow,
  requireWorld,
  ROOM_PATH,
  ROOM_SLUG,
  rowFor,
  scrollHistoryTo,
  sendThroughComposer,
  server,
  setDeviceOnline,
  setVisibility,
  settle,
  shownStatus,
  startWorld,
  tabOrder,
  typeText,
  useVisitor,
  visibleRemediation,
  visitor,
  waitFor,
  watchPendingRows,
  type Member,
} from "./support/browser_room";
import { recall, recallOr, remember } from "./support/scenario_memory";
import { asDom, asDouble } from "../support/boundary";

export type StepContext = Record<string, unknown>;

export type StepHandler = (
  context: StepContext,
  ...args: string[]
) => StepContext | Promise<StepContext>;

export interface StepDefinition {
  readonly expression: string;
  readonly handler: StepHandler;
}

const registry: StepDefinition[] = [];

function step(
  expression: string,
  handler: (...args: string[]) => void | Promise<void>,
): void {
  registry.push({
    expression,
    handler: async (context, ...args) => {
      await handler(...args);
      return context;
    },
  });
}

export function familyChatSteps(): readonly StepDefinition[] {
  return registry;
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const AYAH = (): Member => otherMember("Ayah");

/** The family room as a visitor usually finds it: a few messages in. */
function ensureConversation(count = 3): void {
  if (server().messages.length > 0) return;
  for (let index = 1; index <= count; index += 1) {
    post({ body: `Kabar rumah ${index}`, sender: AYAH() });
  }
}

/** Opens the room, closing whatever this member had open first. */
async function reopenRoom(pathname: string): Promise<Page> {
  if (hasActivePage()) await closePage(activePage());
  return openRoomPage({ pathname });
}

function clientMessageId(): string {
  return recall<string>("clientMessageId");
}

function attemptsFor(id: string, memberId = visitor().id): SendAttempt[] {
  return server().sendAttempts.filter(
    (attempt) =>
      attempt.clientMessageId === id && attempt.memberId === memberId,
  );
}

/** Lets the page's timers run up to their next deadline. */
function advanceToNextTimer(page: Page): number {
  const due = page.clock.nextDueAt();
  if (due === null) throw new Error("the page has no timer pending");
  page.clock.advance(due - page.clock.now());
  return due;
}

async function expectStatus(id: string, expected: string): Promise<void> {
  if (expected === STATUS.SENT) {
    await waitFor(() => {
      const committed = committedFor(id);
      return (
        committed !== undefined &&
        rowFor(committed.id) !== null &&
        rowFor(id) === null
      );
    }, `message ${id} to reach Sent`).catch((error: unknown) => {
      const row = rowFor(id);
      throw new Error(
        `${String(error)} (attempts ${JSON.stringify(attemptsFor(id).map((attempt) => attempt.outcome))}, ` +
          `committed ${String(committedFor(id)?.id)}, pending row ${row ? JSON.stringify(shownStatus(row)) : "none"})`,
      );
    });
    const committed = committedFor(id);
    const copies = messageRows().filter(
      (row) => row.dataset["messageId"] === committed?.id,
    );
    expect(copies.length === 1, `Sent rendered ${copies.length} copies`);
    expect(
      activePage().elements.outboxStatus.textContent === "",
      "the outbox status still reports a pending send",
    );
    return;
  }
  await waitFor(
    () => rowFor(id) !== null && shownStatus(requireRow(id)) === expected,
    `message ${id} to show ${JSON.stringify(expected)}`,
  );
}

// --- Background ---------------------------------------------------------------

step("an approved user is logged in", () => {
  startWorld();
});

// --- Rule: Canonical route ------------------------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The room shows an empty state before any message
step("a visitor opens {string} with no messages", async (pathname) => {
  await openRoomPage({ pathname });
  expect(
    messageRows().length === 0,
    "the room holds messages before the first one arrives",
  );
});

step("the room shows {string}", (text) => {
  const notice = activePage().elements.empty;
  expect(!hidden(notice), "the empty state notice is hidden");
  expect(
    (notice.textContent ?? "").includes(text),
    `the empty state notice does not show ${JSON.stringify(text)}`,
  );
});

step("the first message arrives", async () => {
  const id = await sendThroughComposer("Hello from home");
  expect(id !== null, "the room refused to queue the first message");
  await waitFor(() => messageRows().length > 0, "the first message to render");
});

step("the empty state notice is gone", () => {
  expect(
    hidden(activePage().elements.empty),
    "the empty state notice is still shown",
  );
});

// --- Rule: Online send status ---------------------------------------------------

step("a visitor opens {string}", async (pathname) => {
  ensureConversation();
  await openRoomPage({ pathname });
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member sends a message online and sees it reach Sent
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A repository image in a message is shown inline
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Images a message may not show stay as text
step("the visitor sends the family chat message {string}", async (body) => {
  const id = await sendThroughComposer(body);
  expect(id !== null, "the room refused to queue the message");
  remember("clientMessageId", id);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A network failure shows Retrying then automatic recovery
step("the message shows status {string}", async (expected) => {
  await expectStatus(clientMessageId(), expected);
});

step("the message reaches status {string}", async (expected) => {
  await expectStatus(clientMessageId(), expected);
});

step(
  "the visitor sends a family chat message during a retryable network failure",
  async () => {
    // Every send fails to get an answer, the way an aborted fetch does;
    // the rest of the page keeps working.
    server().setSendOutcome(visitor().id, "offline");
    const id = await sendThroughComposer("On my way");
    expect(id !== null, "the room refused to queue the message");
    remember("clientMessageId", id);
  },
);

step("the network recovers", async () => {
  server().setSendOutcome(visitor().id, "commit");
  setDeviceOnline(activePage().device, true);
  await settle();
});

step(
  "the visitor sends a family chat message the server rejects as invalid",
  async () => {
    server().setSendOutcome(visitor().id, { code: "VALIDATION_FAILED" });
    const id = await sendThroughComposer("On my way");
    expect(id !== null, "the room refused to queue the message");
    remember("clientMessageId", id);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A non-retryable rejection shows Couldn't send
step("no automatic retry is attempted", async () => {
  const page = activePage();
  const id = clientMessageId();
  await expectStatus(id, STATUS.FAILED);
  page.clock.advance(10 * 60 * 1000);
  await settle();
  const attempts = attemptsFor(id).length;
  expect(
    attempts === 1,
    `the room sent the rejected message ${attempts} times`,
  );
  expect(
    shownStatus(requireRow(id)) === STATUS.FAILED,
    "the rejected message left Couldn't send on its own",
  );
});

// --- Rule: Bounded per-room outbox ------------------------------------------------

step(
  "the visitor already has {int} messages waiting to send in this room",
  async (count) => {
    // Offline, every message the member writes waits in the queue.
    setDeviceOnline(activePage().device, false);
    for (let index = 1; index <= Number(count); index += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- messages are queued in the order they are sent, and the outbox numbering depends on it
      const id = await sendThroughComposer(`Waiting message ${index}`);
      expect(id !== null, `message ${index} was refused before the cap`);
    }
    const stored = device().persistence.rowsFor(namespaceOf(visitor())).length;
    expect(stored === Number(count), `the queue holds ${stored} messages`);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A 101st waiting message in one room is refused with a retry-or-discard hint
step("the visitor attempts to queue one more message", async () => {
  remember("refusedId", await sendThroughComposer("One more message"));
});

step("the new message is not queued", () => {
  const page = activePage();
  expect(
    recall<string | null>("refusedId") === null,
    "the 101st message was queued",
  );
  const stored = device().persistence.rowsFor(namespaceOf(visitor())).length;
  expect(stored === 100, `the queue holds ${stored} messages`);
  const pending = messageRows().filter(
    (row) => row.dataset["deliveryState"] !== "committed",
  ).length;
  expect(pending === 100, `the room shows ${pending} queued messages`);
  expect(
    page.elements.input.value === "One more message",
    "the refused draft was not kept in the input",
  );
});

step("the composer explains the retry-or-discard remediation", () => {
  const shown = visibleRemediation().toLowerCase();
  expect(
    shown.includes("retry") && shown.includes("discard"),
    `the composer shows ${JSON.stringify(visibleRemediation())}`,
  );
});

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
    expect(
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
  expect(stored, "the queued message has no row in the device's outbox store");
  // This page's runtime is new: the row it renders came back from storage.
  await waitFor(() => rowFor(id) !== null, "the reloaded room to show it");
  expect(
    shownStatus(requireRow(id)) !== STATUS.SENT,
    "the message was already sent",
  );
});

step("a queued message shows status {string}", async (status) => {
  server().setSendOutcome(visitor().id, "offline");
  const id = await sendThroughComposer("Waiting for the network");
  expect(id !== null, "the room refused to queue the message");
  remember("clientMessageId", id);
  await expectStatus(id ?? "", status);
  const page = activePage();
  const due = page.clock.nextDueAt();
  expect(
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
    expect(
      attempts.length === before + 1,
      `the online event led to ${attempts.length - before} attempts`,
    );
    expect(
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
  expect(id !== null, "the room refused to queue the message");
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
    expect(waits.length === bases.length, `measured ${waits.length} waits`);
    bases.forEach((base, index) => {
      const wait = waits[index] ?? Number.NaN;
      expect(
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
  expect(attempts === 0, `the expired message was sent ${attempts} times`);
});

function manualControl(id: string, role: string): HTMLButtonElement {
  const control = requireRow(id).querySelector<HTMLButtonElement>(
    `[data-role="${role}"]`,
  );
  if (!control || !isRendered(control) || control.disabled) {
    throw new Error(`message ${id} offers no ${role}`);
  }
  return control;
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message queued more than seven days becomes manual-only
step("the visitor can still manually retry or discard it", async () => {
  const id = clientMessageId();
  // Retrying sends it.
  await clickOn(manualControl(id, "family-chat-message-retry"));
  await expectStatus(id, STATUS.SENT);
  expect(attemptsFor(id).length === 1, "the retry sent it more than once");

  // The same expired message on another visit: discarding drops it, from
  // the room and from the device, without sending it.
  await closePage(activePage());
  for (const row of recall<Record<string, unknown>[]>("seededRows")) {
    device().persistence.seed(namespaceOf(visitor()), row);
  }
  device().now += 1;
  const page = await openRoomPage();
  await expectStatus(id, STATUS.FAILED);
  // Discarding removes the only copy, so the room asks first; a member who
  // says no keeps the message.
  page.confirmAnswer = false;
  await clickOn(manualControl(id, "family-chat-message-discard"));
  await settle();
  expect(page.dialogs.length === 1, "discarding did not ask for confirmation");
  expect(rowFor(id) !== null, "a declined discard still removed the message");
  page.confirmAnswer = true;
  await clickOn(manualControl(id, "family-chat-message-discard"));
  await waitFor(
    () => rowFor(id) === null,
    "the discarded message to leave the room",
  );
  await settle();
  const stored = device()
    .persistence.rowsFor(namespaceOf(visitor()))
    .some((row) => row.clientMessageId === id);
  expect(!stored, "the discarded message is still stored on the device");
  expect(attemptsFor(id).length === 1, "discarding sent the message");
});

// --- Rule: Auth expiry pause and logout isolation -----------------------------------

step("a message is queued", async () => {
  server().setSendOutcome(visitor().id, "offline");
  const id = await sendThroughComposer("Queued before the session ended");
  expect(id !== null, "the room refused to queue the message");
  remember("clientMessageId", id);
  await expectStatus(id ?? "", STATUS.RETRYING);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A waiting message stays waiting after sign-in expires and is never sent by another member
step("the visitor's authentication expires", async () => {
  const page = activePage();
  server().setSendOutcome(visitor().id, { code: "UNAUTHENTICATED" });
  const before = attemptsFor(clientMessageId()).length;
  advanceToNextTimer(page);
  await waitFor(
    () => attemptsFor(clientMessageId()).length === before + 1,
    "the retry the server refuses as unauthenticated",
  );
  await settle();
  remember("attemptsAtExpiry", attemptsFor(clientMessageId()).length);
});

step("the message still shows status {string}", async (status) => {
  const page = activePage();
  // The server would take it again now; a paused queue does not ask.
  server().setSendOutcome(visitor().id, "commit");
  page.clock.advance(10 * 60 * 1000);
  await settle();
  const attempts = attemptsFor(clientMessageId()).length;
  expect(
    attempts === recall<number>("attemptsAtExpiry"),
    `the queue kept sending after expiry (${attempts} attempts)`,
  );
  expect(
    page.elements.room?.dataset["connectionState"] === "auth-expired",
    "the room does not show that the session expired",
  );
  const shown = shownStatus(requireRow(clientMessageId()));
  expect(shown === status, `the message shows ${JSON.stringify(shown)}`);
});

step(
  "another member signed in on the same device does not send it",
  async () => {
    const id = clientMessageId();
    const owner = visitor();
    await closePage(activePage());
    // Another member signs in on the same device, with the same IndexedDB.
    const other = otherMember("Bunda");
    const page = await openRoomPage({ member: other });
    page.clock.advance(10 * 60 * 1000);
    await settle(page);
    const drained = server().sendAttempts.filter(
      (attempt) =>
        attempt.clientMessageId === id && attempt.memberId !== owner.id,
    );
    expect(drained.length === 0, "another member's session sent the message");
    expect(
      rowFor(id, page) === null,
      "another member's room shows the message",
    );
    const stillQueued = device()
      .persistence.rowsFor(namespaceOf(owner))
      .some((row) => row.clientMessageId === id);
    expect(stillQueued, "the owner's queued message was lost");
    expect(
      messageRows(page).length > 0,
      "the other member's room did not load",
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Authentication expiry pauses the queue without cross-user drain
step("queue draining pauses for that namespace", async () => {
  const page = activePage();
  // The device drops and comes back, so the socket reconnects. The pause has to hold through that: the server
  // would take the message again now, and a paused queue does not ask.
  setDeviceOnline(device(), false);
  setDeviceOnline(device(), true);
  server().setSendOutcome(visitor().id, "commit");
  page.clock.advance(10 * 60 * 1000);
  await settle();
  const attempts = attemptsFor(clientMessageId()).length;
  expect(
    attempts === recall<number>("attemptsAtExpiry"),
    `the queue kept sending after expiry (${attempts} attempts)`,
  );
  expect(
    page.elements.room?.dataset["connectionState"] === "auth-expired",
    "the room does not show that the session expired",
  );
});

step("no other user's session drains that queued message", async () => {
  const id = clientMessageId();
  const owner = visitor();
  await closePage(activePage());
  // Another member signs in on the same device, with the same IndexedDB.
  const other = otherMember("Bunda");
  const page = await openRoomPage({ member: other });
  page.clock.advance(10 * 60 * 1000);
  await settle(page);
  const drained = server().sendAttempts.filter(
    (attempt) =>
      attempt.clientMessageId === id && attempt.memberId !== owner.id,
  );
  expect(drained.length === 0, "another member's session sent the message");
  expect(rowFor(id, page) === null, "another member's room shows the message");
  const stillQueued = device()
    .persistence.rowsFor(namespaceOf(owner))
    .some((row) => row.clientMessageId === id);
  expect(stillQueued, "the owner's queued message was lost");
  expect(messageRows(page).length > 0, "the other member's room did not load");
});

step("the visitor logs out", async () => {
  const id = clientMessageId();
  const stored = device()
    .persistence.rowsFor(namespaceOf(visitor()))
    .some((row) => row.clientMessageId === id);
  expect(stored, "nothing was queued on the device before logging out");
  // This session had notifications on, so logout has a binding to end.
  server().pushBindings.set(visitor().id, true);
  await closePage(activePage());
  const home = await openHomePage();
  const button = home.document.querySelector<HTMLButtonElement>(
    "form button[type=submit]",
  );
  if (!button) throw new Error("the home page has no Log out button");
  await clickOn(button);
  await waitFor(() => home.navigatedTo === "/login", "the log-out to submit");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Logging out discards the member's waiting messages
step("the visitor's waiting messages are gone", () => {
  const rows = device().persistence.rowsFor(namespaceOf(visitor()));
  expect(rows.length === 0, `${rows.length} queued messages survived logout`);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Logging out turns off push notifications for this device session
step("notifications are turned off for this device", () => {
  expect(
    server().logouts.includes(visitor().id),
    "the log-out never reached the server",
  );
  expect(
    server().pushBindings.get(visitor().id) === false,
    "the session's push binding is still enabled",
  );
});

// --- Rules: Reconnect across Caddy promotion, visibility, handshake ---------------------

const CONTROL_TOPIC = "__absinthe__:control";

async function openConnectedRoom(pathname: string): Promise<void> {
  ensureConversation();
  const page = await openRoomPage({ pathname });
  const [socket] = page.sockets;
  expect(
    page.sockets.length === 1 &&
      socket?.record.open === true &&
      socket.record.joins.includes(CONTROL_TOPIC),
    "the room did not connect its socket to the current slot",
  );
  remember("priorSockets", [...page.sockets]);
  remember("firstRow", messageRows(page)[0]);
}

step(
  "a visitor opens {string} with the socket connected to the current slot",
  openConnectedRoom,
);

async function promoteReplacementSlot(): Promise<void> {
  const page = activePage();
  // A send that is waiting on its retry timer when the cutover happens.
  server().setSendOutcome(visitor().id, "offline");
  const queued = await sendThroughComposer("Queued across the promotion");
  expect(queued !== null, "the room refused to queue the message");
  await expectStatus(queued ?? "", STATUS.RETRYING);
  remember("clientMessageId", queued);
  server().setSendOutcome(visitor().id, "commit");

  remember("priorSockets", [...page.sockets]);
  remember("wireMark", server().wire.length);
  remember("promotedAt", performance.now());
  // Caddy's reload closes the prior slot's upstream connection; a message
  // committed in that gap never reaches this socket.
  dropSockets(page);
  remember(
    "gapMessage",
    post({ body: "Sent during the cutover", sender: AYAH() }),
  );
  // phoenix reconnects to whatever Caddy now routes.
  reconnectSockets(page);
  await Promise.resolve();
  await Promise.resolve();
  // The queued send's retry comes due while the room is catching up.
  page.clock.advance(60_000);
  await settle();
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A connected client reconnects to the promoted slot without a page refresh
step("Caddy promotes a replacement slot", promoteReplacementSlot);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A connected client reconnects to the promoted slot without a page refresh
step("the prior-slot socket closes", () => {
  for (const socket of recall<Page["sockets"]>("priorSockets")) {
    expect(
      socket.record.disconnects >= 1 && !socket.record.open,
      "the prior slot's socket was never closed by the room",
    );
  }
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A connected client reconnects to the promoted slot without a page refresh
step(
  "the browser subscribes on the promoted slot and completes catch-up within ten seconds",
  async () => {
    const page = activePage();
    const prior = recall<Page["sockets"]>("priorSockets");
    const fresh = page.sockets.filter((socket) => !prior.includes(socket));
    expect(
      fresh.some(
        (socket) =>
          socket.record.open && socket.record.joins.includes(CONTROL_TOPIC),
      ),
      "no socket on the promoted slot joined the control channel",
    );
    const gap = recall<{ id: string }>("gapMessage");
    await waitFor(
      () => rowFor(gap.id) !== null,
      "the gap message to be caught up",
    );
    const elapsed = performance.now() - recall<number>("promotedAt");
    expect(elapsed < 10_000, `catch-up took ${Math.round(elapsed)} ms`);
  },
);

step("any queued send drains only after catch-up completes", async () => {
  const id = clientMessageId();
  await expectStatus(id, STATUS.SENT);
  const wire = server().wire.slice(recall<number>("wireMark"));
  const caughtUp = wire.findIndex(
    (event) =>
      event.kind === "response" &&
      event.operation === "FamilyChatMessages" &&
      event.variables["afterId"] !== undefined,
  );
  const sent = wire.findIndex(
    (event) =>
      event.kind === "request" &&
      event.operation === "SendFamilyChatMessage" &&
      event.variables["clientMessageId"] === id,
  );
  expect(caughtUp !== -1, "the room never ran a catch-up query");
  expect(sent !== -1, "the queued send never drained");
  expect(sent > caughtUp, "the queued send went out before catch-up finished");
});

step("the page does not reload", () => {
  const page = activePage();
  const loads = requireWorld().pages.filter(
    (candidate) =>
      candidate.kind === "room" && candidate.member === page.member,
  ).length;
  expect(loads === 1, `the room was loaded ${loads} times`);
  const firstRow = recall<HTMLElement>("firstRow");
  expect(
    firstRow.isConnected && page.document.contains(firstRow),
    "the room's rendered history was replaced",
  );
});

step(
  "the tab is backgrounded with its connection silently dropped",
  async () => {
    const page = activePage();
    remember("priorSockets", [...page.sockets]);
    setVisibility(page, "hidden");
    dropSockets(page);
    await settle();
  },
);

step("the tab becomes visible again", async () => {
  setVisibility(activePage(), "visible");
  await settle();
});

/** The dead connection is replaced by one fresh socket that joined the control channel. */
function expectFreshSocketReplacesPrior(): void {
  const page = activePage();
  const prior = recall<Page["sockets"]>("priorSockets");
  for (const socket of prior) {
    expect(!socket.record.open, "the dead connection is still the room's");
  }
  const fresh = page.sockets.filter(
    (socket) => !prior.includes(socket) && socket.record.open,
  );
  expect(
    fresh.length === 1 &&
      fresh[0]?.record.joins.includes(CONTROL_TOPIC) === true,
    `${fresh.length} fresh sockets joined the control channel`,
  );
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A tab that lost its connection while hidden receives new messages again once it is shown, without reloading
step("a fresh socket connection replaces the prior one", () => {
  expectFreshSocketReplacesPrior();
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A tab that lost its connection while hidden receives new messages again once it is shown, without reloading
step("a message sent by another member now appears", async () => {
  expectFreshSocketReplacesPrior();
  const reply = post({ body: "Sent while the tab was hidden", sender: AYAH() });
  await waitFor(
    () => rowFor(reply.id) !== null,
    "the other member's message to appear",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A reconnect never attempts to join the per-message subscription channel
step(
  "no phx_join frame is sent for any topic other than the control channel",
  () => {
    const page = activePage();
    const prior = recall<Page["sockets"]>("priorSockets");
    const resumed = page.sockets.filter((socket) => !prior.includes(socket));
    expect(resumed.length > 0, "the tab opened no socket after it resumed");
    const topics = resumed.flatMap((socket) => socket.record.joins);
    expect(
      topics.includes(CONTROL_TOPIC),
      "the resumed socket never joined the control channel",
    );
    const others = topics.filter((topic) => topic !== CONTROL_TOPIC);
    expect(
      others.length === 0,
      `phx_join sent for ${others.join(", ")} after the tab resumed`,
    );
  },
);

// --- Rule: Service worker cache -------------------------------------------------

let serviceWorker: ReturnType<typeof loadServiceWorker> | null = null;
let cachedByWorker: string[] = [];

function isStaticBuildPath(pathname: string): boolean {
  return (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/images/") ||
    pathname === "/manifest.webmanifest"
  );
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The service worker cache stores no authenticated content
step("a visitor opens {string} and exchanges messages", async (pathname) => {
  const worker = loadServiceWorker();
  await worker.install();
  await worker.activate();
  // The room's navigation and its GraphQL traffic both pass the worker; it must keep neither in Cache Storage.
  await worker.fetch(pathname, { mode: "navigate" });
  await worker.fetch("/api/graphql", { method: "POST" });
  serviceWorker = worker;
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The service worker cache stores no authenticated content
step("the service worker's Cache Storage is inspected", () => {
  expect(serviceWorker !== null, "no service worker was loaded");
  cachedByWorker = serviceWorker?.cachedPathnames() ?? [];
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The service worker cache stores no authenticated content
step("it contains only static build assets", () => {
  expect(cachedByWorker.length > 0, "the worker cached nothing to judge");
  const notStatic = cachedByWorker.filter(
    (pathname) => !isStaticBuildPath(pathname),
  );
  expect(
    notStatic.length === 0,
    `Cache Storage holds non-static entries ${notStatic.join(", ")}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The service worker cache stores no authenticated content
step("it contains no navigation response, message, or GraphQL response", () => {
  const sensitive = cachedByWorker.filter(
    (pathname) =>
      pathname.startsWith("/family-chat") ||
      pathname.startsWith("/api/") ||
      pathname === "/",
  );
  expect(
    sensitive.length === 0,
    `Cache Storage holds a navigation, message or GraphQL response ${sensitive.join(", ")}`,
  );
});

// --- Rule: Release candidate proof ------------------------------------

step("Caddy has promoted the release candidate", () => {
  // The candidate is freshly promoted: no member has opened the room
  // against it yet, and its wire holds no requests from a previous route.
  expect(!hasActivePage(), "a page is already open against the candidate");
  expect(server().wire.length === 0, "the candidate already served requests");
});

step("two members each open {string}", async (pathname) => {
  ensureConversation();
  const first = await openRoomPage({ pathname });
  const second = await openRoomPage({
    pathname,
    member: otherMember("Bunda"),
    device: createDevice(),
  });
  remember("members", [first, second]);
});

step("one member queues a message while offline", async () => {
  const [first] = recall<Page[]>("members");
  if (!first) throw new Error("no members opened the room");
  activate(first);
  setDeviceOnline(first.device, false);
  const id = await sendThroughComposer("Queued while offline", first);
  expect(id !== null, "the room refused to queue the message");
  remember("clientMessageId", id);
  await expectStatus(id ?? "", STATUS.WAITING);
});

step("the offline member's connection is restored", async () => {
  const [first] = recall<Page[]>("members");
  if (!first) throw new Error("no members opened the room");
  activate(first);
  remember("wireMark", server().wire.length);
  setDeviceOnline(first.device, true);
  await settle(first);
});

step(
  "the offline member's queued message drains exactly once after reconnect",
  async () => {
    const id = clientMessageId();
    await expectStatus(id, STATUS.SENT);
    const committed = server().sendAttempts.filter(
      (attempt) =>
        attempt.clientMessageId === id && attempt.outcome === "commit",
    );
    expect(
      committed.length === 1,
      `the message was sent ${committed.length} times`,
    );
    const stored = server().messages.filter(
      (message) => message.body === "Queued while offline",
    );
    expect(stored.length === 1, `the server holds ${stored.length} copies`);
    const after = server()
      .wire.slice(recall<number>("wireMark"))
      .some(
        (event) =>
          event.operation === "SendFamilyChatMessage" &&
          event.variables["clientMessageId"] === id,
      );
    expect(after, "the message did not drain after the reconnect");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Two members prove draft, offline queue, and exact-once catch-up on the promoted candidate
step("neither member sees a duplicate or lost message", async () => {
  const expected = server()
    .messages.map((message) => message.id)
    .toSorted();
  for (const page of recall<Page[]>("members")) {
    activate(page);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each step settles before the next one starts, so the page state is read in order
    await settle(page);
    const shown = messageRows(page)
      .map((row) => row.dataset["messageId"] ?? "")
      .toSorted();
    expect(
      JSON.stringify(shown) === JSON.stringify(expected),
      `${page.member.displayName} sees ${JSON.stringify(shown)}, the room holds ${JSON.stringify(expected)}`,
    );
  }
});

// --- Rule: Resuming at the last read position -------------------------------------

const READ_KEY_PREFIX = "bnest.family-chat.last-read";

function storedReadPosition(member: Member = visitor()): string | null {
  return (
    device().readStorage.get(`${READ_KEY_PREFIX}.${member.id}.${ROOM_SLUG}`) ??
    null
  );
}

/** Reads to the end of the conversation the way a member does: scrolling. */
async function readDownToNewest(page: Page): Promise<void> {
  for (let pass = 0; pass < 20; pass += 1) {
    scrollHistoryTo(page, Number.MAX_SAFE_INTEGER);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each step settles before the next one starts, so the page state is read in order
    await settle(page);
    const rows = messageRows(page);
    if (
      storedReadPosition(page.member) === server().newest()?.id &&
      rows.at(-1)?.dataset["messageId"] === server().newest()?.id
    ) {
      return;
    }
  }
  throw new Error("reading down never reached the newest message");
}

async function readUpToNewest(): Promise<void> {
  const page = await openRoomPage();
  await readDownToNewest(page);
  remember("readUpTo", storedReadPosition());
  await closePage(page);
}

function divider(page: Page = activePage()): HTMLElement | null {
  return page.elements.list.querySelector<HTMLElement>(
    '[data-role="family-chat-unread-divider"]',
  );
}

function postFromAyah(count: number, label: string): string {
  let first = "";
  for (let index = 1; index <= count; index += 1) {
    const message = post({ body: `${label} ${index}`, sender: AYAH() });
    if (index === 1) first = message.id;
  }
  return first;
}

step(
  "the family chat holds more earlier messages than one context page",
  () => {
    postFromAyah(CONTEXT_PAGE_SIZE + 10, "Earlier message");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A returning member lands on the first unread message with an unread marker
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Earlier messages are shown above the unread marker and older history can be loaded
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Reading down to the newest message moves the resume point
step("the visitor has read the family chat up to a known message", async () => {
  ensureConversation(5);
  await readUpToNewest();
});

step("{int} newer messages arrived while the visitor was away", (count) => {
  remember("firstUnread", postFromAyah(Number(count), "While away"));
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: More unread messages than one page still offer a way back to the newest
step("the first unread message is the first message in view", () => {
  const marker = divider();
  expect(marker !== null, "the room shows no unread marker");
  const first = asDom<HTMLElement | null>(marker?.nextElementSibling);
  expect(
    first?.dataset["messageId"] === recall<string>("firstUnread"),
    `the first message after the marker is ${String(first?.dataset["messageId"])}`,
  );
  expect(
    first !== null && isInView(first),
    "the first unread message is not in view",
  );
  // The marker sits at the top of the view, unless the unread messages are
  // too few to scroll that far -- then the room rests at the bottom.
  const history = activePage().elements.history;
  const atBottom =
    history.scrollHeight - history.scrollTop - history.clientHeight <= 1;
  const markerOffset = offsetInHistory(asDom<HTMLElement>(marker));
  expect(
    markerOffset >= 0 && (markerOffset <= 100 || atBottom),
    `the marker sits ${markerOffset} px into the view`,
  );
});

step("an unread marker separates the read messages from the new ones", () => {
  const marker = divider();
  if (!marker) throw new Error("the room shows no unread marker");
  const before = asDom<HTMLElement | null>(marker.previousElementSibling);
  const after = asDom<HTMLElement | null>(marker.nextElementSibling);
  expect(
    before?.dataset["messageId"] === recall<string>("readUpTo"),
    `the marker follows ${String(before?.dataset["messageId"])}`,
  );
  expect(
    after?.dataset["messageId"] === recall<string>("firstUnread"),
    `the marker precedes ${String(after?.dataset["messageId"])}`,
  );
});

function rowsAboveMarker(): number {
  const marker = divider();
  if (!marker) throw new Error("the room shows no unread marker");
  let count = 0;
  for (
    let node = marker.previousElementSibling;
    node;
    node = node.previousElementSibling
  ) {
    count += 1;
  }
  return count;
}

step(
  "one bounded page of earlier messages is loaded above the unread marker",
  () => {
    const above = rowsAboveMarker();
    // The bound itself, as a number: compared with the module's own constant
    // it would follow any change to it.
    expect(
      above === 20,
      `${above} earlier messages are loaded above the marker`,
    );
  },
);

step("older history can still be loaded on request", async () => {
  const page = activePage();
  const before = rowsAboveMarker();
  expect(
    !page.elements.loadOlder.disabled && isRendered(page.elements.loadOlder),
    "the room offers no way to load older history",
  );
  await clickOn(page.elements.loadOlder);
  await settle();
  expect(rowsAboveMarker() > before, "loading older history added nothing");
});

step("the visitor has read every message in the family chat", async () => {
  ensureConversation(5);
  await readUpToNewest();
});

step("the newest message is in view", async () => {
  await settle();
  const newest = server().newest();
  if (!newest) throw new Error("the room holds no messages");
  const row = rowFor(newest.id);
  expect(row !== null, "the newest message is not rendered");
  expect(row !== null && isInView(row), "the newest message is not in view");
});

step("no unread marker is shown", () => {
  expect(divider() === null, "the room shows an unread marker");
});

step("the visitor has never opened the family chat on this device", () => {
  ensureConversation(5);
  expect(
    storedReadPosition() === null,
    "this device already has a read position",
  );
});

step("the visitor scrolls down to the newest message", async () => {
  await readDownToNewest(activePage());
});

step(
  "the visitor left more unread messages behind than one page holds",
  async () => {
    ensureConversation(5);
    await readUpToNewest();
    remember(
      "firstUnread",
      postFromAyah(MESSAGE_PAGE_SIZE + 10, "Unread backlog"),
    );
  },
);

step("{string} offers a way back to the newest message", (label) => {
  const button = activePage().elements.newMessages;
  expect(
    isRendered(button) && button.textContent?.trim() === label,
    `the room shows ${JSON.stringify(button.textContent?.trim())} hidden=${String(button.hidden)}`,
  );
  expect(
    rowFor(server().newest()?.id ?? "") === null,
    "the newest message was already loaded",
  );
});

step("the visitor jumps to the newest message", async () => {
  await clickOn(activePage().elements.newMessages);
  await settle();
});

// --- Rule: Composer focus and keyboard ---------------------------------------------

step(
  "a visitor opens {string} with focus in the composer",
  async (pathname) => {
    ensureConversation(30);
    const page = await openRoomPage({ pathname });
    await clickOn(page.elements.input);
    expect(
      page.document.activeElement === page.elements.input,
      "the message input did not take focus",
    );
  },
);

/** Counts every time focus leaves the input, or lands on Send. */
function watchComposerFocus(page: Page): {
  inputBlurs: number;
  sendFocuses: number;
} {
  const counts = { inputBlurs: 0, sendFocuses: 0 };
  page.elements.input.addEventListener("blur", () => (counts.inputBlurs += 1));
  page.elements.send.addEventListener("focus", () => (counts.sendFocuses += 1));
  return counts;
}

step("the visitor sends {string} through the composer", async (body) => {
  const page = activePage();
  if (page.document.activeElement !== page.elements.input) {
    await clickOn(page.elements.input);
  }
  const counts = watchComposerFocus(page);
  const queued = watchPendingRows(page);
  typeText(body);
  const press = await clickOn(page.elements.send);
  await waitFor(() => queued.length > 0, "the message to be queued");
  remember("clientMessageId", queued[0]);
  remember("sendPress", { ...press, counts });
  await settle();
});

step("the composer still holds keyboard focus", () => {
  const page = activePage();
  expect(
    page.document.activeElement === page.elements.input,
    `focus is on ${String(asDom<HTMLElement | null>(page.document.activeElement)?.dataset?.["role"] ?? page.document.activeElement?.tagName)}`,
  );
});

step(
  "activating the send control never takes focus from the message input",
  () => {
    const press = recall<{
      focusMoved: boolean;
      counts: { inputBlurs: number; sendFocuses: number };
    }>("sendPress");
    expect(!press.focusMoved, "pressing Send moved focus");
    expect(press.counts.sendFocuses === 0, "the Send button took focus");
    expect(press.counts.inputBlurs === 0, "the message input lost focus");
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The composer keeps focus after a message is sent
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Shift+Enter does not send an empty Family Chat draft
step("the composer is empty and ready for the next message", () => {
  const { input, send } = activePage().elements;
  expect(
    input.value === "",
    `the input still holds ${JSON.stringify(input.value)}`,
  );
  expect(!input.disabled && !send.disabled, "the composer is disabled");
});

// The Enter rule follows the visitor's pointer (ADR 005, decision 1, revised 2026-11-13): on a touch pointer Enter makes
// a new line and Shift+Enter sends; on a fine pointer Enter sends and Shift+Enter makes a new line.
function keyOf(name: string): { key: string; shiftKey: boolean } {
  const shiftKey = name.startsWith("Shift+");
  return { key: shiftKey ? name.slice("Shift+".length) : name, shiftKey };
}

step(
  "the visitor types {string} and presses {string} in the family composer",
  async (body, name) => {
    const queued = watchPendingRows();
    remember("familyQueued", queued);
    remember("familyDraft", body);
    typeText(body);
    const { key, shiftKey } = keyOf(name);
    await pressKey(key, { shiftKey });
    await settle();
  },
);

step("the family room sends {int} messages", (count) => {
  const queued = recall<string[]>("familyQueued");
  expect(
    queued.length === Number(count),
    `the room queued ${queued.length} messages, not ${count}`,
  );
});

step("nothing is sent yet", async () => {
  await settle();
  // The watcher started before the press saw every row a send would add. A send shows at once as a row that is not
  // committed yet, so an empty watch means nothing was sent.
  const queued = recall<string[]>("familyQueued");
  expect(queued.length === 0, `${queued.length} messages were sent`);
  const attempts = server().sendAttempts.length;
  expect(
    attempts === recallOr("familySendAttemptsBefore", 0),
    `${attempts} send attempts reached the server`,
  );
});

step("the family composer shows {string}", (shown) => {
  const value = activePage().elements.input.value;
  if (shown === "an empty box") {
    expect(value === "", `the box holds ${JSON.stringify(value)}`);
    return;
  }
  if (shown === "a new line after its draft") {
    // The expected text is the draft the visitor typed in this scenario, not a fixed word.
    const draft = recall<string>("familyDraft");
    expect(value === `${draft}\n`, `the box holds ${JSON.stringify(value)}`);
    return;
  }
  throw new Error(`unknown box state ${shown}`);
});

step("the send shortcut hint reads {string}", (text) => {
  // The wording the visitor sees: the production room template's spans, shown or hidden by the shipped stylesheet.
  const shown = hintAsSeen(
    FAMILY_TEMPLATE,
    hintEnvironment(
      recallOr<{ viewport: { width: number; height: number } } | null>(
        "familyLaidOut",
        null,
      ),
      recallOr("familyCoarse", false),
    ),
  );
  expect(
    shown.length === 1 && shown[0] === text,
    `the hint a visitor sees is ${JSON.stringify(shown)}, not ${JSON.stringify([text])}`,
  );
});

step("the send shortcut hint takes no row", () => {
  assertHintTakesNoRow(
    ".family-chat-composer-hint",
    hintEnvironment(
      recallOr<{ viewport: { width: number; height: number } } | null>(
        "familyLaidOut",
        null,
      ),
      recallOr("familyCoarse", false),
    ),
  );
});

// The hint keeps its row when the shipped stylesheet leaves it in the flow and shows it (a fine pointer's hint).
function assertHintTakesARow(selector: string, env: Environment): void {
  const declared = declarationsFor(selector, env);
  expect(
    declared["position"] !== "absolute",
    `${selector} is taken out of the flow`,
  );
  expect(declared["display"] !== "none", `${selector} is hidden`);
}

step("the send shortcut hint takes a row", () => {
  assertHintTakesARow(
    ".family-chat-composer-hint",
    hintEnvironment(
      recallOr<{ viewport: { width: number; height: number } } | null>(
        "familyLaidOut",
        null,
      ),
      recallOr("familyCoarse", false),
    ),
  );
});

step("the visitor presses Shift+Enter with an empty draft", async () => {
  expect(activePage().elements.input.value === "", "the draft is not empty");
  // Watch from before the press, so "nothing is sent yet" checks the presses of this scenario and not an earlier moment.
  remember("familyQueued", watchPendingRows());
  remember("familySendAttemptsBefore", server().sendAttempts.length);
  await pressKey("Enter", { shiftKey: true });
  await settle();
});

step(
  "the visitor confirms a {word} composition with Enter in the family composer",
  async (composition) => {
    remember("familyQueued", watchPendingRows());
    remember("familySendAttemptsBefore", server().sendAttempts.length);
    if (composition === "standard") {
      // An IME confirms its text with Enter during a composition; the browser inserts no newline for that key.
      await pressKey("Enter", { isComposing: true });
    } else if (composition === "Safari") {
      // Safari reports the same composition Enter with keyCode 229 and isComposing false; the room must not send on it.
      await pressKey("Enter", { keyCode: 229 });
    } else {
      throw new Error(`no composition browser is named ${composition}`);
    }
    await settle();
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Enter with keyCode 229 does not send in Family Chat
step(
  "the visitor confirms a composition with keyCode 229 in the family composer",
  async () => {
    remember("familyQueued", watchPendingRows());
    remember("familySendAttemptsBefore", server().sendAttempts.length);
    // Safari reports its composition Enter with keyCode 229 and isComposing false; the room must not send on it.
    await pressKey("Enter", { keyCode: 229 });
    await settle();
  },
);

step("the visitor holds Enter in the family composer", async () => {
  // A held key sends on its first keydown and repeats after it. Each repeat stops the newline and sends nothing more.
  remember("familyQueued", watchPendingRows());
  await pressKey("Enter");
  await pressKey("Enter", { repeat: true });
  await settle();
});

step("the composer holds the draft {string}", (text) => {
  expect(
    activePage().elements.input.value === text,
    `the draft is ${JSON.stringify(activePage().elements.input.value)}`,
  );
});

step(
  "a visitor opens {string} scrolled to a known older message",
  async (pathname) => {
    // More than the first page holds, so there is older history to load.
    postFromAyah(MESSAGE_PAGE_SIZE + 30, "History");
    const page = await openRoomPage({ pathname });
    scrollHistoryTo(page, 0);
    await settle();
    const known = messageRows(page)[0];
    if (!known || !isInView(known))
      throw new Error("no older message is in view");
    expect(
      !isInView(requireRow(server().newest()?.id ?? "")),
      "the newest message is still in view",
    );
    remember("knownRow", known);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Sending brings the visitor to their own message
step("the visitor's own message is in view", async () => {
  const id = clientMessageId();
  await waitFor(() => committedFor(id) !== undefined, "the message to commit");
  await settle();
  const row = rowFor(committedFor(id)?.id ?? "") ?? rowFor(id);
  expect(
    row !== null && isInView(row),
    "the visitor's own message is not in view",
  );
});

// --- Rule: Scroll anchor and live-region announcements --------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Loading older history preserves the visitor's scroll anchor
step("the visitor loads an older history page", async () => {
  const page = activePage();
  const known = recall<HTMLElement>("knownRow");
  remember("knownOffset", offsetInHistory(known));
  const before = messageRows(page).length;
  await clickOn(page.elements.loadOlder);
  await waitFor(
    () => messageRows(page).length > before,
    "older messages to load",
  );
  await settle();
});

step(
  "the previously visible message remains at the same visual position",
  () => {
    const known = recall<HTMLElement>("knownRow");
    expect(
      known.isConnected,
      "the message the visitor was reading was replaced",
    );
    const drift = Math.abs(
      offsetInHistory(known) - recall<number>("knownOffset"),
    );
    expect(drift <= 1, `the message the visitor was reading moved ${drift} px`);
  },
);

step(
  "another member's message arrives away from the bottom of the scroll position",
  async () => {
    const page = activePage();
    scrollHistoryTo(page, 0);
    await settle();
    remember("scrollTopBefore", page.elements.history.scrollTop);
    remember(
      "arrival",
      post({ body: "Sudah di jalan pulang", sender: AYAH() }),
    );
    await settle();
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A new message is announced to assistive technology without moving focus from the composer
step("a live-region announcement names the new message", async () => {
  const arrival = recall<{ body: string }>("arrival");
  await waitFor(
    () =>
      announcement().includes(arrival.body) && announcement().includes("Ayah"),
    "the arrival to be announced",
  );
});

step("focus remains in the composer", () => {
  const page = activePage();
  expect(
    page.document.activeElement === page.elements.input,
    "focus moved away from the message input",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A new message away from the bottom shows "New messages below" instead of scrolling
step("{string} is shown instead of auto-scrolling", (label) => {
  const page = activePage();
  const button = page.elements.newMessages;
  expect(
    isRendered(button) && button.textContent?.trim() === label,
    `the room shows ${JSON.stringify(button.textContent?.trim())}`,
  );
  expect(
    page.elements.history.scrollTop === recall<number>("scrollTopBefore"),
    "the history scrolled on its own",
  );
  const arrival = recall<{ id: string }>("arrival");
  const row = rowFor(arrival.id);
  expect(row === null || !isInView(row), "the arrival was scrolled into view");
});

// --- Rule: Push permission UX and no authenticated caching ------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The room shows the correct push permission state
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The room shows that notifications are blocked
step("the visitor's device reports push state {string}", (state) => {
  device().push = asDouble<ReturnType<typeof device>["push"]>(state);
  if (state === "subscription active") {
    server().pushBindings.set(visitor().id, true);
  }
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member disables notifications from the room
step("the room shows the control {string}", async (text) => {
  const control = activePage().elements.pushControl;
  await waitFor(
    () => control.textContent?.trim() === text,
    `the push control to read ${JSON.stringify(text)} (it reads ${JSON.stringify(control.textContent?.trim())})`,
  );
});

step(
  "a visitor opens {string} with an active push subscription",
  async (pathname) => {
    device().push = "subscription active";
    server().pushBindings.set(visitor().id, true);
    ensureConversation();
    const page = await openRoomPage({ pathname });
    await waitFor(
      () => !hidden(page.elements.pushDisable),
      "the room to offer turning notifications off",
    );
  },
);

step("the visitor selects {string}", async (label) => {
  const page = activePage();
  const control = [page.elements.pushControl, page.elements.pushDisable].find(
    (button) => button.textContent?.trim() === label && isRendered(button),
  );
  if (!control) throw new Error(`the room offers no ${JSON.stringify(label)}`);
  await clickOn(control);
  await settle();
});

step("a visitor has exchanged messages", async () => {
  const worker = loadServiceWorker();
  await worker.install();
  await worker.activate();
  device().serviceWorker = worker;
  ensureConversation();
  await openRoomPage();
  const id = await sendThroughComposer("Cache probe from the visitor");
  expect(id !== null, "the room refused to queue the message");
  await expectStatus(id ?? "", STATUS.SENT);
  const reply = post({ body: "Cache probe from Ayah", sender: AYAH() });
  await waitFor(() => rowFor(reply.id) !== null, "the reply to arrive");
});

step("the visitor opens the room while offline", async () => {
  const worker = device().serviceWorker;
  if (!worker) throw new Error("no service worker is installed");
  worker.online = false;
  const response = await worker.fetch(ROOM_PATH, { mode: "navigate" });
  remember("offlineAnswered", response !== null);
  remember("offlinePage", (await response?.text()) ?? "");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Opening the room offline shows no signed-in messages from the device's saved copy
step("the page shows no messages and no signed-in content", () => {
  // The positive control: the worker answered the offline navigation at all.
  expect(
    recall<boolean>("offlineAnswered"),
    "the worker answered no offline navigation",
  );
  const html = recall<string>("offlinePage");
  expect(
    !html.includes(AUTHENTICATED_MARKER),
    "the offline page holds signed-in content",
  );
  expect(
    !html.includes("Cache probe"),
    "the offline page shows a message the visitor exchanged",
  );
});

// --- Rule: Responsive and accessible presentation ------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Typing right after choosing Reply reaches the message input
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Every control in the room is reachable by keyboard with a visible focus indicator
step("the viewport is set to {string}", (description) => {
  const match = /(\d+)x(\d+)(?:\s+(\d+)%)?/u.exec(description);
  if (!match) throw new Error(`unreadable viewport ${description}`);
  const zoom = match[3] ? Number(match[3]) / 100 : 1;
  // Zooming in is a narrower viewport in CSS pixels.
  device().viewport = {
    width: Math.round(Number(match[1]) / zoom),
    height: Math.round(Number(match[2]) / zoom),
    deviceScaleFactor: zoom,
  };
});

/** Every control a member can operate in the room, outside the message rows. */
function roomControls(page: Page): HTMLElement[] {
  const room = page.elements.room;
  if (!room) throw new Error("no room is rendered");
  const controls = [
    ...room.querySelectorAll<HTMLElement>(
      "a[href], button, textarea, input, select",
    ),
  ].filter(
    (element) =>
      !asDom<HTMLButtonElement>(element).disabled &&
      isRendered(element) &&
      element.closest('[data-role="family-chat-message"]') === null,
  );
  const stop = page.elements.list.querySelector<HTMLElement>(
    '[data-role="family-chat-message"][tabindex="0"]',
  );
  return stop ? [...controls, stop] : controls;
}

function hasFocusRing(element: HTMLElement): boolean {
  const style = computedStyleOf(element);
  const outline =
    style.outlineStyle !== "" &&
    style.outlineStyle !== "none" &&
    // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseFloat reads the number in a CSS length such as "12px"; Number would reject the unit
    Number.parseFloat(style.outlineWidth || "0") > 0;
  const shadow = style.boxShadow !== "" && style.boxShadow !== "none";
  return outline || shadow;
}

step(
  "every control is reachable by keyboard with a visible focus indicator",
  async () => {
    const page = activePage();
    const sheet = page.document.styleSheets[0];
    expect(
      sheet !== undefined && sheet.cssRules.length > 0,
      "the shipped stylesheet did not load into the page",
    );
    const controls = roomControls(page);
    expect(controls.length > 0, "the room renders no controls");
    asDom<HTMLElement | null>(page.document.activeElement)?.blur?.();
    const reached = new Set<HTMLElement>();
    const order = tabOrder(page.document);
    for (let press = 0; press < order.length + 1; press += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each key press must land before the next one is read, because focus moves with every press
      await pressKey("Tab");
      const focused = asDom<HTMLElement | null>(page.document.activeElement);
      if (!focused) continue;
      reached.add(focused);
      expect(
        focused.matches(":focus-visible") && hasFocusRing(focused),
        `${focused.dataset["role"] ?? focused.tagName} shows no focus indicator ` +
          `(:focus-visible ${String(focused.matches(":focus-visible"))}, outline ` +
          `${JSON.stringify(computedStyleOf(focused).outline)})`,
      );
    }
    const missed = controls.filter((control) => !reached.has(control));
    expect(
      missed.length === 0,
      `Tab never reaches ${JSON.stringify(missed.map((control) => control.dataset["role"] ?? control.tagName))}`,
    );
  },
);

/** A length the browser would resolve without layout, in CSS pixels. */
function absoluteLength(value: string): number | null {
  const match = /^(-?[\d.]+)(px|rem|em)$/u.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  return match[2] === "px" ? amount : amount * 16;
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The room has no horizontal page scroll
step("no horizontal page scroll is present", () => {
  const page = activePage();
  const viewport = page.device.viewport.width;
  const win = page.window;
  expect(
    win.innerWidth === viewport,
    `the page is ${win.innerWidth} px wide, not ${viewport}`,
  );
  const room = page.elements.room;
  if (!room) throw new Error("no room is rendered");
  const roomStyle = win.getComputedStyle(asDouble<never>(room));
  expect(
    roomStyle.display !== "",
    "the shipped stylesheet did not apply to the room",
  );
  const tooWide: string[] = [];
  for (const element of [room, ...room.querySelectorAll<HTMLElement>("*")]) {
    if (!isRendered(element)) continue;
    const style = win.getComputedStyle(asDouble<never>(element));
    for (const property of ["width", "min-width"] as const) {
      const length = absoluteLength(style.getPropertyValue(property));
      if (length !== null && length > viewport) {
        tooWide.push(
          `${element.className || element.tagName} ${property}: ${style.getPropertyValue(property)}`,
        );
      }
    }
  }
  expect(
    tooWide.length === 0,
    `wider than the ${viewport} px viewport: ${tooWide.join(", ")}`,
  );
});
