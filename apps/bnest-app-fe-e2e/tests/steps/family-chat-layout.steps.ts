import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { composerInput } from "../support/family-chat";

// The layout scenarios of family_chat.feature's "Responsive and accessible presentation" rule that are tagged
// `@fe-vitest-unit`: a short screen keeps its conversation, a narrow phone's message takes most of the width, the
// composer grows with its draft and stops at five lines, and the Send button's text passes contrast. Each Then reads
// a rendered box or a computed style in real Chromium. Their unit proof is the Vitest binding in
// apps/bnest-app/assets/test/behaviour/family_chat_layout.steps.ts.

const { Then, When } = createBdd();

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A long Family Chat draft grows the message box to its cap and keeps Send and the header on screen
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message uses most of a narrow phone's width
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The conversation keeps room on a short screen
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The message composer grows with a long draft and then stops at five lines

// One composer line is 1.5 em of 16 pixels; the composer adds 0.7 rem of padding and 2 pixels of border on each side.
const LINE_PX = 24;
const COMPOSER_PADDING_PX = 11.2;
const COMPOSER_BORDER_PX = 2;
// Padding and border sit on both the top and the bottom side.
const SIDES = 2;
const COMPOSER_CHROME_PX =
  SIDES * COMPOSER_PADDING_PX + SIDES * COMPOSER_BORDER_PX;
const CAP_LINES = 5;
const FIVE_LINES_PX = CAP_LINES * LINE_PX + COMPOSER_CHROME_PX;
// A short draft still shows two lines.
const MIN_COMPOSER_LINES = 2;
// The composer stops at 22 percent of a short window.
const COMPOSER_WINDOW_SHARE = 0.22;
const CONVERSATION_SHARE = 0.5;
const MESSAGE_SHARE = 0.8;
const CONTRAST_TARGET = 4.5;

// WCAG 2 relative luminance of an sRGB colour (https://www.w3.org/TR/WCAG21/#dfn-relative-luminance).
const CHANNEL_MAX = 255;
const SRGB_LINEAR_LIMIT = 0.03928;
const SRGB_LINEAR_SLOPE = 12.92;
const SRGB_GAMMA_OFFSET = 0.055;
const SRGB_GAMMA_SCALE = 1.055;
const SRGB_GAMMA = 2.4;
const RED_WEIGHT = 0.2126;
const GREEN_WEIGHT = 0.7152;
const BLUE_WEIGHT = 0.0722;
// The flare term WCAG adds to both luminances of a contrast ratio.
const CONTRAST_FLARE = 0.05;

function channel(value: number): number {
  const scaled = value / CHANNEL_MAX;
  return scaled <= SRGB_LINEAR_LIMIT
    ? scaled / SRGB_LINEAR_SLOPE
    : ((scaled + SRGB_GAMMA_OFFSET) / SRGB_GAMMA_SCALE) ** SRGB_GAMMA;
}

/**
 * The relative luminance of a colour in the `rgb(r, g, b)` form the browser reports.
 * @param {string} rgb - The computed colour.
 * @returns {number} The relative luminance, from 0 to 1.
 */
