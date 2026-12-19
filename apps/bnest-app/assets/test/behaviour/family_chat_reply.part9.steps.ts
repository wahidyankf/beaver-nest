import { STATUS } from "../../js/family_chat/outbox.js";
import {
  activePage,
  committedFor,
  device,
  dropSockets,
  hasActivePage,
  messageRows,
  namespaceOf,
  openRoomPage,
  post,
  previousBundleMismatches,
  reconnectSockets,
  rowFor,
  rollBackServer,
  server,
  setDeviceOnline,
  settle,
  visitor,
  waitFor,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  ayah,
  expect,
  messageElement,
  open,
  quoteIn,
  replyThroughMenu,
  requireTarget,
  step,
  targetId,
  unrecoveredRefusals,
} from "./family_chat_reply.part1.steps";
import { ORIGINAL, sendAndCommit } from "./family_chat_reply.part4.steps";

/** How long before now the leftover message was written. */
const WRITTEN_AGO_MS = 60_000;

step(
  "a message was left waiting to send before the app was updated",
  async () => {
    post({ body: ORIGINAL, sender: ayah() });
    const id = "a1b2c3d4-0000-4000-8000-000000000048";
    // The row exactly as a bundle from before replies wrote it: the key is
    // absent, not empty.
    device().persistence.seed(namespaceOf(visitor()), {
      attempt: 0,
      body: "Written before replies existed",
      clientMessageId: id,
      createdAt: device().now - WRITTEN_AGO_MS,
      nextRetryAt: 0,
      retryCount: 0,
      status: STATUS.WAITING,
    });
    remember("clientMessageId", id);
    setDeviceOnline(device(), false);
    await openRoomPage();
    await waitFor(() => rowFor(id) !== null, "the stored message to be shown");
  },
);

step("that message reaches status {string}", async (expected) => {
  const id = recall<string>("clientMessageId");
  expect(expected === STATUS.SENT, `unexpected status ${expected}`);
  await waitFor(
    () => committedFor(id) !== undefined && rowFor(id) === null,
    "the stored message to reach Sent",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message queued before the update still sends after it
step("it commits as an ordinary message", () => {
  const id = recall<string>("clientMessageId");
  const attempts = server().sendAttempts.filter(
    (attempt) => attempt.clientMessageId === id,
  );
  expect(
    attempts.every((attempt) => attempt.replyToMessageId === undefined),
    "the stored message was sent with a reply target",
  );
  expect(
    committedFor(id)?.replyTo === null,
    "the stored message committed as a reply",
  );
});

// --- Earlier revision and rollback ----------------------------------------
/** The held page sent the frozen previous bundle's documents and nothing else. */
function expectPreviousBundle(): void {
  const mismatches = previousBundleMismatches();
  expect(
    mismatches.length === 0,
    `the held page did not send the previous bundle: ${mismatches.join("; ")}`,
  );
}

step("the newer app version is live", () => {
  // The routed revision is freshly started: no page has opened the room
  // against it yet, and its wire holds no requests from a previous route.
  expect(!hasActivePage(), "a page is already open against the revision");
  expect(server().wire.length === 0, "the revision already served requests");
});

step(
  "a browser running the previous app version opens {string}",
  async (pathname) => {
    // The held bundle is the pre-reply bundle: every document it sends is
    // the frozen one from before replies, judged by this revision's schema.
    post({ body: "Dinner is ready", sender: ayah() });
    await openRoomPage({ bundle: "previous", pathname });
  },
);

step("the room loads", async () => {
  const page = activePage();
  await settle();
  expect(messageRows(page).length > 0, "the room rendered no history");
  expect(
    page.elements.room?.dataset["connectionState"] === "ready",
    "the room did not finish loading",
  );
  expect(
    unrecoveredRefusals().length === 0,
    `the server refused ${JSON.stringify(unrecoveredRefusals())}`,
  );
  // Every message the server holds is on screen with its text, so a field
  // the room needs cannot go missing without a failure.
  for (const message of server().messages) {
    expect(
      rowFor(message.id)?.textContent.includes(message.body) === true,
      `message ${message.id} is not shown with its body`,
    );
  }
  if (page.bundle === "previous") {
    expectPreviousBundle();
  }
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A browser still running the older app version can open the room and send after an update
step("the visitor can send a message normally", async () => {
  const id = await sendAndCommit("Masih bisa kirim");
  const committed = committedFor(id);
  expect(committed?.body === "Masih bisa kirim", "the message did not commit");
  expect(rowFor(committed?.id ?? "") !== null, "the sent message is not shown");
  expect(unrecoveredRefusals().length === 0, "the server refused the send");
  expectPreviousBundle();
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: After the app is rolled back, a visitor on the newer version can still open the room, reply, and see earlier quotes
step("a visitor on the newer version has a reply on screen", async () => {
  await open([{ body: "Jam berapa?" }]);
  const id = await replyThroughMenu(requireTarget(), "Jam lima");
  await waitFor(
    () => committedFor(id ?? "") !== undefined,
    "the reply to commit",
  );
  await settle();
  remember("firstReplyId", committedFor(id ?? "")?.id);
  quoteIn(messageElement(recall<string>("firstReplyId")));
});

step("the app is rolled back to the previous version", async () => {
  // The routed slot answers from the frozen earlier schema from here on, so
  // the held bundle's documents and its reconnected subscription are judged
  // by it. The route change ends the connections to the rolled-back slot;
  // the page itself, and the bundle it loaded, stay.
  rollBackServer();
  const page = activePage();
  dropSockets(page);
  reconnectSockets(page);
  await settle();
});

step("the visitor replies again with the bundle it still holds", async () => {
  expect(hasActivePage(), "the held page was closed");
  const id = await replyThroughMenu(requireTarget(), "Jam lima ya");
  await settle();
  // The held bundle names attachmentIds until the rolled-back slot refuses
  // it once; that refusal is the detection signal its fallback recovers
  // from, so only a refusal of some other shape fails the held bundle.
  const unrecovered = unrecoveredRefusals();
  expect(
    unrecovered.length === 0,
    `the rolled-back slot refused the held bundle: ${JSON.stringify(unrecovered)}`,
  );
  await waitFor(
    () => committedFor(id ?? "") !== undefined,
    "the second reply to commit",
  );
  await settle();
  remember("secondReplyId", committedFor(id ?? "")?.id);
  const attempt = server().sendAttempts.find(
    (candidate) => candidate.clientMessageId === id,
  );
  expect(
    attempt?.replyToMessageId === targetId(),
    "the second reply was sent without its target",
  );
});
