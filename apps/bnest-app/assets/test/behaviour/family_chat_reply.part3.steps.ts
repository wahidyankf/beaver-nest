import {
  activePage,
  clickOn,
  committedFor,
  dropSockets,
  hidden,
  messageRows,
  openRoomPage,
  post,
  pressKey,
  reconnectSockets,
  rowFor,
  server,
  settle,
  typeText,
  visitor,
  waitFor,
  watchPendingRows,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  AYAH,
  chooseMenuItem,
  expect,
  messageElement,
  open,
  quoteIn,
  step,
  targetId,
} from "./family_chat_reply.part1.steps";

step("the visitor presses Escape in the message input", async () => {
  const page = activePage();
  page.elements.input.focus();
  await pressKey("Escape");
});

step("the reply strip is gone", () => {
  expect(
    hidden(activePage().elements.replyStrip),
    "the reply strip is still showing",
  );
});

step("the message input still holds {string}", (draft) => {
  const { input } = activePage().elements;
  expect(
    input.value === draft,
    `the input holds ${JSON.stringify(input.value)}`,
  );
});

step(
  "the visitor chooses {string} and types {string} at once",
  async (label, text) => {
    await chooseMenuItem(label);
    // The keys go to whatever holds focus at that instant, with no wait for focus to settle: that is the case under test.
    typeText(text);
  },
);

step("the message input holds {string}", (text) => {
  const { input } = activePage().elements;
  expect(
    input.value === text,
    `the input holds ${JSON.stringify(input.value)}`,
  );
});

step(
  "a moment later keyboard focus is still in the message input",
  async () => {
    // The fake clock advances the page's own timers; a real wait would make the scenario depend on host speed.
    const page = activePage();
    page.clock.advance(1_000);
    await settle();
    expect(
      page.document.activeElement === page.elements.input,
      "keyboard focus left the message input",
    );
  },
);

step("no reply strip is shown", async () => {
  await settle();
  expect(
    hidden(activePage().elements.replyStrip),
    "a reply strip is still showing",
  );
});

export async function sendAndCommit(body: string): Promise<string> {
  const page = activePage();
  const queued = watchPendingRows(page);
  page.elements.input.focus();
  typeText(body);
  await clickOn(page.elements.send);
  await waitFor(() => queued.length > 0, "the message to be queued");
  const id = queued[0] ?? "";
  await waitFor(() => committedFor(id) !== undefined, "the message to commit");
  await settle();
  return id;
}

step("the visitor sends the message", async () => {
  await sendAndCommit("Oke");
  expect(
    hidden(activePage().elements.replyStrip),
    "the reply strip stayed after sending",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Sending clears the reply target
step("the next message the visitor sends carries no reply target", async () => {
  const id = await sendAndCommit("Dan satu lagi");
  const attempt = server().sendAttempts.find(
    (candidate) => candidate.clientMessageId === id,
  );
  expect(
    attempt?.replyToMessageId === undefined,
    `the next message was sent replying to ${String(attempt?.replyToMessageId)}`,
  );
  expect(
    committedFor(id)?.replyTo === null,
    "the next message committed as a reply",
  );
});

// --- Rule: Reading a reply ------------------------------------------------
export const ORIGINAL = "Nanti aku jemput jam 5";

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
    sender: AYAH(),
    replyToMessageId: targetId(),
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
    for (let index = 0; index < 55; index += 1) {
      post({ body: `Filler ${index}`, sender: AYAH() });
    }
    const page = await openRoomPage();
    const replyId = recall<string>("replyId");
    expect(rowFor(replyId) === null, "the reply was already on the first page");
    for (
      let pageLoad = 0;
      pageLoad < 5 && rowFor(replyId) === null;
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
    sender: visitor(),
    replyToMessageId: targetId(),
  });
  remember("replyId", b.id);
});

step("a reply to B is rendered", async () => {
  const c = post({
    body: "Message C",
    sender: AYAH(),
    replyToMessageId: recall<string>("replyId"),
  });
  remember("thirdId", c.id);
  await waitFor(() => rowFor(c.id) !== null, "the reply to B to render");
  expect(
    messageRows().length === 3,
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
    post({ body: `${label} ${index}`, sender: AYAH() });
  }
  const reply = post({
    body: `${label} reply`,
    sender: AYAH(),
    replyToMessageId: original.id,
  });
  remember("replyId", reply.id);
  await openRoomPage();
  expect(rowFor(reply.id) !== null, "the reply is not on the first page");
}
