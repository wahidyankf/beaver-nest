// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/app.js`: the bundle entry that wires
// every hook, persistence event, and the LiveSocket. Sockets, the colocated
// hooks, and topbar are doubles; the entry's own wiring runs for real.

import { asDouble } from "../support/boundary";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";

const doubles = vi.hoisted(() => {
  const constructed: unknown[] = [];
  const connected: unknown[] = [];
  return {
    LiveSocket: class LiveSocket {
      public readonly args: readonly unknown[];
      public constructor(...args: readonly unknown[]) {
        this.args = args;
        constructed.push(args);
      }
      public connect(): void {
        connected.push(this);
      }
    },
    Socket: function Socket(...args: readonly unknown[]) {
      constructed.push(args);
    },
    colocatedHooks: {},
    connected,
    constructed,
    topbar: {
      config: vi.fn<(...args: readonly unknown[]) => void>(),
      hide: vi.fn<(...args: readonly unknown[]) => void>(),
      show: vi.fn<(...args: readonly unknown[]) => void>(),
    },
  };
});

// oxlint-disable-next-line typescript/unbound-method -- vitest hands the constructor double to `new`, which never reads a `this` from the mock factory
vi.mock("phoenix", () => ({ Socket: doubles.Socket }));
vi.mock("phoenix_html", () => ({}));
vi.mock("phoenix_live_view", () => ({ LiveSocket: doubles.LiveSocket }));
vi.mock("phoenix-colocated/bnest_app", () => ({
  hooks: doubles.colocatedHooks,
}));
vi.mock("../../vendor/topbar", () => ({ default: doubles.topbar }));

function liveParams(): () => Record<string, unknown> {
  const last = asDouble<unknown[] | undefined>(doubles.constructed.at(-1));
  const options = asDouble<
    { params?: () => Record<string, unknown> } | undefined
  >(last?.[2]);
  if (typeof options?.params !== "function") {
    throw new TypeError("no live params");
  }
  return options.params;
}

const throwing = (): never => {
  throw new Error("denied");
};

function withRefusingStorage(check: () => void): void {
  const realSession = globalThis.sessionStorage;
  const realLocal = globalThis.localStorage;
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: throwing,
      removeItem: () => {
        // The double records nothing.
      },
      setItem: () => {
        // The double records nothing.
      },
    },
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: throwing,
      removeItem: () => {
        // The double records nothing.
      },
      setItem: () => {
        // The double records nothing.
      },
    },
  });
  try {
    check();
  } finally {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: realSession,
    });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: realLocal,
    });
  }
}

function exerciseLiveReloader(): void {
  const reloader = {
    enableServerLogs: vi.fn<() => void>(),
    openEditorAtCaller: vi.fn<(...args: readonly unknown[]) => void>(),
    openEditorAtDef: vi.fn<(...args: readonly unknown[]) => void>(),
  };
  globalThis.dispatchEvent(
    new CustomEvent("phx:live_reload:attached", { detail: reloader }),
  );
  expect(reloader.enableServerLogs).toHaveBeenCalledOnce();
  globalThis.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }));
  globalThis.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  globalThis.dispatchEvent(new KeyboardEvent("keyup", { key: "c" }));
  globalThis.dispatchEvent(new KeyboardEvent("keydown", { key: "d" }));
  globalThis.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  expect(reloader.openEditorAtCaller).toHaveBeenCalled();
  expect(reloader.openEditorAtDef).toHaveBeenCalled();
  expect(asDouble<{ liveReloader: unknown }>(globalThis).liveReloader).toBe(
    reloader,
  );
}

