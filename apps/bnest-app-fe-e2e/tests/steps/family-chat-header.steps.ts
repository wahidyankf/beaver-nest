import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { openFamilyChatRoom, ROOM_ROUTE } from "../support/family-chat";
import { waitForRoomReady } from "../support/family-chat-resume";
import { bindPushSubscription } from "../support/family-chat-session";

// Steps for family_chat.feature's "Compact single-row Family Chat header" rule, in a
// real browser against the served origin: the header keeps the back link,
// the room title and the notifications control on one row at every width,
// sizes to its own content, and names its push controls fully while showing
// compact labels. The declared stylesheet behind the boxes is proved by the
// Vitest binding in apps/bnest-app/assets/test/behaviour/
// family_chat_header.steps.ts, which owns the same step texts.

const { Given, Then } = createBdd();

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat header keeps the brand, the title and the notifications control on one row
// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: The Family Chat header keeps one row with notifications on

const HEADER = ".family-chat-header";
const BRAND = ".family-chat-brand";
const TITLE = "#family-chat-room-title";
const PUSH = '[data-role="family-chat-push"]';
const PUSH_CONTROL = '[data-role="family-chat-push-control"]';
const PUSH_DISABLE = '[data-role="family-chat-push-disable"]';
const MESSAGE = '[data-role="family-chat-message"]';

// One CSS pixel of slack for sub-pixel rounding; an overlap or truncation
// is tens of pixels, never one.
const EPSILON_PX = 1;

async function boxOf(
  page: Page,
  selector: string,
  label: string,
): Promise<{ height: number; width: number; x: number; y: number }> {
  const box = await page.locator(selector).first().boundingBox();
  if (box === null) {
    throw new Error(`${label} has no box`);
  }
  return box;
}

Given("the visitor allows notifications", async ({ page }) => {
  // Headless Chromium always reports the notification permission as denied
  // and honors no grant, so the room can never reach its undecided state
  // here without a seam: every page in this context reports the permission
  // as granted before any room script reads it. The proof is the room
  // itself, which offers enabling notifications once it opens below.
  await page.addInitScript(() => {
    Object.defineProperty(globalThis.Notification, "permission", {
      configurable: true,
      get: () => "granted",
    });
  });
});

Given(
  "a visitor opens {string} with an active push subscription",
  async ({ page }, pathname: string) => {
    expect(pathname).toBe(ROOM_ROUTE);
    await openFamilyChatRoom(page);
    // The browser half of subscribing cannot happen here (no push service),
    // so the binding is made the way the room makes it and checked through
    // the same server read the logout scenario uses.
    await bindPushSubscription(page);
    await page.reload();
    await waitForRoomReady(page);
    await expect(page.locator(PUSH_DISABLE)).toBeVisible();
  },
);

Then(
  "the header keeps the brand, the title and the notifications control on one row",
  async ({ page }) => {
    await waitForRoomReady(page);
    const header = await boxOf(page, HEADER, "the header");
    const brand = await boxOf(page, BRAND, "the brand");
    const title = await boxOf(page, TITLE, "the title");
    const rows = [brand, title];
    if (await page.locator(PUSH).isVisible()) {
      rows.push(await boxOf(page, PUSH, "the notifications control"));
    } else {
      throw new Error("the notifications control is not on any row");
    }
    // One row, not one top edge: shorter parts are vertically centered, so
    // the row is proven by every part overlapping every other part.
    const lowestTop = Math.max(...rows.map((row) => row.y));
    const highestBottom = Math.min(...rows.map((row) => row.y + row.height));
    expect(lowestTop, "a header part starts on a second row").toBeLessThan(
      highestBottom - EPSILON_PX,
    );
    for (const row of rows) {
      expect(
        row.y + row.height,
        "a header part runs past the header row",
      ).toBeLessThanOrEqual(header.y + header.height + EPSILON_PX);
    }
  },
);

Then("the header fits its own content", async ({ page }) => {
  await waitForRoomReady(page);
  const overflow = await page.locator(HEADER).evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
  }));
  expect(
    overflow.scrollHeight,
    `the header content overflows its box (${overflow.scrollHeight} px in ${overflow.clientHeight} px)`,
  ).toBeLessThanOrEqual(overflow.clientHeight + EPSILON_PX);
});

Then(
  "the room title shows {string} without truncation",
  async ({ page }, name: string) => {
    const title = page.locator(TITLE);
    await expect(title).toHaveText(name);
    const truncation = await title.evaluate((element) => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(
      truncation.scrollWidth,
      `the title is truncated (${truncation.scrollWidth} px in ${truncation.clientWidth} px)`,
    ).toBeLessThanOrEqual(truncation.clientWidth + EPSILON_PX);
  },
);

Then(
  "the notifications control visibly reads {string}",
  async ({ page }, text: string) => {
    await expect(page.locator(PUSH_CONTROL)).toHaveText(text);
  },
);

Then(
  "the notifications control is named {string}",
  async ({ page }, name: string) => {
    await expect(page.getByRole("button", { exact: true, name })).toBeVisible();
  },
);

Then(
  "the turn-off control visibly reads {string}",
  async ({ page }, text: string) => {
    await expect(page.locator(PUSH_DISABLE)).toHaveText(text);
  },
);

Then(
  "the turn-off control is named {string}",
  async ({ page }, name: string) => {
    await expect(page.getByRole("button", { exact: true, name })).toBeVisible();
  },
);

Then("the first message starts below the header", async ({ page }) => {
  await waitForRoomReady(page);
  const header = await boxOf(page, HEADER, "the header");
  const first: Locator = page.locator(MESSAGE).first();
  await expect(first).toBeVisible();
  const message = await boxOf(page, MESSAGE, "the first message");
  expect(
    message.y,
    `the first message starts ${header.y + header.height - message.y} px under the header`,
  ).toBeGreaterThanOrEqual(header.y + header.height - EPSILON_PX);
});
