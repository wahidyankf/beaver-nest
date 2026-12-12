import { expect, type BrowserContext, type Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { setRequestedImageResponse } from "../support/codex-image-response";
import { USER_MESSAGE } from "../support/chat-ui-steps";
import {
  corruptPhotoBytes,
  PNG_SIGNATURE,
  photoBytes,
} from "../support/codex-photo-bytes";
import { instanceIdentities } from "../support/instance-identities";
import { login } from "../support/authentication";

const { After, Before, Then, When } = createBdd();

let otherVisitorContext: BrowserContext | undefined;

// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Another visitor cannot open a photo

// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor attaches a photo from the library and sees its preview
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor removes an attached photo before sending
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The camera option takes its photo through the camera input
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Each attached photo's remove button names its place in the composer
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a photo with a message and Codex receives it
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a photo without a message
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A file that is not a photo is refused with a message
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A corrupt photo is refused with a message
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A photo over 5 MiB is refused with a message
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A fifth photo is refused and the first four stay attached
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Identical refusals show once
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The two newest refusals show when a third one arrives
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

// The photo the scenario remembered, as the message showed its source. A scenario runs one step after another, and
// every scenario starts with no remembered photo, so a later scenario never requests an earlier one's link.
let rememberedPhotoPath: string | undefined;

Before(() => {
  rememberedPhotoPath = undefined;
});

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

  // The button sits right after the text's last line, not at the far edge of the row. The text's box can be wider
  // than its last line, so the rendered line boxes are measured.
  const lastLineEnd = await page
    .locator(REFUSAL)
    .first()
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = Array.from(range.getClientRects()).filter(
        (rect) => rect.width > 0 && rect.height > 0,
      );
      const lowest = Math.max(...lines.map((rect) => rect.bottom));
      return Math.max(
        ...lines
          .filter((rect) => rect.bottom >= lowest - 1)
          .map((rect) => rect.right),
      );
    });
  const button = await dismiss.boundingBox();
  if (button === null) {
    throw new Error("The refusal's dismiss button is not on screen.");
  }
  expect(button.x - lastLineEnd).toBeLessThanOrEqual(16);
});

// The composer's refusals, oldest first. A third refusal pushes out the oldest, so these are the two newest.
Then(
  "the composer's refusals are {string} and {string}",
  async ({ page }, first: string, second: string) => {
    await expect
      .poll(() => page.locator(REFUSAL).allTextContents())
      .toEqual([first, second]);
  },
);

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

// Only the earlier link is checked: the browser cannot read the server's store (the integration layer checks it).
Then("the earlier photo link answers not found", async ({ page }) => {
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

// Another approved visitor signs in on its own browser context, so the request carries only that visitor's session.
When(
  "another visitor requests the remembered photo",
  async ({ browser, page }) => {
    const context = await browser.newContext({
      baseURL: new URL(page.url()).origin,
    });
    otherVisitorContext = context;
    await login(await context.newPage(), instanceIdentities().child);
    setRequestedImageResponse(
      await context.request.get(rememberedPath(), { maxRedirects: 0 }),
    );
  },
);

// The second visitor's context outlives its request: a later Then reads the response, which the context disposes.
After(async () => {
  await otherVisitorContext?.close();
  otherVisitorContext = undefined;
});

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
