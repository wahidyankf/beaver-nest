import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import { expectServiceWorkerControl } from "./service-worker-control.mts";

// Opens a login-page visit and returns once its LiveView is connected and the service worker controls the page.
//
// The worker registers on the page's load event, then installs, skips waiting, and claims the page. A navigation that
// starts before that claim can be aborted with net::ERR_ABORTED. Every visit therefore waits for control before the
// next navigation, whether that is the form submit or the next visit.
export async function openLoginPage(
  page: Page,
  target = "/login",
): Promise<void> {
  await page.goto(target);
  await expect(page.locator("[data-phx-main]")).toHaveClass(/phx-connected/u);
  await expectServiceWorkerControl(page);
}
