// Step bindings for the reply scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature -- the `Message
// actions`, `Composing a reply`, `Reading a reply`, and `Keyboard reach of
// the message history` rules, plus the offline-queue and cross-revision
// rollback scenarios that carry a reply.
//
// Same room as `family_chat.steps.ts` (`support/browser_room.ts`): the
// production room booted from the shipped template, driven by the member's
// own pointer and keys.
import { asDom } from "../support/boundary";
import { STATUS } from "../../js/family_chat/outbox.js";
import {
  activePage,
  committedFor,
  device,
  namespaceOf,
  openRoomPage,
  otherMember,
  post,
  reloadPage,
  requireRow,
  rowFor,
  server,
  setDeviceOnline,
  settle,
  shownStatus,
  visitor,
  waitFor,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  expect,
  messageElement,
  open,
  quoteIn,
  replyThroughMenu,
  requireTarget,
  step,
  targetId,
} from "./family_chat_reply.part1.steps";
import { ORIGINAL } from "./family_chat_reply.part4.steps";

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A quote exposes an accessible name naming its sender
step("a reply quoting a message from {string} is rendered", async (sender) => {
  const original = post({ body: ORIGINAL, sender: otherMember(sender) });
  remember("targetId", original.id);
  remember("targetBody", ORIGINAL);
  const reply = post({
    body: "Oke, aku siap",
    replyToMessageId: original.id,
    sender: visitor(),
  });
  remember("replyId", reply.id);
  await openRoomPage();
});

step("assistive technology reads that reply", () => {
  // Nothing to do to the page: what a screen reader reads is what the
  // markup already exposes. The two Thens below are that reading.
  quoteIn(messageElement(recall<string>("replyId")));
});

step("the quote exposes an accessible name naming {string}", (sender) => {
  const label = quoteIn(messageElement(recall<string>("replyId"))).getAttribute(
    "aria-label",
  );
  expect(
    label === `Reply to ${sender}: ${ORIGINAL}. Go to that message.`,
    `the quote's accessible name is ${JSON.stringify(label)}`,
  );
});

step("the quote is exposed as an activatable control", () => {
  const quote = asDom<HTMLButtonElement>(
    quoteIn(messageElement(recall<string>("replyId"))),
  );
  expect(quote.tagName === "BUTTON", `the quote is a ${quote.tagName}`);
  expect(quote.type === "button", `the quote's type is ${quote.type}`);
  // An explicit role replaces the button's own for assistive technology.
  const role = quote.getAttribute("role") ?? "button";
  expect(role === "button", `the quote is exposed as ${role}`);
  expect(!quote.disabled, "the quote is disabled");
  expect(
    quote.closest('[aria-hidden="true"]') === null,
    "the quote is hidden from assistive technology",
  );
});

// --- Offline queueing of a reply ------------------------------------------
function storedRow(id: string): Record<string, unknown> | undefined {
  return device()
    .persistence.rowsFor(namespaceOf(visitor()))
    .find((row) => row.clientMessageId === id);
}

async function queueOfflineReply(): Promise<void> {
  const page = activePage();
  const id = await replyThroughMenu(requireTarget(), "Oke, aku siap");
  if (id === null || id === "") {
    throw new Error("the reply was not queued");
  }
  remember("clientMessageId", id);
  await waitFor(
    () => storedRow(id) !== undefined,
    "the reply to reach the device's queue",
  );
  expect(page === activePage(), "queueing the reply navigated away");
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: An offline reply waits for the connection and stays a reply
step("the visitor is offline with the room open", async () => {
  await open([{ body: ORIGINAL }]);
  setDeviceOnline(device(), false);
  await settle();
});

step("the visitor replies to a committed message", async () => {
  await queueOfflineReply();
});

step("the queued message shows status {string}", async (expected) => {
  const id = recall<string>("clientMessageId");
  await waitFor(
    () => shownStatus(requireRow(id)) === expected,
    `the queued reply to show ${JSON.stringify(expected)}`,
  );
});

step(
  "the waiting message will send as a reply to the message it answers",
  () => {
    const row = storedRow(recall<string>("clientMessageId"));
    expect(
      row?.["replyToMessageId"] === targetId(),
      `the waiting message would send with target ${JSON.stringify(row?.["replyToMessageId"])}`,
    );
  },
);

step("an offline reply is queued", async () => {
  await open([{ body: ORIGINAL }]);
  setDeviceOnline(device(), false);
  await settle();
  await queueOfflineReply();
});

step("the visitor reopens {string} while still offline", async () => {
  expect(!device().online, "the device came back online before the reopen");
  await reloadPage();
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A queued reply survives closing the app
step("the queued reply is still present with its target", async () => {
  const id = recall<string>("clientMessageId");
  // A fresh runtime: the row on screen came back from the device's store.
  await waitFor(
    () => rowFor(id) !== null,
    "the queued reply to be shown again",
  );
  expect(
    shownStatus(requireRow(id)) !== STATUS.SENT &&
      committedFor(id) === undefined,
    "the reply was sent while the device was offline",
  );
  expect(
    storedRow(id)?.["replyToMessageId"] === targetId(),
    "the surviving record lost its reply target",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A queued reply commits with its link on reconnect
step("the reply reaches status {string} exactly once", async (expected) => {
  const id = recall<string>("clientMessageId");
  expect(expected === STATUS.SENT, `unexpected status ${expected}`);
  await waitFor(
    () => committedFor(id) !== undefined && rowFor(id) === null,
    "the reply to reach Sent",
  );
  const commits = server().sendAttempts.filter(
    (attempt) => attempt.clientMessageId === id && attempt.outcome === "commit",
  );
  expect(commits.length === 1, `the reply was sent ${commits.length} times`);
  const copies = server().messages.filter(
    (message) => message.body === "Oke, aku siap",
  );
  expect(copies.length === 1, `the reply committed ${copies.length} times`);
});

step("the committed message renders its quote", async () => {
  const committed = committedFor(recall<string>("clientMessageId"));
  if (!committed) {
    throw new Error("nothing was committed");
  }
  await waitFor(
    () => rowFor(committed.id) !== null,
    "the committed reply to render",
  );
  const quote = quoteIn(messageElement(committed.id));
  expect(
    quote.dataset["targetMessageId"] === targetId(),
    `the committed reply quotes ${String(quote.dataset["targetMessageId"])}`,
  );
});