function dispatchPersistEvents(): void {
  globalThis.dispatchEvent(
    new CustomEvent("phx:persist-chat", { detail: { hello: 1 } }),
  );
  globalThis.dispatchEvent(new Event("phx:persist-chat"));
  globalThis.dispatchEvent(new CustomEvent("phx:clear-chat-storage"));
  globalThis.dispatchEvent(
    new CustomEvent("phx:persist-sifat-allah", { detail: {} }),
  );
  globalThis.dispatchEvent(new Event("phx:persist-sifat-allah"));
  globalThis.dispatchEvent(new CustomEvent("phx:sifat-celebrate"));
  globalThis.dispatchEvent(
    new CustomEvent("phx:page-loading-start", { detail: {} }),
  );
  globalThis.dispatchEvent(
    new CustomEvent("phx:page-loading-stop", { detail: {} }),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

interface PatchHooks {
  onBeforeElUpdated: (from: unknown, to: unknown) => boolean | undefined;
}

/**
 * The DOM hooks app.js hands LiveView; the entry must have wired them.
 *
 * @param {readonly unknown[] | undefined} last - The arguments the last LiveSocket was built with.
 * @returns {PatchHooks} The DOM hooks.
 */
function patchHooks(last: readonly unknown[] | undefined): PatchHooks {
  const options = asDouble<{ dom?: PatchHooks } | undefined>(last?.[2]);
  const dom = options?.dom;
  if (typeof dom?.onBeforeElUpdated !== "function") {
    throw new TypeError("no dom hook");
  }
  return dom;
}

describe("app bundle entry: wiring the bundle", () => {
  it("wires hooks, persistence, and the live socket", async () => {
    document.head.innerHTML = `<meta name="csrf-token" content="test-token">`;
    document.documentElement.dataset["browserPersistence"] = "true";
    Object.defineProperty(globalThis.navigator, "serviceWorker", {
      configurable: true,
      value: {
        register: vi.fn<() => Promise<void>>(async () => {
          // Registration succeeds with nothing to return.
        }),
      },
    });
    vi.stubEnv("NODE_ENV", "development");
    try {
      await import("../../js/app.js");

      const { liveSocket } = asDouble<{ liveSocket: object }>(globalThis);
      expect(liveSocket).toBeDefined();
      expect(doubles.connected).toHaveLength(1);

      expect(liveParams()()["chat"]).toBe("");
      expect(liveParams()()["sifat_allah"]).toBe("");

      withRefusingStorage(() => {
        expect(liveParams()()["chat"]).toBe("");
        expect(liveParams()()["sifat_allah"]).toBe("");
      });

      dispatchPersistEvents();
      expect(doubles.topbar.show).toHaveBeenCalled();
      expect(doubles.topbar.hide).toHaveBeenCalled();

      const loadSettleMs = 10;
      globalThis.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(loadSettleMs);

      exerciseLiveReloader();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("app bundle entry: refusing to boot and persistence", () => {
  it("refuses to boot without a CSRF token", async () => {
    vi.resetModules();
    document.head.innerHTML = "";
    await expect(import("../../js/app.js")).rejects.toThrow(
      "Missing CSRF token",
    );
    document.head.innerHTML = `<meta name="csrf-token" content="test-token">`;
  });
  it("reads no browser storage when persistence is disabled", async () => {
    vi.resetModules();
    document.head.innerHTML = `<meta name="csrf-token" content="test-token">`;
    delete document.documentElement.dataset["browserPersistence"];
    await import("../../js/app.js");

    expect(liveParams()()["chat"]).toBe("");
    expect(liveParams()()["sifat_allah"]).toBe("");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");
    dispatchPersistEvents();
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    setItem.mockRestore();
    removeItem.mockRestore();
  });
});

describe("app bundle entry: patch keepers", () => {
  it("carries state across a LiveView patch through onBeforeElUpdated", async () => {
    vi.resetModules();
    document.head.innerHTML = `<meta name="csrf-token" content="test-token">`;
    await import("../../js/app.js");

    const last = asDouble<unknown[]>(doubles.constructed.at(-1));
    const dom = patchHooks(last);

    const from = document.createElement("div");
    from.dataset["role"] = "attach-menu";
    from.hidden = true;
    const to = document.createElement("div");
    to.dataset["role"] = "attach-menu";
    dom.onBeforeElUpdated(from, to);
    expect(to.hidden).toBe(true);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
