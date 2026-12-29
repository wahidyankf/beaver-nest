import { STATUS } from "../../js/family_chat/outbox.js";
import {
  activePage,
  dropSockets,
  messageRows,
  openRoomPage,
  post,
  reconnectSockets,
  requireWorld,
  rowFor,
  sendThroughComposer,
  server,
  setVisibility,
  settle,
  visitor,
  waitFor,
} from "./support/browser_room";
import type { Page } from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  ayah,
  clientMessageId,
  ensureConversation,
  assertThat,
  expectStatus,
  step,
} from "./family_chat_steps_base.steps";

/** One minute: long enough for the queued send's retry to come due. */
const MINUTE_MS = 60_000;
/** The longest a catch-up may take. */
const CATCH_UP_MAX_MS = 10_000;

// --- Rules: Reconnect across Caddy promotion, visibility, handshake ---------------------

const CONTROL_TOPIC = "__absinthe__:control";

async function openConnectedRoom(pathname: string): Promise<void> {
  ensureConversation();
  const page = await openRoomPage({ pathname });
  const [socket] = page.sockets;
  assertThat(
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
  assertThat(queued !== null, "the room refused to queue the message");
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
    post({ body: "Sent during the cutover", sender: ayah() }),
  );
  // Phoenix reconnects to whatever Caddy now routes.
  reconnectSockets(page);
  await Promise.resolve();
  await Promise.resolve();
  // The queued send's retry comes due while the room is catching up.
  page.clock.advance(MINUTE_MS);
  await settle();
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A connected client reconnects to the promoted slot without a page refresh
step("Caddy promotes a replacement slot", promoteReplacementSlot);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A connected client reconnects to the promoted slot without a page refresh
step("the prior-slot socket closes", () => {
  for (const socket of recall<Page["sockets"]>("priorSockets")) {
    assertThat(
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
    assertThat(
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
    assertThat(
      elapsed < CATCH_UP_MAX_MS,
      `catch-up took ${Math.round(elapsed)} ms`,
    );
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
  assertThat(caughtUp !== -1, "the room never ran a catch-up query");
  assertThat(sent !== -1, "the queued send never drained");
  assertThat(
    sent > caughtUp,
    "the queued send went out before catch-up finished",
  );
});

step("the page does not reload", () => {
  const page = activePage();
  const loads = requireWorld().pages.filter(
    (candidate) =>
      candidate.kind === "room" && candidate.member === page.member,
  ).length;
  assertThat(loads === 1, `the room was loaded ${loads} times`);
  const firstRow = recall<HTMLElement>("firstRow");
  assertThat(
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
    assertThat(!socket.record.open, "the dead connection is still the room's");
  }
  const fresh = page.sockets.filter(
    (socket) => !prior.includes(socket) && socket.record.open,
  );
  assertThat(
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
  const reply = post({ body: "Sent while the tab was hidden", sender: ayah() });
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
    assertThat(resumed.length > 0, "the tab opened no socket after it resumed");
    const topics = resumed.flatMap((socket) => socket.record.joins);
    assertThat(
      topics.includes(CONTROL_TOPIC),
      "the resumed socket never joined the control channel",
    );
    const others = topics.filter((topic) => topic !== CONTROL_TOPIC);
    assertThat(
      others.length === 0,
      `phx_join sent for ${others.join(", ")} after the tab resumed`,
    );
  },
);

// --- Rule: Live join before the room is ready ------------------------------------------

// The room's ready marker, as the member's page shows it.
function readyStateOf(): string | undefined {
  return activePage().elements.room?.dataset["connectionState"];
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
async function openRoomWhileJoining(pathname: string): Promise<void> {
  ensureConversation();
  server().sockets.holdJoins();
  // The open waits for the join, so it runs unawaited until the step that releases the join.
  remember("opening", openRoomPage({ pathname }));
  await waitFor(
    () => server().sockets.heldJoins() > 0,
    "the room to start its live subscription join",
  );
}

step(
  "a visitor opens {string} while the live subscription is still joining",
  openRoomWhileJoining,
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
step(
  "a message is committed while the live subscription is still joining",
  () => {
    remember(
      "gapMessage",
      post({ body: "Sent while the room was joining", sender: ayah() }),
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
step("the room is not ready", () => {
  assertThat(
    readyStateOf() !== "ready",
    "the room was marked ready before its live subscription joined",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
step("the live subscription finishes joining", async () => {
  server().sockets.releaseJoins();
  await recall<Promise<Page>>("opening");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
step("the room is ready", () => {
  assertThat(
    readyStateOf() === "ready",
    "the room did not become ready once its live subscription joined",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready
step("the message committed during the join is shown", async () => {
  const gap = recall<{ id: string }>("gapMessage");
  await waitFor(
    () => rowFor(gap.id) !== null,
    "the message committed during the join to be shown",
  );
});
