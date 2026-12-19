import { expect } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { TEXTAREA } from "../support/chat-ui-steps";

const { Then } = createBdd();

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

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Send button lines up with the message box
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex message box has no resize handle
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex message box placeholder meets the contrast target
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex Send button and the Family Chat Send button share one colour
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex Send button has four equal round corners that match the Family Chat Send button
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Send button text meets the contrast target
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat message box has an accessible name
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat message box placeholder meets the contrast target
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat Send button has four equal round corners

// The look of the two message boxes (chat.feature, Rule "Codex message box and Send button look and line up as one
// composer"; family_chat.feature, Rule "Family Chat message box reads clearly"). Every value is read from the rendered
// page, so these steps prove what a visitor sees, not what the stylesheet says.

const SEND = "#chat-composer-form .send-button";
const FAMILY_BOX = "#family-chat-message-input";
const FAMILY_SEND = ".family-chat-send";

/**
 * The channels of a computed `rgb()` or `rgba()` colour.
 * @param {string} css - The computed colour.
 * @returns {[number, number, number]} The red, green, and blue channels, from 0 to 255.
 */
function channelsOf(css: string): [number, number, number] {
  const channels = /rgba?\((?<channels>[^)]+)\)/u.exec(css)?.groups?.[
    "channels"
  ];
  if (channels === undefined) {
    throw new Error(`not an rgb colour: ${css}`);
  }
  const [red, green, blue] = channels.split(/[\s,/]+/u).map(Number);
  return [red ?? 0, green ?? 0, blue ?? 0];
}

function luminanceOf(css: string): number {
  const [red, green, blue] = channelsOf(css).map((value) => {
    const channel = value / CHANNEL_MAX;
    return channel <= SRGB_LINEAR_LIMIT
      ? channel / SRGB_LINEAR_SLOPE
      : ((channel + SRGB_GAMMA_OFFSET) / SRGB_GAMMA_SCALE) ** SRGB_GAMMA;
  });
  return (
    RED_WEIGHT * (red ?? 0) +
    GREEN_WEIGHT * (green ?? 0) +
    BLUE_WEIGHT * (blue ?? 0)
  );
}

/**
 * The WCAG contrast ratio of two computed colours, from 1 to 21.
 * @param {string} first - One computed colour.
 * @param {string} second - The other computed colour.
 * @returns {number} The ratio of the lighter luminance to the darker one.
 */
function contrastOf(first: string, second: string): number {
  const firstLuminance = luminanceOf(first);
  const secondLuminance = luminanceOf(second);
  const light = Math.max(firstLuminance, secondLuminance);
  const dark = Math.min(firstLuminance, secondLuminance);
  return (light + CONTRAST_FLARE) / (dark + CONTRAST_FLARE);
}

Then(
  "the Send button's top and bottom edges are within 1 pixel of the message box's",
  async ({ page }) => {
    const box = await page.locator(TEXTAREA).boundingBox();
    const send = await page.locator(SEND).boundingBox();
    if (!box || !send) {
      throw new Error("the message box or Send is not rendered");
    }
    expect(Math.abs(send.y - box.y), "top edges").toBeLessThanOrEqual(1);
    expect(
      Math.abs(send.y + send.height - (box.y + box.height)),
      "bottom edges",
    ).toBeLessThanOrEqual(1);
  },
);

Then("the Codex message box has no resize handle", async ({ page }) => {
  const resize = await page
    .locator(TEXTAREA)
    .evaluate((element) => getComputedStyle(element).resize);
  expect(resize).toBe("none");
});

Then(
  "the Codex message box placeholder has at least 4.5 to 1 contrast with the box",
  async ({ page }) => {
    const colours = await page.locator(TEXTAREA).evaluate((element) => ({
      background: getComputedStyle(element).backgroundColor,
      placeholder: getComputedStyle(element, "::placeholder").color,
    }));
    expect(
      contrastOf(colours.placeholder, colours.background),
      `${colours.placeholder} on ${colours.background}`,
    ).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
  },
);

Then(
  "the Codex Send button has the same background as the Family Chat Send button",
  async ({ page }) => {
    const codex = await page
      .locator(SEND)
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    // The app.css stylesheet serves both rooms, so the Family Chat Send rule is on this page. A probe button takes its style.
    const family = await page.evaluate(() => {
      const probe = document.createElement("button");
      probe.className = "family-chat-send";
      document.body.append(probe);
      const colour = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return colour;
    });
    expect(codex).toBe(family);
  },
);

Then(
  "the Codex Send button text meets the contrast target",
  async ({ page }) => {
    const colours = await page.locator(SEND).evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, text: style.color };
    });
    expect(
      contrastOf(colours.text, colours.background),
      `${colours.text} on ${colours.background}`,
    ).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
  },
);

/**
 * The four computed corner radii of an element, in top-left, top-right, bottom-right, bottom-left order.
 * @param {Locator} locator - The element to read.
 * @returns {Promise<string[]>} The four radii as computed CSS lengths.
 */
async function cornerRadiiOf(locator: Locator): Promise<string[]> {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius,
    ];
  });
}

Then(
  "the Family Chat Send button has four equal corner radii",
  async ({ page }) => {
    const corners = await cornerRadiiOf(page.locator(FAMILY_SEND));
    expect(new Set(corners).size, corners.join(" ")).toBe(1);
  },
);

Then("the Codex Send button has four equal corner radii", async ({ page }) => {
  const corners = await cornerRadiiOf(page.locator(SEND));
  expect(new Set(corners).size, corners.join(" ")).toBe(1);
});

Then(
  "the Codex Send button has the same corner radius as the Family Chat Send button",
  async ({ page }) => {
    const codex = await cornerRadiiOf(page.locator(SEND));
    // The app.css stylesheet serves both rooms, so the Family Chat Send rule is on this page. A probe button takes its style.
    const family = await page.evaluate(() => {
      const probe = document.createElement("button");
      probe.className = "family-chat-send";
      document.body.append(probe);
      const style = getComputedStyle(probe);
      const corners = [
        style.borderTopLeftRadius,
        style.borderTopRightRadius,
        style.borderBottomRightRadius,
        style.borderBottomLeftRadius,
      ];
      probe.remove();
      return corners;
    });
    expect(codex).toEqual(family);
  },
);

Then(
  "the Family Chat message box is named {string}",
  async ({ page }, name: string) => {
    await expect(
      page.getByRole("textbox", { exact: true, name }),
    ).toBeAttached();
  },
);

Then(
  "the message box placeholder has at least 4.5 to 1 contrast with the box",
  async ({ page }) => {
    const colours = await page.locator(FAMILY_BOX).evaluate((element) => ({
      background: getComputedStyle(element).backgroundColor,
      placeholder: getComputedStyle(element, "::placeholder").color,
    }));
    expect(
      contrastOf(colours.placeholder, colours.background),
      `${colours.placeholder} on ${colours.background}`,
    ).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
  },
);
