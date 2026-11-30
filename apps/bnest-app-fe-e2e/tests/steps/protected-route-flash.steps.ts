import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

const { Then } = createBdd();

// @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: A protected route flashes a prompt to log in

Then("the login page flashes {string}", async ({ page }, text: string) => {
  await expect(page.getByText(text, { exact: true })).toBeVisible();
});
