// Plain Vitest unit coverage for `js/diagrams/diagram_queue.js`'s failure
// path: a job whose draw rejects drops only itself and the queue drains on.

import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import { createQueue, enqueue } from "../../../js/diagrams/diagram_queue.js";

function failingQueue(): ReturnType<typeof createQueue> {
  return createQueue({
    drawer: {
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      draw: async () => {
        throw new Error("engine unavailable");
      },
    },
    yieldTurn: async () => {},
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a failing draw job", () => {
  it("drops only itself and lets the queue drain", async () => {
    const queue = failingQueue();
    enqueue(queue, {
      key: "bad-source",
      source: "not a diagram",
      themeVariables: {},
      waiters: [],
    });

    await vi.advanceTimersByTimeAsync(10);

    expect(queue.jobs.size).toBe(0);
    expect(queue.pending).toEqual([]);
    expect(queue.running).toBe(false);
  });
});
