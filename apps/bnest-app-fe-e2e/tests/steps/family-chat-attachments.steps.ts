import { expect } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { login } from "../support/authentication";
import { openChatAsAdmin } from "../support/codex-diagrams";
import { corruptPhotoBytes, photoBytes } from "../support/codex-photo-bytes";
import { delivery, sendAttempts } from "../support/family-chat-delivery";
import { instanceIdentities } from "../support/instance-identities";
import type { InstanceIdentity } from "../support/instance-identities";
import { openFamilyChatRoom } from "../support/family-chat";

// Steps for family_chat.feature's image attachment scenarios and chat.feature's
// shared-composer parity outline, against a real browser and server: files
// go through the real photo input, uploads through the real REST endpoint,
// and sends through the real GraphQL mutation. The frontend Vitest harness
// binds the same wordings against its fake server; these steps are the
// browser proof.

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member sends a photo with a caption and sees the photo on the sent message
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A member sends a photo with no caption
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Removing the pending photo sends only the text
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A fifth photo is refused
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A corrupt photo is refused and never sent
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A non-photo file is refused and the draft text remains
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A failed photo upload keeps the draft and can be retried
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A received photo message shows the photo at a fixed size
// The send-while-uploading scenarios live in
// family-chat-attachments-held.steps.ts beside the held-upload helpers.

const { Before, Given, Then, When } = createBdd();

// The attach menu offers the library and the camera.
const ATTACH_CHOICES = 2;

const PHOTO_INPUT = '[data-role="attach-input"]';
const PREVIEW = '[data-role="attachment-preview"]';
const MESSAGE_INPUT = '[data-role="family-chat-message-input"]';
const SEND = '[data-role="family-chat-send"]';
const MESSAGE_PHOTO = '[data-role="message-attachment"]';

let uploadsFailing = false;
let parityKind = "";

Before(() => {
  uploadsFailing = false;
});

interface PhotoFile {
  readonly buffer: Buffer;
  readonly mimeType: string;
  readonly name: string;
}

async function attachFiles(
  page: Page,
  files: readonly PhotoFile[],
): Promise<void> {
  await page.locator(PHOTO_INPUT).setInputFiles([...files]);
}

const onePhoto = (): PhotoFile[] => [
  { buffer: photoBytes(), mimeType: "image/png", name: "family-photo.png" },
];

When("the visitor attaches a photo to the draft", async ({ page }) => {
  // A preview renders on pick, before the upload answers. Send now
  // waits for the upload itself, so no step waits for its answer here;
  // while uploads are held or failing the request does not answer yet
  // either, and the scenario's own later step is the wait for that path.
  await attachFiles(page, onePhoto());
  await expect(page.locator(PREVIEW)).toHaveCount(1);
});

When(
  "the visitor attaches {int} photos to the draft",
  async ({ page }, count: number) => {
    const files = Array.from({ length: count }, (_unused, index) => ({
      buffer: photoBytes(),
      mimeType: "image/png",
      name: `family-photo-${index + 1}.png`,
    }));
    await attachFiles(page, files);
  },
);

When("the visitor attaches a corrupt photo to the draft", async ({ page }) => {
  await attachFiles(page, [
    {
      buffer: corruptPhotoBytes(),
      mimeType: "image/png",
      name: "fake.png",
    },
  ]);
});

When("the visitor attaches a text file to the draft", async ({ page }) => {
  await attachFiles(page, [
    {
      buffer: Buffer.from("not a photo"),
      mimeType: "text/plain",
      name: "notes.txt",
    },
  ]);
});

When(
  "the visitor types {string} in the draft",
  async ({ page }, text: string) => {
    await page.locator(MESSAGE_INPUT).fill(text);
  },
);

When(
  "the visitor types {string} and sends the draft",
  async ({ page }, text: string) => {
    await page.locator(MESSAGE_INPUT).fill(text);
    // The shared "reaches status" assertion follows the send by its body,
    // so the body is recorded (and the send log attached) before the click.
    delivery.body = text;
    sendAttempts(page);
    await page.locator(SEND).click();
  },
);

When("the visitor sends the draft with its photo", async ({ page }) => {
  // A photo-only draft sends an empty body; the input's own value is what
  // the send carries, so the status assertion follows that.
  delivery.body = await page.locator(MESSAGE_INPUT).inputValue();
  sendAttempts(page);
  await page.locator(SEND).click();
});

