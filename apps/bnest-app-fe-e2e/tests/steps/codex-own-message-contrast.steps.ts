import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

// The Show raw label and its focus ring on a visitor's dark bubble, measured on the computed colours of the real page
// (chat.feature, Rule "Own messages in the Codex chat"; ADR 005, decision 4).

const { Then } = createBdd();

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Show raw control reads on the dark visitor bubble

type Channels = readonly [number, number, number];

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
const HEX_RADIX = 16;
// The number of values one 8-bit colour channel holds.
const CHANNEL_VALUES = 256;
// WCAG AA minimums: 4.5 to 1 for text, 3 to 1 for a focus indicator.
const TEXT_MIN_RATIO = 4.5;
const NON_TEXT_MIN_RATIO = 3;
const RATIO_DECIMALS = 2;
// Tab presses allowed before the toggle must have taken keyboard focus.
const MAX_TAB_PRESSES = 60;

/**
 * `#rrggbb` or `rgb(r, g, b)` as its three channels, for the contrast check.
 * @param {string} colour - The colour to read.
 * @returns {Channels} The red, green, and blue channels, from 0 to 255.
 */
function channelsOf(colour: string): Channels {
  const hexDigits = /^#(?<digits>[0-9a-f]{6})$/iu.exec(colour.trim())?.groups?.[
    "digits"
  ];
  if (hexDigits !== undefined) {
    const value = Number.parseInt(hexDigits, HEX_RADIX);
    return [
      Math.floor(value / (CHANNEL_VALUES * CHANNEL_VALUES)) % CHANNEL_VALUES,
      Math.floor(value / CHANNEL_VALUES) % CHANNEL_VALUES,
      value % CHANNEL_VALUES,
    ];
  }
  const rgb = /^rgba?\((?<red>\d+)[,\s]+(?<green>\d+)[,\s]+(?<blue>\d+)/u.exec(
    colour.trim(),
  );
  if (!rgb) {
    throw new Error(`not a colour: ${colour}`);
  }
  const { blue, green, red } = rgb.groups ?? {};
  return [Number(red), Number(green), Number(blue)];
}

function channelLuminance(channel: number): number {
  const value = channel / CHANNEL_MAX;
  return value <= SRGB_LINEAR_LIMIT
    ? value / SRGB_LINEAR_SLOPE
    : ((value + SRGB_GAMMA_OFFSET) / SRGB_GAMMA_SCALE) ** SRGB_GAMMA;
}

/**
 * The WCAG relative luminance of a colour given as channels.
 * @param {Channels} channels - The red, green, and blue channels.
 * @returns {number} The relative luminance, from 0 to 1.
 */
function luminanceOf([red, green, blue]: Channels): number {
  return (
    RED_WEIGHT * channelLuminance(red) +
    GREEN_WEIGHT * channelLuminance(green) +
    BLUE_WEIGHT * channelLuminance(blue)
  );
}

/**
 * The WCAG contrast ratio of two colours, from 1 to 21.
 * @param {Channels} first - One colour.
 * @param {Channels} second - The other colour.
 * @returns {number} The ratio of the lighter luminance to the darker one.
 */
function ratioOf(first: Channels, second: Channels): number {
  const firstLuminance = luminanceOf(first);
  const secondLuminance = luminanceOf(second);
  const light = Math.max(firstLuminance, secondLuminance);
  const dark = Math.min(firstLuminance, secondLuminance);
  return (light + CONTRAST_FLARE) / (dark + CONTRAST_FLARE);
}

Then(
  "the Show raw label is at least 4.5 to 1 against the visitor's bubble",
  async ({ page }) => {
    const colours = await page.evaluate(() => {
      const toggle = document.querySelector(".own-raw-toggle");
      const bubble = toggle?.closest(".message-visitor");
      if (!toggle || !bubble) {
        return null;
      }
      return {
        fill: getComputedStyle(bubble).backgroundColor,
        label: getComputedStyle(toggle).color,
      };
    });
    expect(colours, "no Show raw control on a visitor bubble").not.toBeNull();
    const ratio = ratioOf(
      channelsOf(colours?.label ?? ""),
      channelsOf(colours?.fill ?? ""),
    );
    expect(
      ratio,
      `the Show raw label is ${ratio.toFixed(RATIO_DECIMALS)} to 1`,
    ).toBeGreaterThanOrEqual(TEXT_MIN_RATIO);
  },
);

Then(
  "the Show raw focus ring is at least 3 to 1 against the visitor's bubble",
  async ({ page }) => {
    // Keyboard focus reaches the toggle by Tab, so the painted focus ring is the one a keyboard user sees.
    const toggle = page.locator(".own-raw-toggle").first();
    for (let press = 0; press < MAX_TAB_PRESSES; press += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each Tab press must land before the focus is read.
      const focused = await toggle.evaluate(
        (element) => element === document.activeElement,
      );
      if (focused) {
        break;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- the same reason.
      await page.keyboard.press("Tab");
    }
    const ring = await toggle.evaluate((element) => ({
      colour: getComputedStyle(element).outlineColor,
      style: getComputedStyle(element).outlineStyle,
      visible: element.matches(":focus-visible"),
    }));
    expect(ring.visible, "the Show raw toggle has no keyboard focus").toBe(
      true,
    );
    expect(ring.style, "the Show raw focus ring is not painted").not.toBe(
      "none",
    );
    const fill = await page.evaluate(() => {
      const bubble = document.querySelector(".message-visitor");
      return bubble ? getComputedStyle(bubble).backgroundColor : null;
    });
    expect(fill, "no visitor bubble on the page").not.toBeNull();
    const ratio = ratioOf(channelsOf(ring.colour), channelsOf(fill ?? ""));
    expect(
      ratio,
      `the Show raw focus ring is ${ratio.toFixed(RATIO_DECIMALS)} to 1`,
    ).toBeGreaterThanOrEqual(NON_TEXT_MIN_RATIO);
  },
);
