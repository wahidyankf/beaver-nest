import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { photoBytes } from "../support/codex-photo-bytes";
import { delivery, sendAttempts } from "../support/family-chat-delivery";

// Steps for family_chat.feature's send-while-uploading scenarios, against a real
// browser and server: upload POSTs are held at a route gate, Send is
// clicked while the upload is genuinely still in flight (the fast-click
// path a slow uplink hits in production), and the scenario then
// releases the gate — or fails the held uploads — after the click.

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member sends a photo while its upload is still in flight
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A photo picked while a send waits for uploads goes with that message
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A photo that fails while sending keeps the draft with one explanation

const { Before, Given, When } = createBdd();

// The first photo and the one attached after it.
const PREVIEWS_WITH_TWO_PHOTOS = 2;

let uploadsHeld = false;
let heldFail = false;
let releaseHeld: (() => void) | null = null;

Before(() => {
  uploadsHeld = false;
  heldFail = false;
  releaseHeld = null;
});

const PHOTO_INPUT = '[data-role="attach-input"]';
const PREVIEW = '[data-role="attachment-preview"]';
const MESSAGE_INPUT = '[data-role="family-chat-message-input"]';
const SEND = '[data-role="family-chat-send"]';

Given("photo uploads are held", async ({ page }) => {
  uploadsHeld = true;
  heldFail = false;
  const gate = new Promise<void>((resolve) => {
    releaseHeld = resolve;
  });
  await page.route("**/family-chat/attachments", async (route) => {
    if (!uploadsHeld || route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await gate;
    if (heldFail) {
      await route.abort();
    } else {
      const response = await route.fetch();
      await route.fulfill({ response });
    }
  });
});

When("the held photo uploads complete", () => {
  releaseHeld?.();
});

When("the held photo uploads fail", () => {
  heldFail = true;
  releaseHeld?.();
});

When(
  "the visitor types {string} and sends the draft without waiting",
  async ({ page }, text: string) => {
    await page.locator(MESSAGE_INPUT).fill(text);
    delivery.body = text;
    sendAttempts(page);
    await page.locator(SEND).click();
  },
);

When("the visitor attaches another photo to the draft", async ({ page }) => {
  await page.locator(PHOTO_INPUT).setInputFiles([
    {
      buffer: photoBytes(),
      mimeType: "image/png",
      name: "family-photo-2.png",
    },
  ]);
  await expect(page.locator(PREVIEW)).toHaveCount(PREVIEWS_WITH_TWO_PHOTOS);
});
