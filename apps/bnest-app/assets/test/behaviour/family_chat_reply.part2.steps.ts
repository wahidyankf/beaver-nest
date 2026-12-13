import { STATUS } from "../../js/family_chat/outbox.js";
import {
  activePage,
  announcement,
  clickOn,
  device,
  hidden,
  otherMember,
  post,
  requireRow,
  server,
  setDeviceOnline,
  shownStatus,
  typeText,
  visitor,
  waitFor,
  watchPendingRows,
} from "./support/browser_room";
import { recall, remember } from "./support/scenario_memory";
import {
  COPIED_ANNOUNCEMENT,
  COPY_REFUSED_ANNOUNCEMENT,
  REPLY_UNAVAILABLE_REASON,
  chooseMenuItem,
  expect,
  graphemeCount,
  menuButtons,
  menuHost,
  messageElement,
  open,
  openMenuOn,
  requireTarget,
  step,
} from "./family_chat_reply.part1.steps";

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Only one menu is open at a time
step("the message action menu is open for one committed message", async () => {
  await open([
    { body: "Dinner is ready" },
    { body: "On my way", from: "visitor" },
  ]);
  const [first, second] = server().messages;
  if (!first || !second)
    throw new Error("the room was seeded with too few messages");
  remember("targetId", first.id);
  remember("secondId", second.id);
  await openMenuOn(messageElement(first.id));
});

step("the visitor opens the menu on a different message", async () => {
  await openMenuOn(messageElement(recall<string>("secondId")));
});

step("only the second message has an open menu", () => {
  const hosts = activePage().document.querySelectorAll(
    '[data-role="family-chat-message-actions"]',
  );
  expect(hosts.length === 1, `the room rendered ${hosts.length} menu hosts`);
  expect(!hidden(menuHost()), "the second message has no open menu");
  expect(
    menuHost().dataset["messageId"] === recall<string>("secondId"),
    "the menu is still open for the first message",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A committed message offers both actions
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Copying a formatted message copies what was typed
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Copying a message with a diagram copies the typed Markdown
step("the visitor opens the action menu on that message", async () => {
  await openMenuOn(requireTarget());
});

step("the menu offers exactly {string} and {string}", (first, second) => {
  const labels = menuButtons().map((item) => item.textContent);
  expect(
    labels.length === 2 && labels[0] === first && labels[1] === second,
    `the menu offers ${JSON.stringify(labels)}`,
  );
});

step("both actions are available", () => {
  const disabled = menuButtons().filter(
    (item) => item.getAttribute("aria-disabled") === "true",
  );
  expect(
    disabled.length === 0,
    "an action is unavailable on a committed message",
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message that is not yet committed cannot be replied to
step("the visitor's own message is in the {string} state", async (state) => {
  await open([{ body: "Dinner is ready" }]);
  const page = activePage();
  // Each state is reached the way the room really reaches it.
  if (state === "Waiting for connection") setDeviceOnline(page.device, false);
  if (state === "Sending") server().setSendOutcome(visitor().id, "hold");
  if (state === "Retrying") server().setSendOutcome(visitor().id, "offline");
  if (state === "Couldn't send") {
    server().setSendOutcome(visitor().id, { code: "VALIDATION_FAILED" });
  }
  const queued = watchPendingRows(page);
  page.elements.input.focus();
  typeText("Oke");
  await clickOn(page.elements.send);
  await waitFor(() => queued.length > 0, "the message to be queued");
  const id = queued[0] ?? "";
  remember("targetId", id);
  const shown = state === "Retrying" ? STATUS.RETRYING : state;
  await waitFor(
    () => shownStatus(requireRow(id)) === shown,
    `the message to show ${JSON.stringify(shown)}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A system message can be replied to like any other
step("the visitor opens the action menu on it", async () => {
  await openMenuOn(requireTarget());
});

step("{string} is present and unavailable", (label) => {
  const button = menuButtons().find((item) => item.textContent === label);
  expect(
    button !== undefined,
    `the menu does not offer ${JSON.stringify(label)}`,
  );
  expect(
    button?.getAttribute("aria-disabled") === "true",
    `${JSON.stringify(label)} is available on a message that is not committed`,
  );
});

step(
  "the menu states that the message must send before it can be replied to",
  () => {
    const button = menuButtons().find((item) => item.textContent === "Reply");
    expect(
      button?.getAttribute("aria-description") === REPLY_UNAVAILABLE_REASON,
      `the menu gives no reason: ${String(button?.getAttribute("aria-description"))}`,
    );
  },
);

function expectAvailable(label: string): void {
  const button = menuButtons().find((item) => item.textContent === label);
  expect(
    button !== undefined,
    `the menu does not offer ${JSON.stringify(label)}`,
  );
  expect(
    button?.getAttribute("aria-disabled") !== "true",
    `${JSON.stringify(label)} is unavailable`,
  );
}

step("{string} remains available", (label) => {
  expectAvailable(label);
});

step("the room holds a committed system message", async () => {
  await open([{ body: "Bunda joined the room", senderKind: "system" }]);
});

step("{string} is available", (label) => {
  expectAvailable(label);
});

step(
  "the visitor opens the action menu on a message whose body is {string}",
  async (body) => {
    await open([{ body }]);
    await openMenuOn(requireTarget());
  },
);

step("the visitor chooses {string}", async (label) => {
  await chooseMenuItem(label);
});

step("the clipboard holds exactly {string}", async (expected) => {
  const { clipboard } = device();
  await waitFor(() => clipboard.writes.length > 0, "a clipboard write");
  expect(
    clipboard.writes.length === 1 && clipboard.writes[0] === expected,
    `the clipboard holds ${JSON.stringify(clipboard.writes)}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Copying a message puts its text on the clipboard
step("the room announces that the message was copied", async () => {
  await waitFor(
    () => announcement() === COPIED_ANNOUNCEMENT,
    "the copy announcement",
  );
});

step("the browser refuses clipboard write access", async () => {
  device().clipboard.refuse = true;
  await open([{ body: "Dinner is ready" }]);
});

step("the visitor chooses {string} on a committed message", async (label) => {
  await openMenuOn(requireTarget());
  await chooseMenuItem(label);
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A refused clipboard is reported, not swallowed
step("the room states that the text could not be copied", async () => {
  await waitFor(
    () => announcement() === COPY_REFUSED_ANNOUNCEMENT,
    "the refused-copy announcement",
  );
});

// --- Rule: Composing a reply ----------------------------------------------
step(
  "the visitor opens the action menu on a message from {string} reading {string}",
  async (sender, body) => {
    post({ body, sender: otherMember(sender) });
    await open();
    await openMenuOn(requireTarget());
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The member abandons the reply
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The reply target does not survive a reload
step("the composer shows a reply strip naming {string}", (sender) => {
  const { elements } = activePage();
  expect(!hidden(elements.replyStrip), "the reply strip is not showing");
  expect(
    elements.replyStripName.textContent === `Replying to ${sender}`,
    `the strip reads ${JSON.stringify(elements.replyStripName.textContent)}`,
  );
});

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Choosing Reply puts the target above the message input
step("the strip shows the text of that message", () => {
  const { elements } = activePage();
  expect(
    elements.replyStripPreview.textContent === recall<string>("targetBody"),
    `the strip shows ${JSON.stringify(elements.replyStripPreview.textContent)}`,
  );
});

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
  const shown = activePage().elements.replyStripPreview.textContent ?? "";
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
    (activePage().elements.replyStripPreview.textContent ?? "").endsWith("…"),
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
