import assert from "node:assert/strict";
import test from "node:test";
import { waitForPagesIdle } from "./pages-idle.mts";
import type { IdlePage } from "./pages-idle.mts";

const TIMEOUT_MS = 7000;

function fakePage(
  options: Readonly<{
    closed?: boolean;
    fails?: boolean;
    timesOut?: boolean;
  }> = {},
): { calls: { state: string; timeout: number }[]; page: IdlePage } {
  const calls: { state: string; timeout: number }[] = [];
  const page: IdlePage = {
    isClosed: () => options.closed === true,
    waitForLoadState: async (state, loadOptions) => {
      calls.push({ state, timeout: loadOptions.timeout });
      if (options.timesOut === true) {
        const timeout = new Error("page.waitForLoadState: Timeout exceeded");
        timeout.name = "TimeoutError";
        throw timeout;
      }
      if (options.fails === true) {
        throw new Error("still busy");
      }
    },
  };
  return { calls, page };
}

await test("waits for network idle on every open page with the given timeout", async () => {
  const first = fakePage();
  const second = fakePage();

  await waitForPagesIdle([first.page, second.page], TIMEOUT_MS);

  assert.deepEqual(first.calls, [
    { state: "networkidle", timeout: TIMEOUT_MS },
  ]);
  assert.deepEqual(second.calls, [
    { state: "networkidle", timeout: TIMEOUT_MS },
  ]);
});

await test("does not wait on a page that is already closed", async () => {
  const closed = fakePage({ closed: true });

  await waitForPagesIdle([closed.page], TIMEOUT_MS);

  assert.deepEqual(closed.calls, []);
});

await test("lets the scenario go on when a page holds a request until the timeout", async () => {
  const held = fakePage({ timesOut: true });
  const idle = fakePage();

  await waitForPagesIdle([held.page, idle.page], TIMEOUT_MS);

  assert.equal(idle.calls.length, 1);
});

await test("rejects on any other failure, after every page was waited on", async () => {
  const busy = fakePage({ fails: true });
  const idle = fakePage();

  await assert.rejects(
    waitForPagesIdle([busy.page, idle.page], TIMEOUT_MS),
    /still busy/u,
  );

  assert.equal(idle.calls.length, 1);
});
