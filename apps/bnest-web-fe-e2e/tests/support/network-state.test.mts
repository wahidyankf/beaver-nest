import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { Server } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import type { Page } from "@playwright/test";
import { networkDenied, reportLoopbackOnline } from "./network-state.mts";

// Under the denial wrapper the network namespace has only loopback, and Chromium reports navigator.onLine false there.
// The app then shows its offline banner. The browser the project's tests get must still report online, and emulated
// offline must still report offline, so the offline scenarios keep their meaning.
//
// The unit target runs this file with plain `node --test`, where the pin does nothing. So outside the wrapper, this
// file runs the wrapper on itself, and the real tests below run inside the denied network namespace.
const wrapper = fileURLToPath(
  new URL("../../tools/run-integration-denied.sh", import.meta.url),
);

async function serveBlankPage(): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer((_request, response) => {
      response.setHeader("content-type", "text/html");
      response.end("<!doctype html><title>network state</title>");
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("the blank page server has no TCP port");
      }
      resolve({ server, url: `http://127.0.0.1:${address.port}/` });
    });
  });
}

async function onLine(page: Page): Promise<boolean> {
  return page.evaluate(() => navigator.onLine);
}

if (networkDenied()) {
  await test("a page from a browser without the pin reports navigator.onLine false under denial", async () => {
    const { server, url } = await serveBlankPage();
    try {
      const browser = await chromium.launch();
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(url);
        assert.equal(
          await onLine(page),
          false,
          "a page without the pin must report navigator.onLine false under denial",
        );
      } finally {
        await browser.close();
      }
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });

  await test("a page from the project's browser reports online, and emulated offline still reports offline", async () => {
    const { server, url } = await serveBlankPage();
    try {
      const browser = reportLoopbackOnline(await chromium.launch());
      try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(url);
        assert.equal(
          await onLine(page),
          true,
          "a page in a fresh context must report navigator.onLine true",
        );

        await context.setOffline(true);
        assert.equal(
          await onLine(page),
          false,
          "emulated offline must report navigator.onLine false on an open page",
        );
        const offlinePage = await context.newPage();
        assert.equal(
          await onLine(offlinePage),
          false,
          "a page opened while emulated offline must report false",
        );

        await context.setOffline(false);
        assert.equal(
          await onLine(page),
          true,
          "back online must report navigator.onLine true on an open page",
        );
        assert.equal(
          await onLine(offlinePage),
          true,
          "back online must report true on the other open page",
        );
        await page.goto(url);
        assert.equal(
          await onLine(page),
          true,
          "a page loaded after back online must report navigator.onLine true",
        );
      } finally {
        await browser.close();
      }
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });
} else {
  await test(
    "under the denial wrapper this file's network-state tests run and pass",
    { timeout: 300_000 },
    () => {
      // A test run started by an outer node --test would otherwise report in the child format.
      const environment = Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]: readonly [string, string | undefined]) =>
            name !== "NODE_TEST_CONTEXT",
        ),
      );
      const result = spawnSync(
        wrapper,
        [
          process.execPath,
          "--test",
          "--test-reporter=tap",
          import.meta.filename,
        ],
        { encoding: "utf8", env: environment, timeout: 280_000 },
      );
      const output = `${result.stdout}${result.stderr}`;
      assert.equal(
        result.error,
        undefined,
        `the wrapper did not start: ${result.error?.message}`,
      );
      assert.equal(result.status, 0, output);
      // A run with no tests also exits 0, so the child must have passed at least one test.
      assert.match(result.stdout, /^# pass [1-9]\d*$/mu, output);
      assert.match(result.stdout, /^# fail 0$/mu, output);
    },
  );
}
