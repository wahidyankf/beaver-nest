// Step bindings for the send-while-uploading scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature
// (`@fe-vitest-unit`), split from `family_chat_attachments.steps.ts` to
// stay inside this project's line budget.
//
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member sends a photo while its upload is still in flight
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A photo picked while a send waits for uploads goes with that message
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A photo that fails while sending keeps the draft with one explanation
//
// Uploads are held at the fake server's gate: Send is clicked while the
// upload is genuinely still in flight, and the scenario releases (or
// fails) the held uploads only after the click.

import {
  activePage,
  attachFilesToDraft,
  clickOn,
  releaseHeldUploads,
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

export function familyChatAttachmentHeldSteps(): readonly StepDefinition[] {
  return registry;
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

// One-by-one real PNG bytes, as in `family_chat_attachments.steps.ts`.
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

function previews(page: Page = activePage()): Element[] {
  return [
    ...page.document.querySelectorAll('[data-role="attachment-preview"]'),
  ];
}

step("photo uploads are held", () => {
  uploadControl.hold = true;
});

let pendingQueued: string[] = [];

step("the held photo uploads complete", async () => {
  releaseHeldUploads(false);
  await waitFor(
    () => pendingQueued.length > 0,
    "the waiting send to queue once its uploads land",
  );
  remember("clientMessageId", pendingQueued[0] ?? "");
  await settle(activePage());
});

step("the held photo uploads fail", async () => {
  releaseHeldUploads(true);
  await settle(activePage());
});

step("the visitor attaches another photo to the draft", async () => {
  const page = activePage();
  await attachFilesToDraft(page, [photoFile(page, "family-photo-2.png")]);
  expect(
    previews(page).length === 2,
    `the composer shows ${previews(page).length} photo previews, not 2`,
  );
});

// Sends without waiting for the queue: the send stays in flight while the
// held uploads are still pending, and the scenario releases them after.
step(
  "the visitor types {string} and sends the draft without waiting",
  async (text) => {
    const page = activePage();
    pendingQueued = watchPendingRows(page);
    page.elements.input.focus();
    page.elements.input.value = text;
    page.elements.input.dispatchEvent(
      asDouble<Event>(new page.window.Event("input", { bubbles: true })),
    );
    await clickOn(page.elements.send);
  },
);
