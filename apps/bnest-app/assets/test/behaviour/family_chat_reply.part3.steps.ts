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
  menuButtons,
  open,
  openMenuOn,
  requireTarget,
  step,
} from "./family_chat_reply.part1.steps";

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
  if (state === "Waiting for connection") {
    setDeviceOnline(page.device, false);
  }
  if (state === "Sending") {
    server().setSendOutcome(visitor().id, "hold");
  }
  if (state === "Retrying") {
    server().setSendOutcome(visitor().id, "offline");
  }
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
