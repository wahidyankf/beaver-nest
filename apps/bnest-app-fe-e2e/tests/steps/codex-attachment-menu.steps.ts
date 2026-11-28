import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

const { Then, When } = createBdd();

// # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The attach menu moves between its choices from the keyboard
// # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A chosen source returns focus to the Attach button
// --- Keyboard use of the Codex attach menu (chat.feature, Rule "Codex image attachments") -------------

const ATTACH_MENU = "[data-role=attach-menu]";
const ATTACH_TOGGLE = "[data-role=attach-toggle]";

// Keyboard use of the attach menu: a key goes to the focused element, as a browser sends it.
When(
  "the visitor presses {string} in the attach menu",
  async ({ page }, key: string) => {
    await page.keyboard.press(key);
  },
);

Then("the focus is on the {string} choice", async ({ page }, name: string) => {
  await expect(
    page.locator(ATTACH_MENU).getByRole("menuitem", { name, exact: true }),
  ).toBeFocused();
});

Then("the focus is on the {string} button", async ({ page }, name: string) => {
  await expect(page.getByRole("button", { name, exact: true })).toBeFocused();
});

Then("the attach menu is closed", async ({ page }) => {
  await expect(page.locator(ATTACH_MENU)).toBeHidden();
  await expect(page.locator(ATTACH_TOGGLE)).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});
