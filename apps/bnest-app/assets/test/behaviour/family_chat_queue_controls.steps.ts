import { STATUS } from "../../js/family_chat/outbox.js";
import {
  activePage,
  clickOn,
  closePage,
  device,
  isRendered,
  messageRows,
  namespaceOf,
  openHomePage,
  openRoomPage,
  otherMember,
  requireRow,
  rowFor,
  sendThroughComposer,
  server,
  setDeviceOnline,
  settle,
  shownStatus,
  visitor,
  waitFor,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  advanceToNextTimer,
  attemptsFor,
  clientMessageId,
  assertThat,
  expectStatus,
  step,
} from "./family_chat_steps_base.steps";

/** Ten minutes, in milliseconds: longer than any retry wait. */
const TEN_MINUTES_MS = 600_000;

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
  assertThat(attemptsFor(id).length === 1, "the retry sent it more than once");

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
  assertThat(
    page.dialogs.length === 1,
    "discarding did not ask for confirmation",
  );
  assertThat(
    rowFor(id) !== null,
    "a declined discard still removed the message",
  );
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
  assertThat(!stored, "the discarded message is still stored on the device");
  assertThat(attemptsFor(id).length === 1, "discarding sent the message");
});

// --- Rule: Auth expiry pause and logout isolation -----------------------------------

step("a message is queued", async () => {
  server().setSendOutcome(visitor().id, "offline");
  const id = await sendThroughComposer("Queued before the session ended");
  assertThat(id !== null, "the room refused to queue the message");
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
  page.clock.advance(TEN_MINUTES_MS);
  await settle();
  const attempts = attemptsFor(clientMessageId()).length;
  assertThat(
    attempts === recall<number>("attemptsAtExpiry"),
    `the queue kept sending after expiry (${attempts} attempts)`,
  );
  assertThat(
    page.elements.room?.dataset["connectionState"] === "auth-expired",
    "the room does not show that the session expired",
  );
  const shown = shownStatus(requireRow(clientMessageId()));
  assertThat(shown === status, `the message shows ${JSON.stringify(shown)}`);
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
    page.clock.advance(TEN_MINUTES_MS);
    await settle(page);
    const drained = server().sendAttempts.filter(
      (attempt) =>
        attempt.clientMessageId === id && attempt.memberId !== owner.id,
    );
    assertThat(
      drained.length === 0,
      "another member's session sent the message",
    );
    assertThat(
      rowFor(id, page) === null,
      "another member's room shows the message",
    );
    const stillQueued = device()
      .persistence.rowsFor(namespaceOf(owner))
      .some((row) => row.clientMessageId === id);
    assertThat(stillQueued, "the owner's queued message was lost");
    assertThat(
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
  page.clock.advance(TEN_MINUTES_MS);
  await settle();
  const attempts = attemptsFor(clientMessageId()).length;
  assertThat(
    attempts === recall<number>("attemptsAtExpiry"),
    `the queue kept sending after expiry (${attempts} attempts)`,
  );
  assertThat(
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
  page.clock.advance(TEN_MINUTES_MS);
  await settle(page);
  const drained = server().sendAttempts.filter(
    (attempt) =>
      attempt.clientMessageId === id && attempt.memberId !== owner.id,
  );
  assertThat(drained.length === 0, "another member's session sent the message");
  assertThat(
    rowFor(id, page) === null,
    "another member's room shows the message",
  );
  const stillQueued = device()
    .persistence.rowsFor(namespaceOf(owner))
    .some((row) => row.clientMessageId === id);
  assertThat(stillQueued, "the owner's queued message was lost");
  assertThat(
    messageRows(page).length > 0,
    "the other member's room did not load",
  );
});

step("the visitor logs out", async () => {
  const id = clientMessageId();
  const stored = device()
    .persistence.rowsFor(namespaceOf(visitor()))
    .some((row) => row.clientMessageId === id);
  assertThat(stored, "nothing was queued on the device before logging out");
  // This session had notifications on, so logout has a binding to end.
  server().pushBindings.set(visitor().id, true);
  await closePage(activePage());
  const home = await openHomePage();
  const button = home.document.querySelector<HTMLButtonElement>(
    "form button[type=submit]",
  );
  if (!button) {
    throw new Error("the home page has no Log out button");
  }
  await clickOn(button);
  await waitFor(() => home.navigatedTo === "/login", "the log-out to submit");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Logging out discards the member's waiting messages
step("the visitor's waiting messages are gone", () => {
  const rows = device().persistence.rowsFor(namespaceOf(visitor()));
  assertThat(
    rows.length === 0,
    `${rows.length} queued messages survived logout`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Logging out turns off push notifications for this device session
step("notifications are turned off for this device", () => {
  assertThat(
    server().logouts.includes(visitor().id),
    "the log-out never reached the server",
  );
  assertThat(
    server().pushBindings.get(visitor().id) === false,
    "the session's push binding is still enabled",
  );
});
