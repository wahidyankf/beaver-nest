import { expect, type Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { corruptPhotoBytes, PNG_SIGNATURE } from "../support/codex-photo-bytes";

// Refused Codex attachments (chat.feature): the files the composer will not
// take, through the same photo input the library step uses. Split from
// `codex-attachments.steps.ts`, which the added corrupt case pushed past the
// step-file line budget.

// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A file that is not a photo is refused with a message
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A corrupt photo is refused with a message
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A photo over 5 MiB is refused with a message

const { When } = createBdd();

const PHOTO_INPUT = "input[type=file][data-role=attach-input]";

const FIVE_MIB = 5 * 1024 * 1024;

function oversizedBytes(): Buffer {
  return Buffer.concat([
    PNG_SIGNATURE,
    Buffer.alloc(FIVE_MIB + 1 - PNG_SIGNATURE.length),
  ]);
}

function notAPhotoBytes(): Buffer {
  return Buffer.from("<html><script>alert(1)</script></html>");
}

async function attachBuffer(
  page: Page,
  name: string,
  buffer: Buffer,
): Promise<void> {
  await waitForLiveView(page);
  await page
    .locator(PHOTO_INPUT)
    .setInputFiles({ name, mimeType: "image/png", buffer });
}

// The LiveView replaces the markup it rendered before it joined, so a file
// chosen earlier can be lost. An acting step waits for the connected state
// first (end-to-end-testing.md, LiveView waits).
async function waitForLiveView(page: Page): Promise<void> {
  await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
}

When(
  "the visitor attaches the file {string} that is not a photo",
  async ({ page }, name: string) => {
    await attachBuffer(page, name, notAPhotoBytes());
  },
);

When(
  "the visitor attaches the corrupt photo {string}",
  async ({ page }, name: string) => {
    await attachBuffer(page, name, corruptPhotoBytes());
  },
);

When(
  "the visitor attaches the file {string} that is larger than 5 MiB",
  async ({ page }, name: string) => {
    await attachBuffer(page, name, oversizedBytes());
  },
);
