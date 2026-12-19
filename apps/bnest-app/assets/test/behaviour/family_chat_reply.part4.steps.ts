import {
  activePage,
  announcement,
  clickOn,
  committedFor,
  hidden,
  pressKey,
  server,
  settle,
  typeText,
  waitFor,
  watchPendingRows,
} from "./support/browser_room";
import {
  chooseMenuItem,
  expect,
  graphemeCount,
  open,
  openMenuOn,
  requireTarget,
  step,
} from "./family_chat_reply.part1.steps";

/** A moment: one second of the page's fake time. */
const MOMENT_MS = 1000;

step("keyboard focus is in the message input", () => {
  const page = activePage();
  expect(
    page.document.activeElement === page.elements.input,
    "keyboard focus is not in the message input",
  );
});

step(
  "the room announces that the visitor is replying to {string}",
  (sender) => {
    expect(
      announcement() === `Replying to ${sender}.`,
      `the room announced ${JSON.stringify(announcement())}`,
    );
  },
);

step("the selected message body is {int} graphemes long", async (length) => {
  await open([{ body: "a".repeat(Number(length)) }]);
});

step("the reply strip renders it", async () => {
  await openMenuOn(requireTarget());
  await chooseMenuItem("Reply");
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A long quoted message is shortened in the strip
step("at most {int} graphemes are shown before the ellipsis", (budget) => {
  const shown = activePage().elements.replyStripPreview.textContent;
  // The graphemes kept before the one ellipsis that marks the cut, as the
  // backend driver's `quote_preview_within_budget` counts them.
  const kept = shown.endsWith("…") ? shown.slice(0, -1) : shown;
  expect(
    graphemeCount(kept) <= Number(budget),
    `the strip shows ${graphemeCount(kept)} graphemes before the ellipsis`,
  );
});

step("the shown text ends with an ellipsis", () => {
  expect(
    activePage().elements.replyStripPreview.textContent.endsWith("…"),
    "the shortened preview does not end with an ellipsis",
  );
});

step("the composer shows a reply strip", async () => {
  await open([{ body: "Nanti aku jemput jam 5" }]);
  await openMenuOn(requireTarget());
  await chooseMenuItem("Reply");
  expect(
    !hidden(activePage().elements.replyStrip),
    "the reply strip did not open",
  );
});

step("the visitor has typed {string} without sending", (draft) => {
  const page = activePage();
  page.elements.input.focus();
  typeText(draft);
});

step("the visitor activates the cancel control on the strip", async () => {
  await clickOn(activePage().elements.replyStripCancel);
});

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
    page.clock.advance(MOMENT_MS);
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
