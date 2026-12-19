// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The attach row fits inside the composer on a phone
// # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Four photos and a refusal leave the conversation room on a landscape window
// # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Four photos and two refusals leave the conversation at least 120 pixels on a compact window
// # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Four photos and two refusals leave the conversation room on a landscape window
// # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Every control in the message composer is a full-size touch target
// # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The page and the message composer never scroll sideways with photos and a refusal
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { COMPOSER_FORM, TEXTAREA } from "../support/chat-ui-steps";
import { photoBytes } from "../support/codex-photo-bytes";
import {
  renderedBox,
  expectComposerShare,
  expectConversationBudget,
  expectMinGap,
  expectNoHorizontalOverflow,
  applyWideFont,
  expectRowEdgesAligned,
  expectTapTargets,
} from "../support/layout-geometry";

// Browser measures for the short-window, touch-target and refusal scenarios of chat.feature (Rule "Codex image
// attachments"). The Vitest bindings in apps/bnest-app/assets/test/behaviour/codex_layout.steps.ts prove the declared
// rules; these prove the rendered boxes through the shared geometry helpers.

const { Then, When } = createBdd();

// The scenarios attach four photos.
const ATTACHED_PHOTOS = 4;
const PERCENT_SCALE = 100;

const PHOTO_INPUT = "input[type=file][data-role=attach-input]";
const PREVIEW = "[data-role=attachment-preview]";
const REFUSAL = "[data-role=attachment-error]";
const COMPOSER = "#chat-composer-form";
const ATTACH_TOGGLE = "[data-role=attach-toggle]";
const PREVIEWS = "[data-role=attachment-previews]";
const REMOVE = "[data-role=attachment-remove]";
const PHONE_THUMBNAIL_PX = 64;
const SEND_BUTTON = "#chat-composer-form .send-button";

// The LiveView replaces the markup it rendered before it joined, so an acting step waits for the connected state.
async function waitForLiveView(page: Page): Promise<void> {
  await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
}

When("the visitor attaches two text files at once", async ({ page }) => {
  await waitForLiveView(page);
  await page.locator(PHOTO_INPUT).setInputFiles([
    {
      buffer: Buffer.from("notes"),
      mimeType: "text/plain",
      name: "notes-1.txt",
    },
    {
      buffer: Buffer.from("notes"),
      mimeType: "text/plain",
      name: "notes-2.txt",
    },
  ]);
});

When(
  "the visitor attaches two text files and a fifth photo at once",
  async ({ page }) => {
    // One selection: the two text files are refused, and the fifth photo overflows the four-photo limit.
    await waitForLiveView(page);
    await page.locator(PHOTO_INPUT).setInputFiles([
      {
        buffer: Buffer.from("notes"),
        mimeType: "text/plain",
        name: "notes-1.txt",
      },
      {
        buffer: Buffer.from("notes"),
        mimeType: "text/plain",
        name: "notes-2.txt",
      },
      { buffer: photoBytes(), mimeType: "image/png", name: "photo-5.png" },
    ]);
  },
);

Then("the composer shows {int} refusal", async ({ page }, count: number) => {
  await expect(page.locator(REFUSAL)).toHaveCount(count);
});

Then("the composer shows {int} refusals", async ({ page }, count: number) => {
  await expect(page.locator(REFUSAL)).toHaveCount(count);
});

Then("the refusal is {string}", async ({ page }, message: string) => {
  await expect(page.locator(REFUSAL)).toHaveText(message);
});

Then(
  "the pending photos sit in one row of about {int} pixels",
  async ({ page }, width: number) => {
    // The scenarios attach four photos; their uploads finish after the step that attaches them.
    await expect(page.locator(PREVIEW)).toHaveCount(ATTACHED_PHOTOS);
    const thumbnails = await page.locator(PREVIEW).evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { top: Math.round(box.top), width: box.width };
      }),
    );

    const rows = new Set(thumbnails.map((thumbnail) => thumbnail.top));
    expect(rows.size, "the photos wrap onto more than one row").toBe(1);
    expect(thumbnails[0]?.width ?? 0).toBeCloseTo(width, 0);
  },
);

Then(
  "the conversation is at least {int} percent of the screen height with the pending photos",
  async ({ page }, percent: number) => {
    await expectConversationBudget(page, percent / PERCENT_SCALE, 0);
  },
);

Then(
  "the conversation is at least {int} pixels tall with the pending photos",
  async ({ page }, pixels: number) => {
    await expectConversationBudget(page, 0, pixels);
  },
);

Then(
  "the message composer takes at most {int} percent of the screen height",
  async ({ page }, percent: number) => {
    await expectComposerShare(page, COMPOSER, percent / PERCENT_SCALE);
  },
);

Then(
  "every control in the message composer is at least 44 pixels square",
  async ({ page }) => {
    await expectTapTargets(page, COMPOSER);
  },
);

Then(
  "the page and the message composer do not scroll sideways",
  async ({ page }) => {
    await expectNoHorizontalOverflow(page, COMPOSER);
  },
);

Then("the attach row sits inside the message composer", async ({ page }) => {
  // The Attach toggle is drawn once the LiveView's model-access assign loads, which can be after the page connects.
  // Each element is awaited before its box is read (end-to-end-testing.md, LiveView waits).
  await waitForLiveView(page);
  const toggle = await renderedBox(page, ATTACH_TOGGLE);
  const composer = await renderedBox(page, COMPOSER_FORM);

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
  // thumbnail is 64 CSS pixels. The photo joins the composer when its upload finishes, so its preview and remove
  // button are awaited too.
  const sideways = await page
    .locator(PREVIEWS)
    .evaluate((row) => row.scrollWidth > row.clientWidth);
  expect(sideways).toBe(false);

  const remove = await renderedBox(page, REMOVE);
  const thumbnail = await renderedBox(page, PREVIEW);
  expect(remove.x + remove.width).toBeLessThanOrEqual(
    composer.x + composer.width,
  );
  expect(thumbnail.width).toBeCloseTo(PHONE_THUMBNAIL_PX, 0);
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Attach button, the message box and Send keep a gap on a short window
Then(
  "the Attach button, the message box and Send keep at least {int} pixels between them",
  async ({ page }, minimum: number) => {
    await expectMinGap(page, ATTACH_TOGGLE, TEXTAREA, minimum);
    await expectMinGap(page, TEXTAREA, SEND_BUTTON, minimum);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Attach, the message box and Send share one height at rest
Then(
  "the Attach button, the message box and Send share one height",
  async ({ page }) => {
    await expectRowEdgesAligned(
      page,
      [ATTACH_TOGGLE, TEXTAREA, SEND_BUTTON],
      1,
    );
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Attach and Send keep one height with photos and a refusal
Then(
  "the Attach button and Send share their top and bottom edges",
  async ({ page }) => {
    await expectRowEdgesAligned(page, [ATTACH_TOGGLE, SEND_BUTTON], 1);
  },
);

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The empty Codex message box keeps its resting height with a wide font
Then(
  "the empty Codex message box keeps its resting height with a wide font",
  async ({ page }) => {
    await applyWideFont(page);
    const resting = await page
      .locator(TEXTAREA)
      .evaluate((element) =>
        Number(getComputedStyle(element).minHeight.replace("px", "")),
      );
    const box = await renderedBox(page, TEXTAREA);
    // An empty box is exactly its resting min-height: a placeholder that wraps onto more lines makes it taller.
    expect(
      Math.abs(box.height - resting),
      `the message box is ${box.height} px tall, its resting height is ${resting} px`,
    ).toBeLessThanOrEqual(1);
  },
);
