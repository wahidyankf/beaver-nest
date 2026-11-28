import { expect, type Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { setRequestedImageResponse } from "../support/codex-image-response";
import { COMPOSER_FORM, USER_MESSAGE } from "../support/chat-ui-steps";
import { PNG_SIGNATURE, photoBytes } from "../support/codex-photo-bytes";

const { Then, When } = createBdd();

// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor attaches a photo from the library and sees its preview
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor removes an attached photo before sending
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The camera option takes its photo through the camera input
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Each attached photo's remove button names its place in the composer
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a photo with a message and Codex receives it
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a photo without a message
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A file that is not a photo is refused with a message
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A photo over 5 MiB is refused with a message
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A fifth photo is refused and the first four stay attached
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Identical refusals show once
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Deleting a conversation removes its photos
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Clearing the chat removes its photos
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A photo stays in the conversation after an automatic reconnect
// --- Codex image attachments (chat.feature, Rule "Codex image attachments") -------------------

const PHOTO_INPUT = "input[type=file][data-role=attach-input]";
const ATTACH_TOGGLE = "[data-role=attach-toggle]";
const ATTACH_MENU = "[data-role=attach-menu]";
const PREVIEW = "[data-role=attachment-preview]";
const REMOVE = "[data-role=attachment-remove]";
const REFUSAL = "[data-role=attachment-error]";
const MESSAGE_PHOTO = "[data-role=message-attachment]";
const OWN_MESSAGE = "[data-role=own-message]";
const RAW_TOGGLE = "[data-role=raw-toggle]";
const PREVIEWS = "[data-role=attachment-previews]";
const PHONE_THUMBNAIL_PX = 64;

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

// The photo the scenario remembered, as the message showed its source. A scenario runs one step after another.
let rememberedPhotoPath: string | undefined;

function rememberedPath(): string {
  if (rememberedPhotoPath === undefined) {
    throw new Error("The scenario has not remembered a photo.");
  }

  return rememberedPhotoPath;
}

// The LiveView replaces the markup it rendered before it joined, so a file chosen or a button pressed earlier can be
// lost. An acting step waits for the connected state first (end-to-end-testing.md, LiveView waits).
async function waitForLiveView(page: Page): Promise<void> {
  await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
}

function visitorMessage(page: Page, text: string) {
  return page.locator(USER_MESSAGE).filter({ hasText: text }).first();
}

When(
  "the visitor attaches the photo {string} from the photo library",
  async ({ page }, name: string) => {
    await waitForLiveView(page);
    await page
      .locator(PHOTO_INPUT)
      .setInputFiles({ name, mimeType: "image/png", buffer: photoBytes() });
  },
);

When(
  "the visitor attaches the file {string} that is not a photo",
  async ({ page }, name: string) => {
    await waitForLiveView(page);
    await page
      .locator(PHOTO_INPUT)
      .setInputFiles({ name, mimeType: "image/png", buffer: notAPhotoBytes() });
  },
);

When(
  "the visitor attaches the file {string} that is larger than 5 MiB",
  async ({ page }, name: string) => {
    await waitForLiveView(page);
    await page
      .locator(PHOTO_INPUT)
      .setInputFiles({ name, mimeType: "image/png", buffer: oversizedBytes() });
  },
);

Then("the composer shows a photo preview", async ({ page }) => {
  await expect(page.locator(PREVIEW)).toHaveCount(1);
});

Then(
  "the composer shows {int} photo previews",
  async ({ page }, count: number) => {
    await expect(page.locator(PREVIEW)).toHaveCount(count);
  },
);

When("the visitor removes the photo preview", async ({ page }) => {
  await waitForLiveView(page);
  await page.locator(REMOVE).first().click();
});

Then(
  "the attachment is refused with the message {string}",
  async ({ page }, message: string) => {
    await expect(page.locator(REFUSAL)).toHaveText(message);
  },
);

// A refusal the server gives (a file that is not a photo) has a dismiss button with its own name.
Then("the refusal has a {string} button", async ({ page }, name: string) => {
  const dismiss = page.getByRole("button", { name, exact: true });
  await expect(dismiss).toBeVisible();

  // The button sits right after the refusal text, not at the far edge of the row.
  const text = await page.locator(REFUSAL).first().boundingBox();
  const button = await dismiss.boundingBox();
  if (text === null || button === null) {
    throw new Error("The refusal text or its dismiss button is not on screen.");
  }
  expect(button.x - (text.x + text.width)).toBeLessThanOrEqual(16);
});

Then(
  "the photo remove buttons are named {string} and {string}",
  async ({ page }, first: string, second: string) => {
    // Each upload is added when it finishes, so the names are read once both are in the composer.
    await expect
      .poll(() =>
        page
          .locator(REMOVE)
          .evaluateAll((buttons) =>
            buttons.map((button) => button.getAttribute("aria-label")),
          ),
      )
      .toEqual([first, second]);
  },
);

Then("the latest visitor message has no raw toggle", async ({ page }) => {
  await expect(
    page.locator(OWN_MESSAGE).last().locator(RAW_TOGGLE),
  ).toHaveCount(0);
});

When("the visitor sends the photo without a message", async ({ page }) => {
  await waitForLiveView(page);
  // The photo is in the composer once its upload is finished; Send before that would send an empty message.
  await expect(page.locator(PREVIEW).first()).toBeVisible();
  await page.getByRole("button", { name: "Send" }).click();
});

Then(
  "the visitor message {string} shows an attached photo",
  async ({ page }, text: string) => {
    await expect(visitorMessage(page, text).locator(MESSAGE_PHOTO)).toHaveCount(
      1,
    );
  },
);

Then("the latest visitor message shows an attached photo", async ({ page }) => {
  await expect(
    page.locator(USER_MESSAGE).last().locator(MESSAGE_PHOTO),
  ).toHaveCount(1);
});

// The photo store is checked through the route it serves: once a photo is gone, its address answers not found.
Then("the photo store holds no photos for the visitor", async ({ page }) => {
  const response = await page.request.get(rememberedPath(), {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(404);
});

When(
  "the visitor remembers the photo of the visitor message {string}",
  async ({ page }, text: string) => {
    const source = await visitorMessage(page, text)
      .locator(MESSAGE_PHOTO)
      .first()
      .getAttribute("src");

    if (source === null) {
      throw new Error("The visitor message shows no photo to remember.");
    }

    rememberedPhotoPath = source;
  },
);

When("the visitor requests the remembered photo", async ({ page }) => {
  setRequestedImageResponse(
    await page.request.get(rememberedPath(), { maxRedirects: 0 }),
  );
});

Then(
  "the attach row sits inside the message composer without overflow",
  async ({ page }) => {
    const toggle = await page.locator(ATTACH_TOGGLE).boundingBox();
    const composer = await page.locator(COMPOSER_FORM).boundingBox();

    if (toggle === null || composer === null) {
      throw new Error(
        "The attach control or the message composer is not on screen.",
      );
    }

    expect(toggle.x).toBeGreaterThanOrEqual(composer.x);
    expect(toggle.x + toggle.width).toBeLessThanOrEqual(
      composer.x + composer.width,
    );

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // The previews row wraps rather than scrolling, its remove badge stays inside the composer, and a phone
    // thumbnail is 64 CSS pixels.
    const sideways = await page
      .locator(PREVIEWS)
      .evaluate((row) => row.scrollWidth > row.clientWidth);
    expect(sideways).toBe(false);

    const remove = await page.locator(REMOVE).first().boundingBox();
    const thumbnail = await page.locator(PREVIEW).first().boundingBox();
    if (remove === null || thumbnail === null) {
      throw new Error("The photo preview is not on screen.");
    }
    expect(remove.x + remove.width).toBeLessThanOrEqual(
      composer.x + composer.width,
    );
    expect(thumbnail.width).toBeCloseTo(PHONE_THUMBNAIL_PX, 0);
  },
);

When("the visitor opens the attach menu", async ({ page }) => {
  await waitForLiveView(page);
  await page.locator(ATTACH_TOGGLE).click();
});

Then(
  "the attach menu offers {string} and {string}",
  async ({ page }, library: string, camera: string) => {
    await expect(page.locator("[data-role=attach-library]")).toHaveText(
      library,
    );
    await expect(page.locator("[data-role=attach-camera]")).toHaveText(camera);
  },
);

When(
  "the visitor chooses {string} in the attach menu",
  async ({ page }, choice: string) => {
    await waitForLiveView(page);
    await page.locator(ATTACH_MENU).getByText(choice, { exact: true }).click();
  },
);

Then("the photo input captures from the camera", async ({ page }) => {
  await expect(page.locator(PHOTO_INPUT)).toHaveAttribute(
    "capture",
    "environment",
  );
});