When("the visitor removes the attached photo", async ({ page }) => {
  await page.locator('[data-role="attachment-remove"]').first().click();
  await expect(page.locator(PREVIEW)).toHaveCount(0);
});

Then("the composer explains {string}", async ({ page }, message: string) => {
  await expect(
    page
      .locator(
        '[data-role="attachment-error"], [data-role="family-chat-remediation"]',
      )
      .filter({ hasText: message }),
  ).not.toHaveCount(0);
});

Given("photo uploads are failing", async ({ page }) => {
  uploadsFailing = true;
  await page.route("**/family-chat/attachments", async (route) => {
    await (uploadsFailing && route.request().method() === "POST"
      ? route.abort()
      : route.continue());
  });
});

Then(
  "the composer shows a failed photo with a retry control",
  async ({ page }) => {
    await expect(page.locator('[data-role="attachment-retry"]')).toBeVisible();
  },
);

When("the visitor retries the photo upload", async ({ page }) => {
  uploadsFailing = false;
  // The retry control clears while the replacement upload is still in
  // flight; Send waits for its answer itself, so this step only waits
  // for the control to clear.
  await page.locator('[data-role="attachment-retry"]').click();
  await expect(page.locator('[data-role="attachment-retry"]')).toHaveCount(0, {
    timeout: 15_000,
  });
});

/**
 * Another member sends a photo-only message from their own browser.
 * @param {Browser} browser - The browser that opens the member's own context.
 * @param {Readonly<InstanceIdentity>} member - The member who sends the photo.
 */
async function sendPhotoAsAnotherMember(
  browser: Browser,
  member: Readonly<InstanceIdentity>,
): Promise<void> {
  const context = await browser.newContext();
  try {
    const otherPage = await context.newPage();
    await login(otherPage, member);
    await otherPage.goto("/family-chat/ruang-keluarga");
    await expect(
      otherPage.locator('[data-role="family-chat-room"]'),
    ).toHaveAttribute("data-connection-state", "ready");
    await otherPage.locator(PHOTO_INPUT).setInputFiles(onePhoto());
    await expect(otherPage.locator(PREVIEW)).toHaveCount(1);
    await otherPage.locator(SEND).click();
    await expect(
      otherPage.locator('[data-role="family-chat-message"]', {
        has: otherPage.locator(MESSAGE_PHOTO),
      }),
    ).toHaveCount(1, { timeout: 20_000 });
  } finally {
    await context.close();
  }
}

Given("another member has sent a photo message", async ({ browser }) => {
  await sendPhotoAsAnotherMember(browser, instanceIdentities().child);
});

Then(
  "the sent message shows {int} photo(s)",
  async ({ page }, count: number) => {
    await expect(page.locator(MESSAGE_PHOTO)).toHaveCount(count, {
      timeout: 15_000,
    });
  },
);

Then(
  "the received message shows {int} photo(s)",
  async ({ page }, count: number) => {
    await expect(page.locator(MESSAGE_PHOTO)).toHaveCount(count, {
      timeout: 15_000,
    });
  },
);

Then("the photo keeps a fixed 112 by 112 size", async ({ page }) => {
  const photo = page.locator(MESSAGE_PHOTO).first();
  await expect(photo).toHaveAttribute("width", "112");
  await expect(photo).toHaveAttribute("height", "112");
  const box = await photo.boundingBox();
  expect(box?.width).toBeGreaterThan(0);
  expect(box?.height).toBeGreaterThan(0);
});

// Shared composer parity (chat.feature): the family room and the Codex chat
// open the same attach menu through the same shipped hook.

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Both composers offer the same attach choices

When(
  "the visitor opens the attach menu of the {} composer",
  async ({ page }, kind: string) => {
    parityKind = kind;
    await (kind === "family chat"
      ? openFamilyChatRoom(page)
      : openChatAsAdmin(page));
    await page.locator("[data-role=attach-toggle]").click();
  },
);

Then(
  "its attach menu offers {string} and {string}",
  async ({ page }, library: string, camera: string) => {
    const items = page.locator('[data-role="attach-menu"] [role="menuitem"]');
    await expect(items).toHaveCount(ATTACH_CHOICES);
    await expect(items.nth(0)).toHaveText(library);
    await expect(items.nth(1)).toHaveText(camera);
    expect(parityKind).not.toBe("");
  },
);
