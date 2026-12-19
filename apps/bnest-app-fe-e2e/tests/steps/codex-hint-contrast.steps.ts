import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

const { Then } = createBdd();

// WCAG AA for text (4.5 to 1). The colours are read from the painted page, not from the stylesheet. The unit proof is
// the Vitest binding in apps/bnest-app/assets/test/behaviour/codex_composer.steps.ts, which reads the shipped tokens.
const TEXT_MIN_RATIO = 4.5;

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

function channelLuminance(value: number): number {
  const channel = value / CHANNEL_MAX;
  return channel <= SRGB_LINEAR_LIMIT
    ? channel / SRGB_LINEAR_SLOPE
    : ((channel + SRGB_GAMMA_OFFSET) / SRGB_GAMMA_SCALE) ** SRGB_GAMMA;
}

/**
 * The WCAG relative luminance of a computed `rgb(...)` or `rgba(...)` colour.
 * @param {string} computed - The computed colour.
 * @returns {number} The relative luminance, from 0 to 1.
 */
function luminanceOf(computed: string): number {
  const match = /rgba?\((?<red>\d+),\s*(?<green>\d+),\s*(?<blue>\d+)/u.exec(
    computed,
  );
  if (!match) {
    throw new Error(`not a computed rgb colour: ${computed}`);
  }
  const { blue, green, red } = match.groups ?? {};
  return (
    RED_WEIGHT * channelLuminance(Number(red)) +
    GREEN_WEIGHT * channelLuminance(Number(green)) +
    BLUE_WEIGHT * channelLuminance(Number(blue))
  );
}

Then(
  "the send shortcut hint has at least 4.5 to 1 contrast with the composer",
  async ({ page }) => {
    const hintColor = await page
      .locator(".composer-hint")
      .evaluate((element) => getComputedStyle(element).color);
    const composerColor = await page
      .locator(".composer")
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    const hintLuminance = luminanceOf(hintColor);
    const composerLuminance = luminanceOf(composerColor);
    const light = Math.max(hintLuminance, composerLuminance);
    const dark = Math.min(hintLuminance, composerLuminance);
    const ratio = (light + CONTRAST_FLARE) / (dark + CONTRAST_FLARE);
    expect(
      ratio,
      `the hint ${hintColor} on ${composerColor}`,
    ).toBeGreaterThanOrEqual(TEXT_MIN_RATIO);
  },
);
