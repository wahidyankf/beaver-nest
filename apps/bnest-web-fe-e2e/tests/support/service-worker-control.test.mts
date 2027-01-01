import assert from "node:assert/strict";
import test from "node:test";
import { expectServiceWorkerControl } from "./service-worker-control.mts";
import type { ControlledPage } from "./service-worker-control.mts";

// A page whose service-worker reads follow the script: the ready wait resolves at once, and each control read
// returns the next reading, with the last one repeated.
function fakePage(controlReadings: readonly boolean[]): {
  order: string[];
  page: ControlledPage;
} {
  const order: string[] = [];
  let reads = 0;
  const page = {
    evaluate: async (fn: () => unknown): Promise<unknown> => {
      if (fn.toString().includes("controller")) {
        order.push("control");
        const index = Math.min(reads, controlReadings.length - 1);
        reads += 1;
        return controlReadings[index];
      }
      order.push("ready");
      return null;
    },
  } satisfies ControlledPage;
  return { order, page };
}

await test("waits for service-worker control even after the worker is ready", async () => {
  // Ready resolves at activation; control comes only after the worker claims the page, so the wait keeps polling.
  const { order, page } = fakePage([false, false, true]);

  await expectServiceWorkerControl(page);

  assert.deepEqual(order, ["ready", "control", "control", "control"]);
});

await test("returns at once when the page is already controlled", async () => {
  const { order, page } = fakePage([true]);

  await expectServiceWorkerControl(page);

  assert.deepEqual(order, ["ready", "control"]);
});
