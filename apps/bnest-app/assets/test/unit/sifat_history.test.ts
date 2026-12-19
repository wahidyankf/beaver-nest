// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/sifat_history.js`: the hook seeds a
// mission history entry on mount, pushes an active entry on demand, and goes
// back or to the dashboard on demand.

import { asDouble } from "../support/boundary";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SifatHistory } from "../../js/sifat_history.js";

import { present } from "../support/guards";

interface Hook {
  pushEvent: (event: string, payload: unknown) => void;
  onHistoryEntry?: () => void;
  onHistoryBack?: () => void;
  onPopState?: (event: Event) => void;
}

function mounted(): { hook: Hook; pushed: string[] } {
  const pushed: string[] = [];
  const hook: Hook = {
    pushEvent: (event) => {
      pushed.push(event);
    },
  };
  const onMount = asDouble<((this: Hook) => void) | undefined>(
    SifatHistory.mounted,
  );
  if (!onMount) {
    throw new Error("no mounted hook");
  }
  onMount.call(hook);
  return { hook, pushed };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SifatHistory: history entries", () => {
  it("seeds a mission entry when none is present", () => {
    const replace = vi.fn<(...args: readonly unknown[]) => unknown>();
    const state = asDouble<unknown>(globalThis.history.state);
    Object.defineProperty(globalThis.history, "state", {
      configurable: true,
      value: null,
    });
    globalThis.history.replaceState =
      asDouble<typeof globalThis.history.replaceState>(replace);
    try {
      mounted();
      expect(replace).toHaveBeenCalledOnce();
      expect(replace.mock.calls[0]?.[0]).toMatchObject({
        bnestSifatMode: "mission",
      });
    } finally {
      Object.defineProperty(globalThis.history, "state", {
        configurable: true,
        value: state,
      });
    }
  });
  it("pushes an active entry and goes back from it, else to the dashboard", () => {
    const push = vi.fn<(...args: readonly unknown[]) => unknown>();
    const back = vi.fn<(...args: readonly unknown[]) => unknown>();
    globalThis.history.pushState =
      asDouble<typeof globalThis.history.pushState>(push);
    globalThis.history.back = asDouble<typeof globalThis.history.back>(back);
    const { hook, pushed } = mounted();

    hook.onHistoryEntry?.();
    expect(push).toHaveBeenCalledOnce();

    Object.defineProperty(globalThis.history, "state", {
      configurable: true,
      value: { bnestSifatMode: "active" },
    });
    hook.onHistoryBack?.();
    expect(back).toHaveBeenCalledOnce();

    Object.defineProperty(globalThis.history, "state", {
      configurable: true,
      value: null,
    });
    hook.onHistoryBack?.();
    expect(pushed).toEqual(["dashboard"]);
  });
});

describe("SifatHistory: popped entries and teardown", () => {
  // @scenario specs/apps/bnest/app-fe/behaviours/sifat_allah.feature: Browser Back returns a child from a quiz to the mission
  it("goes to the dashboard when a mission entry is popped", () => {
    const { hook, pushed } = mounted();
    hook.onPopState?.(
      asDouble<PopStateEvent>({
        state: { bnestSifatMode: "mission" },
      }),
    );
    expect(pushed).toEqual(["dashboard"]);
    hook.onPopState?.(asDouble<PopStateEvent>({ state: null }));
    expect(pushed).toEqual(["dashboard"]);
  });
  it("removes its listeners when destroyed", () => {
    const remove = vi.spyOn(globalThis, "removeEventListener");
    const { hook } = mounted();
    const onDestroy = present(
      asDouble<((this: Hook) => void) | undefined>(SifatHistory.destroyed),
      "no destroyed hook",
    );
    onDestroy.call(hook);
    const names = remove.mock.calls.map((call) => call[0]);
    expect(names).toEqual(
      expect.arrayContaining([
        "phx:sifat-history-entry",
        "phx:sifat-history-back",
        "popstate",
      ]),
    );
    remove.mockRestore();
  });
});
