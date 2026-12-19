import { STATUS } from "../../js/family_chat/outbox.js";
import {
  activePage,
  device,
  hidden,
  messageRows,
  namespaceOf,
  openRoomPage,
  requireRow,
  sendThroughComposer,
  server,
  setDeviceOnline,
  settle,
  shownStatus,
  startWorld,
  visibleRemediation,
  visitor,
  waitFor,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  attemptsFor,
  clientMessageId,
  ensureConversation,
  assertThat,
  expectStatus,
  step,
} from "./family_chat_steps_base.steps";

/** Ten minutes, in milliseconds: longer than any retry wait. */
const TEN_MINUTES_MS = 600_000;
/** How many messages the full-queue scenario sends. */
const FULL_QUEUE = 100;

// --- Background ---------------------------------------------------------------

step("an approved user is logged in", () => {
  startWorld();
});

// --- Rule: Canonical route ------------------------------------------------------

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The room shows an empty state before any message
step("a visitor opens {string} with no messages", async (pathname) => {
  await openRoomPage({ pathname });
  assertThat(
    messageRows().length === 0,
    "the room holds messages before the first one arrives",
  );
});

step("the room shows {string}", (text) => {
  const notice = activePage().elements.empty;
  assertThat(!hidden(notice), "the empty state notice is hidden");
  assertThat(
    notice.textContent.includes(text),
    `the empty state notice does not show ${JSON.stringify(text)}`,
  );
});

step("the first message arrives", async () => {
  const id = await sendThroughComposer("Hello from home");
  assertThat(id !== null, "the room refused to queue the first message");
  await waitFor(() => messageRows().length > 0, "the first message to render");
});

step("the empty state notice is gone", () => {
  assertThat(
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
  assertThat(id !== null, "the room refused to queue the message");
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
    assertThat(id !== null, "the room refused to queue the message");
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
    assertThat(id !== null, "the room refused to queue the message");
    remember("clientMessageId", id);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A non-retryable rejection shows Couldn't send
step("no automatic retry is attempted", async () => {
  const page = activePage();
  const id = clientMessageId();
  await expectStatus(id, STATUS.FAILED);
  page.clock.advance(TEN_MINUTES_MS);
  await settle();
  const attempts = attemptsFor(id).length;
  assertThat(
    attempts === 1,
    `the room sent the rejected message ${attempts} times`,
  );
  assertThat(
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
      assertThat(id !== null, `message ${index} was refused before the cap`);
    }
    const stored = device().persistence.rowsFor(namespaceOf(visitor())).length;
    assertThat(stored === Number(count), `the queue holds ${stored} messages`);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A 101st waiting message in one room is refused with a retry-or-discard hint
step("the visitor attempts to queue one more message", async () => {
  remember("refusedId", await sendThroughComposer("One more message"));
});

step("the new message is not queued", () => {
  const page = activePage();
  assertThat(
    recall<string | null>("refusedId") === null,
    "the 101st message was queued",
  );
  const stored = device().persistence.rowsFor(namespaceOf(visitor())).length;
  assertThat(stored === FULL_QUEUE, `the queue holds ${stored} messages`);
  const pending = messageRows().filter(
    (row) => row.dataset["deliveryState"] !== "committed",
  ).length;
  assertThat(
    pending === FULL_QUEUE,
    `the room shows ${pending} queued messages`,
  );
  assertThat(
    page.elements.input.value === "One more message",
    "the refused draft was not kept in the input",
  );
});

step("the composer explains the retry-or-discard remediation", () => {
  const shown = visibleRemediation().toLowerCase();
  assertThat(
    shown.includes("retry") && shown.includes("discard"),
    `the composer shows ${JSON.stringify(visibleRemediation())}`,
  );
});
