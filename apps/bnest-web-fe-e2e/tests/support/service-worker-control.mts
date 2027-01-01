import { expect } from "@playwright/test";

// The part of a page the control wait reads. A Playwright Page satisfies it.
export interface ControlledPage {
  readonly evaluate: (pageFunction: () => unknown) => Promise<unknown>;
}

/**
 * Waits until the page is controlled by the service worker.
 *
 * Ready resolves once the worker is active, but the worker claims the page only after it activates and clears its old
 * caches. Control is therefore polled on its own, so the next navigation never starts before the claim.
 *
 * @param {ControlledPage} page - The page under test.
 */
export async function expectServiceWorkerControl(
  page: Readonly<ControlledPage>,
): Promise<void> {
  await page.evaluate(async () => navigator.serviceWorker.ready);
  await expect
    .poll(async () =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
}
