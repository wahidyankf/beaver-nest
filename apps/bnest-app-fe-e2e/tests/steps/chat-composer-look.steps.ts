import { expect, type Locator, type Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { TEXTAREA } from "../support/chat-ui-steps";

const { Then } = createBdd();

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

/** The channels of a computed `rgb()` or `rgba()` colour. */
function channelsOf(css: string): [number, number, number] {
  const match = /rgba?\(([^)]+)\)/u.exec(css);
  if (!match?.[1]) throw new Error(`not an rgb colour: ${css}`);
  const [red, green, blue] = match[1].split(/[\s,/]+/u).map(Number);
  return [red ?? 0, green ?? 0, blue ?? 0];
}

function luminanceOf(css: string): number {
  const [red, green, blue] = channelsOf(css).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0);
}

/** The WCAG contrast ratio of two computed colours, from 1 to 21. */
function contrastOf(first: string, second: string): number {
  const [light, dark] = [luminanceOf(first), luminanceOf(second)].toSorted(
    (a, b) => b - a,
  ) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

// TEMPORARY DIAGNOSTIC (ci-debug branch only, do not merge): logs the rendered geometry and the computed styles of the
// composer, so a CI-only layout difference shows in the run log before the edge check fails.
const COMPOSER_PARTS = {
  form: "#chat-composer-form",
  label: "#chat-composer-form .fieldset label",
  attachRow: '#chat-composer-form [data-role="attach-row"]',
  attach: '#chat-composer-form [data-role="attach-toggle"]',
  hint: "#chat-composer-hint",
} as const;

const FORM_STYLES = [
  "display",
  "grid-template-columns",
  "grid-template-rows",
  "align-items",
  "row-gap",
  "column-gap",
] as const;

const CONTROL_STYLES = [
  "min-height",
  "height",
  "align-self",
  "margin",
  "padding",
  "font-family",
  "line-height",
  "field-sizing",
] as const;

async function logComposerGeometry(page: Page): Promise<void> {
  const boxOf = async (selector: string) => {
    const locator = page.locator(selector);
    const count = await locator.count();
    return {
      count,
      box: count > 0 ? await locator.first().boundingBox() : null,
    };
  };
  const stylesOf = async (selector: string, names: readonly string[]) => {
    const locator = page.locator(selector);
    if ((await locator.count()) === 0) return null;
    return locator.first().evaluate((element, properties) => {
      const style = getComputedStyle(element);
      return Object.fromEntries(
        properties.map((name) => [name, style.getPropertyValue(name)]),
      );
    }, names);
  };
  const dump = {
    marker: "composer-geometry",
    viewport: page.viewportSize(),
    userAgent: await page.evaluate(() => navigator.userAgent),
    boxes: {
      form: await boxOf(COMPOSER_PARTS.form),
      label: await boxOf(COMPOSER_PARTS.label),
      textarea: await boxOf(TEXTAREA),
      send: await boxOf(SEND),
      attach: await boxOf(COMPOSER_PARTS.attach),
      attachRow: await boxOf(COMPOSER_PARTS.attachRow),
      hint: await boxOf(COMPOSER_PARTS.hint),
    },
    styles: {
      form: await stylesOf(COMPOSER_PARTS.form, FORM_STYLES),
      textarea: await stylesOf(TEXTAREA, CONTROL_STYLES),
      send: await stylesOf(SEND, CONTROL_STYLES),
      attach: await stylesOf(COMPOSER_PARTS.attach, CONTROL_STYLES),
    },
  };
  console.log(JSON.stringify(dump));
}

Then(
  "the Send button's top and bottom edges are within 1 pixel of the message box's",
  async ({ page }) => {
    await logComposerGeometry(page);
    const box = await page.locator(TEXTAREA).boundingBox();
    const send = await page.locator(SEND).boundingBox();
    if (!box || !send)
      throw new Error("the message box or Send is not rendered");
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
      placeholder: getComputedStyle(element, "::placeholder").color,
      background: getComputedStyle(element).backgroundColor,
    }));
    expect(
      contrastOf(colours.placeholder, colours.background),
      `${colours.placeholder} on ${colours.background}`,
    ).toBeGreaterThanOrEqual(4.5);
  },
);

Then(
  "the Codex Send button has the same background as the Family Chat Send button",
  async ({ page }) => {
    const codex = await page
      .locator(SEND)
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    // app.css serves both rooms, so the Family Chat Send rule is on this page. A probe button takes its style.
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
      return { text: style.color, background: style.backgroundColor };
    });
    expect(
      contrastOf(colours.text, colours.background),
      `${colours.text} on ${colours.background}`,
    ).toBeGreaterThanOrEqual(4.5);
  },
);

/** The four computed corner radii of an element, in top-left, top-right, bottom-right, bottom-left order. */
function cornerRadiiOf(locator: Locator): Promise<string[]> {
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
    // app.css serves both rooms, so the Family Chat Send rule is on this page. A probe button takes its style.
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
      page.getByRole("textbox", { name, exact: true }),
    ).toBeAttached();
  },
);

Then(
  "the message box placeholder has at least 4.5 to 1 contrast with the box",
  async ({ page }) => {
    const colours = await page.locator(FAMILY_BOX).evaluate((element) => ({
      placeholder: getComputedStyle(element, "::placeholder").color,
      background: getComputedStyle(element).backgroundColor,
    }));
    expect(
      contrastOf(colours.placeholder, colours.background),
      `${colours.placeholder} on ${colours.background}`,
    ).toBeGreaterThanOrEqual(4.5);
  },
);
