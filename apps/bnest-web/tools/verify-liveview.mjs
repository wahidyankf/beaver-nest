import { chromium } from "@playwright/test";

const origin = process.env["BNEST_PRODUCTION_ORIGIN"];
if (!origin) {
  throw new Error("BNEST_PRODUCTION_ORIGIN is required");
}

// Ten clients spread over three groups.
const clientTotal = 10;
const groupTotal = 3;

const browser = await chromium.launch({ headless: true });
let outcome = "failed";
/** @type {{ context: import("@playwright/test").BrowserContext, group: number, page: import("@playwright/test").Page, pathBefore: string | null }[]} */
const clients = [];

try {
  // Contexts open one at a time so each client's page loads in a known order.
  for (let index = 0; index < clientTotal; index += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each context opens in turn so the page load order is fixed
    const context = await browser.newContext();
    // oxlint-disable-next-line eslint/no-await-in-loop -- the page belongs to the context opened just above
    const page = await context.newPage();
    clients.push({
      context,
      group: (index % groupTotal) + 1,
      page,
      pathBefore: null,
    });
  }

  await Promise.all(
    clients.map(async (client) => {
      await client.page.goto(new URL("/login", origin).toString(), {
        waitUntil: "domcontentloaded",
      });
      await client.page
        .locator("[data-phx-main]")
        .waitFor({ state: "attached" });
      await client.page.waitForFunction(() =>
        globalThis.document
          .querySelector("[data-phx-main]")
          ?.classList.contains("phx-connected"),
      );
      client.pathBefore = new URL(client.page.url()).pathname;
    }),
  );

  await Promise.all(
    clients.map(({ page }) =>
      page.evaluate(() => {
        globalThis.liveSocket.disconnect();
      }),
    ),
  );
  await Promise.all(
    clients.map(({ page }) =>
      page.waitForFunction(() =>
        globalThis.document
          .querySelector("[data-phx-main]")
          ?.classList.contains("phx-client-error"),
      ),
    ),
  );
  await Promise.all(
    clients.map(({ page }) =>
      page.evaluate(() => {
        globalThis.liveSocket.connect();
      }),
    ),
  );
  await Promise.all(
    clients.map(async ({ page, pathBefore }) => {
      await page.waitForFunction(() =>
        globalThis.document
          .querySelector("[data-phx-main]")
          ?.classList.contains("phx-connected"),
      );
      if (new URL(page.url()).pathname !== pathBefore) {
        throw new Error("LiveView route changed during reconnect");
      }
    }),
  );
  outcome = "passed";
} finally {
  await Promise.all(clients.map(({ context }) => context.close()));
  await browser.close();
}

process.stdout.write(
  `${JSON.stringify({
    clientCount: clients.length,
    groupCount: new Set(clients.map(({ group }) => group)).size,
    liveView: true,
    outcome,
    reconnected: true,
    schemaVersion: 1,
  })}\n`,
);
