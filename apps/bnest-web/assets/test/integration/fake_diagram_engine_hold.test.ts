// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the diagram engine hold of `test/support/fake_diagram_engine.ts`. A scenario may hold the
// engine and leave it held (the Codex and Family steps that press keys while a diagram is still its source). The next
// scenario must not inherit that hold: `startWorld` releases it, so the engine starts at once.

import { describe, expect, it, vi } from "vitest";
import { closeWorld, startWorld } from "../behaviour/support/browser_room";
import { holdDiagramEngine, loadEngine } from "../support/fake_diagram_engine";

/** The fake time the engine gets to start. */
const ENGINE_START_MS = 200;

const NOT_STARTED = Symbol("not started");

describe("a diagram engine hold left open by an earlier scenario", () => {
  it("does not hold the next scenario's engine once that scenario starts", async () => {
    vi.useFakeTimers();
    holdDiagramEngine();
    startWorld();
    try {
      const engine = loadEngine();
      // The engine gets 200 ms of fake time to start. A held engine never starts, so it is still pending.
      await vi.advanceTimersByTimeAsync(ENGINE_START_MS);
      const started = await Promise.race([
        engine,
        Promise.resolve(NOT_STARTED),
      ]);
      expect(started).not.toBe(NOT_STARTED);
    } finally {
      await closeWorld();
      vi.useRealTimers();
    }
  });
});
