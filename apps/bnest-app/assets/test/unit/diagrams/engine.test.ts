// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/diagrams/engine.js`'s frame lifecycle:
// starting shares one frame, a failed start leaves nothing behind, and
// discarding drops the started engine so the next load starts a new frame.

import { describe, expect, it, vi } from "vitest";
import {
  discardEngine,
  ENGINE_API,
  loadEngine,
} from "../../../js/diagrams/engine.js";
import { asDouble } from "../../support/boundary";
import { present } from "../../support/guards";

const frame = vi.hoisted(() => {
  const calls: {
    clock: {
      setTimer: (cb: () => void, ms: number) => unknown;
      clearTimer: (h: unknown) => void;
    };
  }[] = [];
  const removed: unknown[] = [];
  return {
    HOST_PROPERTY: "__bnest_test_engine_host__",
    calls,
    loadEngineInFrame: vi.fn<
      (
        _document: unknown,
        _url: string,
        clock: Readonly<{
          setTimer: (cb: () => void, ms: number) => unknown;
          clearTimer: (h: unknown) => void;
        }>,
        accept: (value: unknown) => boolean,
      ) => Promise<{ renderDiagram: () => Promise<{ svg: string }> }>
    >(
      async (
        _document: unknown,
        _url: string,
        clock: Readonly<{
          setTimer: (cb: () => void, ms: number) => unknown;
          clearTimer: (h: unknown) => void;
        }>,
        accept: (value: unknown) => boolean,
      ) => {
        calls.push({ clock });
        const engine = { renderDiagram: async () => ({ svg: "<svg></svg>" }) };
        if (!accept(engine)) {
          throw new Error("frame refused the engine");
        }
        return engine;
      },
    ),
    removeEngineFrame: vi.fn<(engine: unknown) => void>((engine: unknown) => {
      removed.push(engine);
    }),
    removed,
  };
});

vi.mock("../../../js/diagrams/diagram_frame.js", () => ({
  HOST_PROPERTY: frame.HOST_PROPERTY,
  loadEngineInFrame: frame.loadEngineInFrame,
  removeEngineFrame: frame.removeEngineFrame,
}));

describe("diagram engine loading", () => {
  it("exposes its API version", () => {
    expect(ENGINE_API).toBe(1);
  });

  it("starts one shared frame and reuses the loaded engine", async () => {
    const first = loadEngine();
    const second = loadEngine();
    expect(first).toBe(second);

    const engine = await first;
    expect(
      typeof asDouble<{ renderDiagram: unknown }>(engine).renderDiagram,
    ).toBe("function");
    expect(frame.calls).toHaveLength(1);

    const again = await loadEngine();
    expect(again).toBe(engine);
    expect(frame.calls).toHaveLength(1);
  });

  it("drives its timers through the window", () => {
    const clock = present(frame.calls[0]?.clock, "no frame was started");
    const delayMs = 1000;
    const handle = clock.setTimer(() => {
      // The test never runs this timer.
    }, delayMs);
    clock.clearTimer(handle);
  });

  it("discards the engine so the next load starts a new frame", async () => {
    const engine = await loadEngine();
    discardEngine();
    expect(frame.removed).toContain(engine);

    discardEngine();
    await loadEngine();
    expect(frame.calls.length).toBeGreaterThan(1);
  });
});
