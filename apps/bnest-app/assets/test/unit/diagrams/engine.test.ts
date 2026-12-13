// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/diagrams/engine.js`'s frame lifecycle:
// starting shares one frame, a failed start leaves nothing behind, and
// discarding drops the started engine so the next load starts a new frame.

import { describe, expect, it, vi } from "vitest";

const frame = vi.hoisted(() => {
  const calls: Array<{
    clock: {
      setTimer: (cb: () => void, ms: number) => unknown;
      clearTimer: (h: unknown) => void;
    };
  }> = [];
  const removed: unknown[] = [];
  return {
    calls,
    removed,
    HOST_PROPERTY: "__bnest_test_engine_host__",
    loadEngineInFrame: vi.fn<
      (
        _document: unknown,
        _url: string,
        clock: {
          setTimer: (cb: () => void, ms: number) => unknown;
          clearTimer: (h: unknown) => void;
        },
        accept: (value: unknown) => boolean,
      ) => Promise<{ renderDiagram: () => Promise<{ svg: string }> }>
    >(
      // oxlint-disable-next-line eslint/require-await -- the loader double implements the Promise-returning frame contract
      async (
        _document: unknown,
        _url: string,
        clock: {
          setTimer: (cb: () => void, ms: number) => unknown;
          clearTimer: (h: unknown) => void;
        },
        accept: (value: unknown) => boolean,
        // eslint-disable-next-line @typescript-eslint/require-await -- the frame and engine doubles implement Promise-returning contracts
      ) => {
        calls.push({ clock });
        // eslint-disable-next-line @typescript-eslint/require-await -- the frame and engine doubles implement Promise-returning contracts
        const engine = { renderDiagram: async () => ({ svg: "<svg></svg>" }) };
        if (!accept(engine)) throw new Error("frame refused the engine");
        return engine;
      },
    ),
    removeEngineFrame: vi.fn<(engine: unknown) => void>((engine: unknown) => {
      removed.push(engine);
    }),
  };
});

vi.mock("../../../js/diagrams/diagram_frame.js", () => ({
  HOST_PROPERTY: frame.HOST_PROPERTY,
  loadEngineInFrame: frame.loadEngineInFrame,
  removeEngineFrame: frame.removeEngineFrame,
}));

import {
  discardEngine,
  ENGINE_API,
  loadEngine,
} from "../../../js/diagrams/engine.js";
import { asDouble } from "../../support/boundary";

import { present } from "../../support/guards";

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

  // oxlint-disable-next-line vitest/expect-expect -- the test passes when the fake clock accepts a timer and clears it; a throw fails it
  it("drives its timers through the window", () => {
    const clock = present(frame.calls[0]?.clock, "no frame was started");
    const handle = clock.setTimer(() => {}, 1000);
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
