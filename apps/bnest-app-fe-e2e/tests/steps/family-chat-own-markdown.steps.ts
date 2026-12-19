import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

// The contrast of inline Markdown in the visitor's own bubble (family_chat.feature, Rule "Formatted messages"). Split from
// family-chat-markdown.steps.ts to stay under its line limit.

const { Then } = createBdd();

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: Inline text in my own message stays readable

const OWN_INLINE_TAGS: readonly (readonly [label: string, tag: string])[] = [
  ["the struck text", "del"],
  ["the link", "a"],
  ["the inline code", "code"],
  ["the quote", "blockquote"],
  ["the table cell", "td"],
];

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
const RATIO_DECIMALS = 2;
const RGB_CHANNEL_COUNT = 3;

/**
 * The WCAG relative luminance of an `[r, g, b]` colour with 0 to 255 channels.
 * @param {readonly number[]} channels - The red, green, and blue channels.
 * @returns {number} The relative luminance, from 0 to 1.
 */
function luminanceOf(channels: readonly number[]): number {
  const [red = 0, green = 0, blue = 0] = channels;
  const [r, g, b] = [red, green, blue].map((channel) => {
    const scaled = channel / CHANNEL_MAX;
    return scaled <= SRGB_LINEAR_LIMIT
      ? scaled / SRGB_LINEAR_SLOPE
      : ((scaled + SRGB_GAMMA_OFFSET) / SRGB_GAMMA_SCALE) ** SRGB_GAMMA;
  });
  return (
    RED_WEIGHT * (r ?? 0) + GREEN_WEIGHT * (g ?? 0) + BLUE_WEIGHT * (b ?? 0)
  );
}

Then(
  "the struck text, the link, the inline code, the quote and the table cell each have a contrast ratio of at least 4.5 to 1 on my own bubble",
  async ({ page }) => {
    // The colours are the rendered ones: each element's computed text colour, and its background over the own bubble's
    // fill (the inline code has a translucent background, so it is blended onto the fill first).
    const own = page.locator(".family-chat-message--own").last();
    await expect(
      own.locator(".markdown-body del"),
      "the struck text is rendered",
    ).toHaveCount(1);
    // The browser-side callback is serialised, so each colour is read from its computed value inline.
    const measured = await own.evaluate((message, tags) => {
      // The callback runs in the page, so its numbers are declared here.
      const rgbChannels = 3;
      const rgbaParts = 4;
      const bubble = message.querySelector(".family-chat-message-bubble");
      if (bubble === null) {
        throw new Error("the own message has no bubble");
      }
      const fill = (
        getComputedStyle(bubble).backgroundColor.match(/[\d.]+/gu) ?? []
      )
        .map(Number)
        .slice(0, rgbChannels);
      return tags.map(([label, tag]) => {
        const element = message.querySelector(`.markdown-body ${tag}`);
        if (element === null) {
          const background: number[] = [];
          const text: number[] = [];
          return { background, label, text };
        }
        const style = getComputedStyle(element);
        const painted = (style.backgroundColor.match(/[\d.]+/gu) ?? []).map(
          Number,
        );
        const alpha = painted.length === rgbaParts ? (painted[3] ?? 1) : 1;
        const background = Array.from(
          { length: rgbChannels },
          (_unused, index) =>
            alpha * (painted[index] ?? 0) + (1 - alpha) * (fill[index] ?? 0),
        );
        const text = (style.color.match(/[\d.]+/gu) ?? [])
          .map(Number)
          .slice(0, rgbChannels);
        return { background, label, text };
      });
    }, OWN_INLINE_TAGS);
    for (const { label, text, background } of measured) {
      expect(text.length, `${label} is not rendered`).toBe(RGB_CHANNEL_COUNT);
      const textLuminance = luminanceOf(text);
      const backgroundLuminance = luminanceOf(background);
      const ratio =
        (Math.max(textLuminance, backgroundLuminance) + CONTRAST_FLARE) /
        (Math.min(textLuminance, backgroundLuminance) + CONTRAST_FLARE);
      const shown = background.map((value) => Math.round(value));
      expect(
        ratio,
        `${label} is ${ratio.toFixed(RATIO_DECIMALS)}:1 on the own bubble (${text.join(",")} on ${shown.join(",")})`,
      ).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
    }
  },
);
