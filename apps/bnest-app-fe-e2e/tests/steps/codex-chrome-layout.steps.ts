import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

import { login } from "../support/authentication";
import { boxOf, CLEAR, openOptionsIfCollapsed } from "../support/chat-ui-steps";
import { instanceIdentities } from "../support/instance-identities";

const { Given, Then } = createBdd();

// The smallest gap between the header and the hero card, in CSS pixels.
const MIN_HERO_GAP_PX = 15.5;

// The home page header gap (chat.feature, the home page scenario) and the Clear chat hover fill on a touch pointer
// (chat.feature, the Clear chat hover scenario). The Vitest bindings prove the declared CSS; these read painted boxes.
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The home page keeps a gap between the header and the hero card
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Clear chat button fills on hover only for a fine pointer

Given("the home page is open at {string}", async ({ page }, spec: string) => {
  const match = /^\w+ (?<width>\d+)x(?<height>\d+)$/u.exec(spec);
  if (!match) {
    throw new Error(`unreadable viewport ${JSON.stringify(spec)}`);
  }
  const { height, width } = match.groups ?? {};
  await page.setViewportSize({
    height: Number(height),
    width: Number(width),
  });
  await login(page, instanceIdentities().admin);
  await page.goto("/");
});

Then("the header keeps a gap above the hero card", async ({ page }) => {
  const header = await boxOf(page.locator(".home-header"), "the home header");
  const hero = await boxOf(page.locator(".home-hero"), "the hero card");
  expect(
    hero.y - (header.y + header.height),
    "the gap above the hero card",
  ).toBeGreaterThanOrEqual(MIN_HERO_GAP_PX);
});

// The expectation comes from the scenario's pointer (a Gherkin step), and the page must report that pointer first.
async function hoverFillOf(
  page: Parameters<typeof openOptionsIfCollapsed>[0],
): Promise<{ hovered: string; rest: string }> {
  // On a phone the Clear chat button sits in the Options panel, which stays hidden until the visitor opens it.
  await openOptionsIfCollapsed(page);
  const button = page.locator(CLEAR);
  const rest = await button.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  await button.hover();
  const hovered = await button.evaluate(
    (el) => getComputedStyle(el).backgroundColor,
  );
  return { hovered, rest };
}

Then("the Clear chat button does not fill on hover", async ({ page }) => {
  const coarse = await page.evaluate(
    () => matchMedia("(pointer: coarse)").matches,
  );
  expect(coarse, "the page does not report a touch pointer").toBe(true);
  const { rest, hovered } = await hoverFillOf(page);
  expect(hovered, "a touch pointer gets no hover fill").toBe(rest);
});

Then("the Clear chat button fills on hover", async ({ page }) => {
  const fine = await page.evaluate(() => matchMedia("(pointer: fine)").matches);
  expect(fine, "the page does not report a fine pointer").toBe(true);
  const { rest, hovered } = await hoverFillOf(page);
  expect(hovered, "the hover fill shows for a fine pointer").not.toBe(rest);
});
