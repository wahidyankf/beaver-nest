import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { latestReply } from "../support/codex-diagrams";

// The Codex chat layout steps of chat.feature: the panel, the composer and its Send button, the conversation's share of
// the screen, and the wide table, code block and logo. Split from codex_follow.steps.ts to stay under its line limit.

const { Then } = createBdd();

const PERCENT_SCALE = 100;
const HALF = 0.5;
// The reply bubble takes at least 80 percent of the conversation width.
const MIN_BUBBLE_SHARE = 0.8;
const RGB_CHANNEL_COUNT = 3;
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
// The WCAG AA minimum contrast for normal text.
const AA_TEXT_CONTRAST = 4.5;

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex panel fits the window on a tablet, a landscape phone and a desktop
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Codex scrollable tables and code blocks are named as in Family Chat
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The repository write toggle text meets the contrast target

const CONVERSATION = "#chat-conversation";
const TEXTAREA = "#chat-composer-form textarea";
const SEND = "#chat-composer-form button[type=submit]";
const PANEL = ".chat-panel";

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

// --- Layout -------------------------------------------------------------------------

Then(
  "the conversation takes at least {int} percent of the screen on a small phone",
  async ({ page }, percent: number) => {
    const viewport = page.viewportSize();
    const conversation = await boxOf(
      page.locator(CONVERSATION),
      "The conversation",
    );
    expect(viewport).not.toBeNull();
    expect(conversation.height).toBeGreaterThanOrEqual(
      (percent / PERCENT_SCALE) * (viewport?.height ?? 0),
    );
  },
);

Then("the Send button is beside the message box", async ({ page }) => {
  const [field, send] = await Promise.all([
    boxOf(page.locator(TEXTAREA), "The message box"),
    boxOf(page.locator(SEND), "The Send button"),
  ]);
  expect(
    Math.abs(send.y + send.height * HALF - (field.y + field.height * HALF)),
  ).toBeLessThanOrEqual(field.height * HALF);
  expect(send.x).toBeGreaterThanOrEqual(field.x + field.width - 1);
});

Then("the Codex panel is no taller than the window", async ({ page }) => {
  const viewport = page.viewportSize();
  const panel = await boxOf(page.locator(PANEL), "The Codex panel");
  expect(panel.height).toBeLessThanOrEqual((viewport?.height ?? 0) + 1);
});

Then("the conversation scrolls inside the panel", async ({ page }) => {
  await expect(page.locator(CONVERSATION)).toHaveCSS("overflow-y", "auto");
  const overflow = await page
    .locator(CONVERSATION)
    .evaluate((element) => element.scrollHeight - element.clientHeight);
  expect(overflow, "the conversation has nothing to scroll").toBeGreaterThan(0);
  const [panel, conversation] = await Promise.all([
    boxOf(page.locator(PANEL), "The Codex panel"),
    boxOf(page.locator(CONVERSATION), "The conversation"),
  ]);
  expect(conversation.height).toBeLessThan(panel.height);
});

Then(
  "the reply bubble takes at least 80 percent of the conversation width",
  async ({ page }) => {
    const [bubble, conversation] = await Promise.all([
      boxOf(
        latestReply(page).locator("xpath=ancestor::article[1]"),
        "The reply bubble",
      ),
      boxOf(page.locator(CONVERSATION), "The conversation"),
    ]);
    expect(bubble.width).toBeGreaterThanOrEqual(
      MIN_BUBBLE_SHARE * conversation.width,
    );
  },
);

Then("the wide table is named {string}", async ({ page }, name: string) => {
  await expect(latestReply(page).locator("table").first()).toHaveAttribute(
    "aria-label",
    name,
  );
});

Then(
  "the wide code block is named {string}",
  async ({ page }, name: string) => {
    const code = latestReply(page).locator("pre").first();
    await expect(code).toHaveAttribute("aria-label", name);
    await expect(code).toHaveAttribute("role", "group");
  },
);

/**
 * The relative luminance of an rgb(r, g, b) colour, as WCAG defines it.
 * @param {string} value - The computed colour.
 * @returns {number} The relative luminance, from 0 to 1.
 */
function luminanceOf(value: string): number {
  const channels = (value.match(/\d+/gu) ?? [])
    .slice(0, RGB_CHANNEL_COUNT)
    .map((part) => {
      const channel = Number(part) / CHANNEL_MAX;
      return channel <= SRGB_LINEAR_LIMIT
        ? channel / SRGB_LINEAR_SLOPE
        : ((channel + SRGB_GAMMA_OFFSET) / SRGB_GAMMA_SCALE) ** SRGB_GAMMA;
    });
  const [red = 0, green = 0, blue = 0] = channels;
  return RED_WEIGHT * red + GREEN_WEIGHT * green + BLUE_WEIGHT * blue;
}

/**
 * The WCAG contrast ratio of two rgb(r, g, b) colours.
 * @param {string} first - One computed colour.
 * @param {string} second - The other computed colour.
 * @returns {number} The ratio of the lighter luminance to the darker one.
 */
function contrastOf(first: string, second: string): number {
  const [a, b] = [luminanceOf(first), luminanceOf(second)];
  const light = Math.max(a, b);
  const dark = Math.min(a, b);
  return (light + CONTRAST_FLARE) / (dark + CONTRAST_FLARE);
}

Then(
  "the repository write toggle text has a contrast ratio of at least 4.5 to 1",
  async ({ page }) => {
    const toggle = page.locator(".repository-write-toggle");
    await expect(toggle).toBeVisible();
    const colors = await toggle.evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, text: style.color };
    });
    expect(contrastOf(colors.text, colors.background)).toBeGreaterThanOrEqual(
      AA_TEXT_CONTRAST,
    );
  },
);
