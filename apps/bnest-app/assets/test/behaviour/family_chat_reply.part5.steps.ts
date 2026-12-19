import {
  clickOn,
  dropSockets,
  messageRows,
  openRoomPage,
  post,
  reconnectSockets,
  rowFor,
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
  step,
  targetId,
} from "./family_chat_reply.part1.steps";
import { ORIGINAL } from "./family_chat_reply.part4.steps";

/** Enough filler to push a reply past the first page and onto an older one. */
const FILLER_MESSAGES = 55;
/** More older pages than the reply can be away. */
const PAGE_LOADS_MAX = 5;
/** The three messages of the reply chain: A, B, and the reply to B. */
const CHAIN_LENGTH = 3;
/** A reply close enough to be on the first page. */
const NEAR_REPLY_DISTANCE = 10;

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A reply carries its quote through each arrival path
step("another member has replied to one of the visitor's messages", () => {
  const original = post({ body: ORIGINAL, sender: visitor() });
  remember("targetId", original.id);
  remember("targetBody", ORIGINAL);
});

/** Ayah's reply, committed now. */
function commitReply(): void {
  const reply = post({
    body: "Oke, aku siap",
    replyToMessageId: targetId(),
    sender: ayah(),
  });
  remember("replyId", reply.id);
}

step(
  "the reply reaches the visitor through the first history page",
  async () => {
    commitReply();
    await openRoomPage();
  },
);

step(
  "the reply reaches the visitor through an older history page",
  async () => {
    commitReply();
    for (let index = 0; index < FILLER_MESSAGES; index += 1) {
      post({ body: `Filler ${index}`, sender: ayah() });
    }
    const page = await openRoomPage();
    const replyId = recall<string>("replyId");
    expect(rowFor(replyId) === null, "the reply was already on the first page");
    for (
      let pageLoad = 0;
      pageLoad < PAGE_LOADS_MAX && rowFor(replyId) === null;
      pageLoad += 1
    ) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each step settles before the next one starts, so the page state is read in order
      await clickOn(page.elements.loadOlder);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each step settles before the next one starts, so the page state is read in order
      await settle();
    }
  },
);

step(
  "the reply reaches the visitor through the live subscription",
  async () => {
    await openRoomPage();
    commitReply();
    await settle();
  },
);

step(
  "the reply reaches the visitor through reconnect catch-up after a dropped socket",
  async () => {
    const page = await openRoomPage();
    dropSockets(page);
    // Committed while the socket is gone: no push can carry it.
    commitReply();
    expect(
      rowFor(recall<string>("replyId")) === null,
      "the reply arrived by push",
    );
    reconnectSockets(page);
    await settle();
  },
);

step("the reply renders a quote naming the original sender", async () => {
  const replyId = recall<string>("replyId");
  await waitFor(() => rowFor(replyId) !== null, "the reply to render");
  const sender = quoteIn(messageElement(replyId)).querySelector(
    '[data-role="family-chat-message-quote-sender"]',
  );
  expect(
    sender?.textContent === visitor().displayName,
    `the quote names ${JSON.stringify(sender?.textContent)}`,
  );
});

step("the quote shows the original message text", () => {
  const preview = quoteIn(
    messageElement(recall<string>("replyId")),
  ).querySelector('[data-role="family-chat-message-quote-preview"]');
  expect(
    preview?.textContent === recall<string>("targetBody"),
    `the quote shows ${JSON.stringify(preview?.textContent)}`,
  );
});

step("message A exists", async () => {
  await open([{ body: "Message A" }]);
});

step("message B is a reply to A", () => {
  const b = post({
    body: "Message B",
    replyToMessageId: targetId(),
    sender: visitor(),
  });
  remember("replyId", b.id);
});

step("a reply to B is rendered", async () => {
  const c = post({
    body: "Message C",
    replyToMessageId: recall<string>("replyId"),
    sender: ayah(),
  });
  remember("thirdId", c.id);
  await waitFor(() => rowFor(c.id) !== null, "the reply to B to render");
  expect(
    messageRows().length === CHAIN_LENGTH,
    `the room rendered ${messageRows().length} messages`,
  );
});

step("that reply shows a quote of B", () => {
  const quote = quoteIn(messageElement(recall<string>("thirdId")));
  expect(
    quote.dataset["targetMessageId"] === recall<string>("replyId"),
    `the quote points at ${String(quote.dataset["targetMessageId"])}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A reply to a reply shows only one level of quote
step("that quote shows no quote of its own", () => {
  const quote = quoteIn(messageElement(recall<string>("thirdId")));
  expect(
    quote.querySelector('[data-role="family-chat-message-quote"]') === null,
    "the quote card nests a second quote",
  );
});

export async function openWithDistantReply(
  distance: number,
  label: string,
): Promise<void> {
  const original = post({ body: `${label} original`, sender: visitor() });
  remember("targetId", original.id);
  for (let index = 0; index < distance; index += 1) {
    post({ body: `${label} ${index}`, sender: ayah() });
  }
  const reply = post({
    body: `${label} reply`,
    replyToMessageId: original.id,
    sender: ayah(),
  });
  remember("replyId", reply.id);
  await openRoomPage();
  expect(rowFor(reply.id) !== null, "the reply is not on the first page");
}

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The original is already on screen
step("a reply and the message it quotes are both loaded", async () => {
  await openWithDistantReply(NEAR_REPLY_DISTANCE, "Jump");
  expect(rowFor(targetId()) !== null, "the quoted message is not loaded");
});
