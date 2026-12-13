// Step bindings for the Family Chat image attachments rule of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature (`@fe-vitest-unit`).
//
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member sends a photo with a caption and sees the photo on the sent message
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member sends a photo with no caption
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Removing the pending photo sends only the text
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A fifth photo is refused
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A corrupt photo is refused and never sent
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A non-photo file is refused and the draft text remains
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A failed photo upload keeps the draft and can be retried
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A received photo message shows the photo at a fixed size
// The send-while-uploading scenarios live in
// `family_chat_attachments_held.steps.ts` beside the held-upload steps.
//
// Every scenario runs the production room the way a browser does
// (`support/browser_room.ts`): a When puts real files on the shipped photo
// input and fires its change, or clicks the preview controls the room
// rendered; a Then reads the composer's previews, the message rows, or what
// reached the fake server -- never a flag the room keeps about itself.

import {
  activePage,
  attachFilesToDraft,
  clickOn,
  messageRows,
  otherMember,
  post,
  settle,
  uploadControl,
  watchPendingRows,
  waitFor,
  type Page,
} from "./support/browser_room";
import { remember } from "./support/scenario_memory";
import type { StepDefinition, StepHandler } from "./family_chat.steps";
import { asDouble } from "../support/boundary";

const registry: StepDefinition[] = [];

function step(
  expression: string,
  handler: (...args: string[]) => void | Promise<void>,
): void {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  registry.push({ expression, handler: wrapped });
}

