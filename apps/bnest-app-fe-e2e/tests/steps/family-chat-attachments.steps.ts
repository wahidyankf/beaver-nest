import { expect, type Browser, type Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { login } from "../support/authentication";
import { openChatAsAdmin } from "../support/codex-diagrams";
import { corruptPhotoBytes, photoBytes } from "../support/codex-photo-bytes";
import { delivery, sendAttempts } from "../support/family-chat-delivery";
import {
  instanceIdentities,
  type InstanceIdentities,
} from "../support/instance-identities";
import { openFamilyChatRoom } from "../support/family-chat";

// family_chat.feature's image attachment scenarios and chat.feature's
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

const { Before, Given, Then, When } = createBdd();

Before(() => {
  uploadsFailing = false;
});

const PHOTO_INPUT = '[data-role="attach-input"]';
const PREVIEW = '[data-role="attachment-preview"]';
const MESSAGE_INPUT = '[data-role="family-chat-message-input"]';
const SEND = '[data-role="family-chat-send"]';
const MESSAGE_PHOTO = '[data-role="message-attachment"]';

let uploadsFailing = false;
let parityKind = "";

async function attachFiles(
  page: Page,
  files: { name: string; mimeType: string; buffer: Buffer }[],
): Promise<void> {
  await page.locator(PHOTO_INPUT).setInputFiles(files);
}

const onePhoto = () => [
  { name: "family-photo.png", mimeType: "image/png", buffer: photoBytes() },
];

When("the visitor attaches a photo to the draft", async ({ page }) => {
  // A preview renders on pick, before the upload answers. The send steps
  // below refuse a photo that is still uploading, so a passing run waits
  // for the upload's answer here. While uploads are failing the request is
  // aborted and never answers; the failure assertion after this step is the
  // wait for that path instead.
  const upload = uploadsFailing
    ? null
    : page.waitForResponse("**/family-chat/attachments");
  await attachFiles(page, onePhoto());
  await upload;
  await expect(page.locator(PREVIEW)).toHaveCount(1);
});

When(
  "the visitor attaches {int} photos to the draft",
  async ({ page }, count: number) => {
    const files = Array.from({ length: count }, (_unused, index) => ({
      name: `family-photo-${index + 1}.png`,
      mimeType: "image/png",
      buffer: photoBytes(),
    }));
    await attachFiles(page, files);
  },
);

When("the visitor attaches a corrupt photo to the draft", async ({ page }) => {
  await attachFiles(page, [
    {
      name: "fake.png",
      mimeType: "image/png",
      buffer: corruptPhotoBytes(),
    },
  ]);
});

When("the visitor attaches a text file to the draft", async ({ page }) => {
  await attachFiles(page, [
    {
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("not a photo"),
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
    if (uploadsFailing && route.request().method() === "POST") {
      await route.abort();
    } else {
      await route.continue();
    }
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
  // flight, so the send after this step waits for the upload's answer.
  const upload = page.waitForResponse("**/family-chat/attachments");
  await page.locator('[data-role="attachment-retry"]').click();
  await upload;
  await expect(page.locator('[data-role="attachment-retry"]')).toHaveCount(0, {
    timeout: 15_000,
  });
});

/** Another member sends a photo-only message from their own browser. */
async function sendPhotoAsAnotherMember(
  browser: Browser,
  identity: InstanceIdentities,
): Promise<void> {
  const context = await browser.newContext();
  try {
    const otherPage = await context.newPage();
    await login(otherPage, identity.child);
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
  await sendPhotoAsAnotherMember(browser, instanceIdentities());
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
    if (kind === "family chat") {
      await openFamilyChatRoom(page);
    } else {
      await openChatAsAdmin(page);
    }
    await page.locator("[data-role=attach-toggle]").click();
  },
);

Then(
  "its attach menu offers {string} and {string}",
  async ({ page }, library: string, camera: string) => {
    const items = page.locator('[data-role="attach-menu"] [role="menuitem"]');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toHaveText(library);
    await expect(items.nth(1)).toHaveText(camera);
    expect(parityKind).not.toBe("");
  },
);