function luminance(rgb: string): number {
  const parts = /rgba?\((?<red>\d+),\s*(?<green>\d+),\s*(?<blue>\d+)/u.exec(
    rgb,
  );
  if (!parts) {
    throw new Error(`not an rgb colour: ${rgb}`);
  }
  const { blue, green, red } = parts.groups ?? {};
  return (
    RED_WEIGHT * channel(Number(red)) +
    GREEN_WEIGHT * channel(Number(green)) +
    BLUE_WEIGHT * channel(Number(blue))
  );
}

/**
 * The WCAG contrast ratio of two colours in the `rgb(r, g, b)` form the browser reports.
 * @param {string} first - One computed colour.
 * @param {string} second - The other computed colour.
 * @returns {number} The ratio of the lighter luminance to the darker one.
 */
function contrastOf(first: string, second: string): number {
  const firstLuminance = luminance(first);
  const secondLuminance = luminance(second);
  const light = Math.max(firstLuminance, secondLuminance);
  const dark = Math.min(firstLuminance, secondLuminance);
  return (light + CONTRAST_FLARE) / (dark + CONTRAST_FLARE);
}

function viewportOf(page: Page): { width: number; height: number } {
  const viewport = page.viewportSize();
  if (viewport === null) {
    throw new Error("the viewport is not set");
  }
  return viewport;
}

async function boxOf(
  locator: Locator,
  label: string,
): Promise<{ height: number; width: number; x: number; y: number }> {
  const box = await locator.boundingBox();
  if (box === null) {
    throw new Error(`${label} has no box`);
  }
  return box;
}

async function expectOnScreen(
  page: Page,
  locator: Locator,
  label: string,
): Promise<void> {
  await expect(locator, `${label} is rendered`).toBeVisible();
  const box = await boxOf(locator, label);
  const viewport = viewportOf(page);
  expect(box.y, `${label} top edge`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${label} bottom edge`).toBeLessThanOrEqual(
    viewport.height + 1,
  );
}

Then(
  "the conversation list is at least half the viewport height",
  async ({ page }) => {
    const history = page.locator('[data-role="family-chat-history"]');
    const box = await boxOf(history, "the conversation list");
    const viewport = viewportOf(page);
    expect(box.height, "the conversation list height").toBeGreaterThanOrEqual(
      CONVERSATION_SHARE * viewport.height,
    );
    await expectOnScreen(
      page,
      page.locator('[data-role="family-chat-composer"]'),
      "the composer",
    );
  },
);

Then("the message composer is on screen", async ({ page }) => {
  await expectOnScreen(
    page,
    page.locator('[data-role="family-chat-composer"]'),
    "the composer",
  );
  await expectOnScreen(page, composerInput(page), "the message input");
});

Then(
  "the message takes at least 80 percent of the viewport width",
  async ({ page }) => {
    const message = page.locator('[data-role="family-chat-message"]').last();
    await expect(message).toBeVisible();
    const box = await boxOf(message, "the message");
    const viewport = viewportOf(page);
    expect(
      box.width / viewport.width,
      "the message share of the viewport",
    ).toBeGreaterThanOrEqual(MESSAGE_SHARE);
  },
);

When(
  "the visitor types a draft of {int} lines into the composer",
  async ({ page }, count: number) => {
    const input = composerInput(page);
    await expect(input).toBeEnabled();
    // Playwright's fill sets the value and fires the input event the composer listens to.
    await input.fill(
      Array.from(
        { length: count },
        (_unused, index) => `line ${index + 1}`,
      ).join("\n"),
    );
  },
);

Then("the message composer is at least two lines tall", async ({ page }) => {
  const box = await boxOf(composerInput(page), "the message input");
  expect(box.height, "the composer height").toBeGreaterThanOrEqual(
    MIN_COMPOSER_LINES * LINE_PX + COMPOSER_CHROME_PX - 1,
  );
});

Then(
  "the message composer is at most 22 percent of the screen height",
  async ({ page }) => {
    // A short window keeps most of its height for the conversation, so the box stops at a share of the window.
    const viewport = page.viewportSize();
    if (viewport === null) {
      throw new Error("the viewport is not set");
    }
    const box = await boxOf(composerInput(page), "the message input");
    expect(
      box.height,
      `the composer is ${box.height} px of a ${viewport.height} px screen`,
    ).toBeLessThanOrEqual(COMPOSER_WINDOW_SHARE * viewport.height + 1);
  },
);

Then("the message composer is at most five lines tall", async ({ page }) => {
  const box = await boxOf(composerInput(page), "the message input");
  expect(box.height, "the composer height").toBeLessThanOrEqual(
    FIVE_LINES_PX + 1,
  );
  // Past the cap the draft scrolls inside the composer rather than pushing the Send button off screen.
  const overflow = await composerInput(page).evaluate(
    (element) => getComputedStyle(element).overflowY,
  );
  expect(overflow, "the composer scrolls past its cap").toBe("auto");
});

// Exactly five lines: the lower bound that "at most five lines" does not give, and the draft scrolls past it.
Then(
  "the message composer stops at its five-line cap and scrolls the rest of the draft",
  async ({ page }) => {
    const box = await boxOf(composerInput(page), "the message input");
    expect(
      box.height,
      "the composer grows to its five-line cap",
    ).toBeGreaterThanOrEqual(FIVE_LINES_PX - 1);
    const measure = await composerInput(page).evaluate((element) => ({
      overflowY: getComputedStyle(element).overflowY,
      scrolls: element.scrollHeight > element.clientHeight,
    }));
    expect(measure.overflowY, "the composer scrolls past its cap").toBe("auto");
    expect(measure.scrolls, "the draft overflows the composer").toBe(true);
  },
);

Then("the Send button is on screen", async ({ page }) => {
  await expectOnScreen(
    page,
    page.locator('[data-role="family-chat-send"]'),
    "the Send button",
  );
});

Then(
  "the Send button text has a contrast ratio of at least 4.5 to 1",
  async ({ page }) => {
    const style = await page
      .locator('[data-role="family-chat-send"]')
      .evaluate((element) => {
        const computed = getComputedStyle(element);
        return { background: computed.backgroundColor, text: computed.color };
      });
    const ratio = contrastOf(style.text, style.background);
    expect(
      ratio,
      `${style.text} on ${style.background}`,
    ).toBeGreaterThanOrEqual(CONTRAST_TARGET);
  },
);