export function familyChatAttachmentSteps(): readonly StepDefinition[] {
  return registry;
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

// One-by-one real PNG bytes: the production draft walks the PNG chunks, so
// only bytes a decoder can open earn a preview.
const PNG_BYTES = [
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 120,
  156, 99, 248, 207, 192, 0, 0, 3, 1, 1, 0, 201, 254, 146, 239, 0, 0, 0, 0, 73,
  69, 78, 68, 174, 66, 96, 130,
];

function photoFile(page: Page, name: string): File {
  return asDouble<File>(
    new page.window.File([new Uint8Array(PNG_BYTES)], name, {
      type: "image/png",
    }),
  );
}

function textFile(page: Page, name: string): File {
  return asDouble<File>(
    new page.window.File(["not a photo"], name, { type: "text/plain" }),
  );
}

function previews(page: Page = activePage()): Element[] {
  return [
    ...page.document.querySelectorAll('[data-role="attachment-preview"]'),
  ];
}

function composerExplanation(page: Page = activePage()): string {
  const explanations = [
    ...page.document.querySelectorAll(
      '[data-role="attachment-error"], [data-role="family-chat-remediation"]',
    ),
  ]
    .map((element) => element.textContent?.trim() ?? "")
    .filter((text) => text !== "");
  return explanations.join(" ");
}

/** Sends whatever the draft holds (text already typed, photos attached) and remembers the queued id. */
async function sendDraft(body: string): Promise<void> {
  const page = activePage();
  const queued = watchPendingRows(page);
  page.elements.input.focus();
  page.elements.input.value = body;
  page.elements.input.dispatchEvent(
    asDouble<Event>(new page.window.Event("input", { bubbles: true })),
  );
  await clickOn(page.elements.send);
  await waitFor(
    () => queued.length > 0 || composerExplanation(page) !== "",
    "the draft to be queued or refused",
  );
  expect(queued.length > 0, "the room refused to queue the draft");
  remember("clientMessageId", queued[0]);
  await settle(page);
}

step("the visitor attaches a photo to the draft", async () => {
  const page = activePage();
  await attachFilesToDraft(page, [photoFile(page, "family-photo.png")]);
  expect(previews(page).length === 1, "the attached photo has no preview");
});

step("the visitor attaches {int} photos to the draft", async (count) => {
  const page = activePage();
  const files = Array.from({ length: Number(count) }, (_unused, index) =>
    photoFile(page, `family-photo-${index + 1}.png`),
  );
  await attachFilesToDraft(page, files);
});

step("the visitor attaches a corrupt photo to the draft", async () => {
  const page = activePage();
  const corrupt = asDouble<File>(
    new page.window.File(
      [
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        "junk-bytes-not-a-png",
      ],
      "fake.png",
      { type: "image/png" },
    ),
  );
  await attachFilesToDraft(page, [corrupt]);
});

step("the visitor attaches a text file to the draft", async () => {
  const page = activePage();
  await attachFilesToDraft(page, [textFile(page, "notes.txt")]);
});

step("the visitor types {string} in the draft", async (text) => {
  const page = activePage();
  page.elements.input.focus();
  page.elements.input.value = text;
  page.elements.input.dispatchEvent(
    asDouble<Event>(new page.window.Event("input", { bubbles: true })),
  );
  await settle(page);
});

step("the visitor types {string} and sends the draft", async (text) => {
  await sendDraft(text);
});

step("the visitor sends the draft with its photo", async () => {
  await sendDraft("");
});

step("the visitor removes the attached photo", async () => {
  const page = activePage();
  const remove = page.document.querySelector<HTMLElement>(
    '[data-role="attachment-remove"]',
  );
  expect(remove !== null, "the photo preview has no remove control");
  if (!remove) throw new Error("the photo preview has no remove control");
  await clickOn(remove);
  await settle(page);
});

step("the composer shows {int} photo previews", (count) => {
  expect(
    previews().length === Number(count),
    `the composer shows ${previews().length} photo previews, not ${count}`,
  );
});

step("the composer explains {string}", (message) => {
  expect(
    composerExplanation().includes(message),
    `the composer explains ${JSON.stringify(composerExplanation())}, not ${JSON.stringify(message)}`,
  );
});

step("photo uploads are failing", () => {
  uploadControl.fail = true;
});

step("the composer shows a failed photo with a retry control", async () => {
  const page = activePage();
  await waitFor(
    () =>
      page.document.querySelector('[data-role="attachment-retry"]') !== null,
    "the failed photo's retry control",
  );
});

step("the visitor retries the photo upload", async () => {
  const page = activePage();
  uploadControl.fail = false;
  const retry = page.document.querySelector<HTMLElement>(
    '[data-role="attachment-retry"]',
  );
  expect(retry !== null, "the failed photo has no retry control");
  if (!retry) throw new Error("the failed photo has no retry control");
  await clickOn(retry);
  await settle(page);
});

step("another member has sent a photo message", () => {
  post({
    body: "",
    sender: otherMember("Ayah"),
    attachmentIds: ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
  });
});

function sentMessagePhotos(page: Page = activePage()): Element[] {
  const rows = messageRows(page);
  const own = rows.filter(
    (row) => row.querySelector('[data-role="message-attachment"]') !== null,
  );
  return own;
}

step("the sent message shows {int} photo(s)", (count) => {
  const committed = serverMessagesWithPhotos();
  expect(
    committed === Number(count),
    `committed messages show ${committed} photos, not ${count}`,
  );
});

function serverMessagesWithPhotos(page: Page = activePage()): number {
  return messageRows(page).reduce(
    (total, row) =>
      total + row.querySelectorAll('[data-role="message-attachment"]').length,
    0,
  );
}

step("the received message shows {int} photo(s)", (count) => {
  expect(
    sentMessagePhotos().length > 0 &&
      serverMessagesWithPhotos() === Number(count),
    `the received message does not show ${count} photo(s)`,
  );
});

step("the photo keeps a fixed 112 by 112 size", () => {
  const image = activePage().document.querySelector<HTMLImageElement>(
    '[data-role="message-attachment"]',
  );
  expect(image !== null, "the received photo has no image");
  expect(
    image?.getAttribute("width") === "112" &&
      image?.getAttribute("height") === "112",
    `the received photo is sized ${image?.getAttribute("width")}x${image?.getAttribute("height")}, not 112x112`,
  );
});
