import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";

// The install-as-an-app scenario of chat.feature. Split out of
// browser.steps.ts to stay under the repository's 300-line step-file budget.
// The navigation, conversation, and reconnect scenarios stay in
// browser.steps.ts.

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor can install Beaver Nest as an app

const { Then } = createBdd();

Then("Beaver Nest is ready to install as an app", async ({ page }) => {
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );

  const manifest = await page.evaluate(async (): Promise<unknown> => {
    const response = await fetch("/manifest.webmanifest");
    const body: unknown = await response.json();
    return body;
  });

  expect(manifest).toMatchObject({
    display: "standalone",
    icons: expect.arrayContaining([
      expect.objectContaining({
        sizes: "192x192",
        src: "/images/beaver-nest-192.png",
      }),
      expect.objectContaining({
        sizes: "512x512",
        src: "/images/beaver-nest-512.png",
      }),
    ]),
    name: "Beaver Nest",
  });

  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        return registration.active?.scriptURL ?? "";
      }),
    )
    .toMatch(/\/service-worker\.js$/u);
});
