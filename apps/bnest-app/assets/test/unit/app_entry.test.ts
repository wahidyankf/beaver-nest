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
    constructed,
    connected,
    Socket: function Socket(...args: unknown[]) {
      constructed.push(args);
    },
    LiveSocket: function LiveSocket(
      this: { args: unknown[]; connect(): void },
      ...args: unknown[]
    ) {
      this.args = args;
      constructed.push(args);
      this.connect = () => {
        connected.push(this);
      };
    },
    colocatedHooks: {},
    topbar: {
      config: vi.fn<(...args: unknown[]) => void>(),
      show: vi.fn<(...args: unknown[]) => void>(),
      hide: vi.fn<(...args: unknown[]) => void>(),
    },
  };
});

// eslint-disable-next-line @typescript-eslint/unbound-method -- vitest hands the constructor double to `new`, which never reads a `this` from the mock factory
vi.mock("phoenix", () => ({ Socket: doubles.Socket }));
vi.mock("phoenix_html", () => ({}));
// eslint-disable-next-line @typescript-eslint/unbound-method -- vitest hands the constructor double to `new`, which never reads a `this` from the mock factory
vi.mock("phoenix_live_view", () => ({ LiveSocket: doubles.LiveSocket }));
vi.mock("phoenix-colocated/bnest_app", () => ({
  hooks: doubles.colocatedHooks,
}));
vi.mock("../../vendor/topbar", () => ({ default: doubles.topbar }));

function liveParams(): () => Record<string, unknown> {
  const last = asDouble<unknown[]>(doubles.constructed.at(-1));
  const options = asDouble<{ params?: () => Record<string, unknown> }>(
    last?.[2],
  );
  if (typeof options?.params !== "function") throw new Error("no live params");
  return options.params;
}

const throwing = (): never => {
  throw new Error("denied");
};

function withRefusingStorage(check: () => void): void {
  const realSession = window.sessionStorage;
  const realLocal = window.localStorage;
  Object.defineProperty(window, "sessionStorage", {
    configurable: true,
    value: { getItem: throwing, setItem: () => {}, removeItem: () => {} },
  });
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: { getItem: throwing, setItem: () => {}, removeItem: () => {} },
  });
  try {
    check();
  } finally {
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      value: realSession,
    });
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: realLocal,
    });
  }
}

function exerciseLiveReloader(): void {
  const reloader = {
    enableServerLogs: vi.fn<() => void>(),
    openEditorAtCaller: vi.fn<(...args: unknown[]) => void>(),
    openEditorAtDef: vi.fn<(...args: unknown[]) => void>(),
  };
  window.dispatchEvent(
    new CustomEvent("phx:live_reload:attached", { detail: reloader }),
  );
  expect(reloader.enableServerLogs).toHaveBeenCalledOnce();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }));
  window.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  window.dispatchEvent(new KeyboardEvent("keyup", { key: "c" }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "d" }));
  window.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
  expect(reloader.openEditorAtCaller).toHaveBeenCalled();
  expect(reloader.openEditorAtDef).toHaveBeenCalled();
  expect(asDouble<{ liveReloader: unknown }>(window).liveReloader).toBe(
    reloader,
  );
}

function dispatchPersistEvents(): void {
  window.dispatchEvent(
    new CustomEvent("phx:persist-chat", { detail: { hello: 1 } }),
  );
  window.dispatchEvent(new Event("phx:persist-chat"));
  window.dispatchEvent(new CustomEvent("phx:clear-chat-storage"));
  window.dispatchEvent(
    new CustomEvent("phx:persist-sifat-allah", { detail: {} }),
  );
  window.dispatchEvent(new Event("phx:persist-sifat-allah"));
  window.dispatchEvent(new CustomEvent("phx:sifat-celebrate"));
  window.dispatchEvent(
    new CustomEvent("phx:page-loading-start", { detail: {} }),
  );
  window.dispatchEvent(
    new CustomEvent("phx:page-loading-stop", { detail: {} }),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

type PatchHooks = {
  onBeforeElUpdated(from: unknown, to: unknown): boolean | void;
};

/** The DOM hooks app.js hands LiveView; the entry must have wired them. */
function patchHooks(last: unknown[] | undefined): PatchHooks {
  const options = asDouble<{ dom?: PatchHooks }>(last?.[2]);
  const dom = options?.dom;
  if (typeof dom?.onBeforeElUpdated !== "function")
    throw new Error("no dom hook");
  return dom;
}

describe("app bundle entry: wiring the bundle", () => {
  it("wires hooks, persistence, and the live socket", async () => {
    document.head.innerHTML = `<meta name="csrf-token" content="test-token">`;
    document.documentElement.dataset["browserPersistence"] = "true";
    Object.defineProperty(window.navigator, "serviceWorker", {
      configurable: true,
      value: { register: vi.fn<() => Promise<void>>(async () => {}) },
    });
    vi.stubEnv("NODE_ENV", "development");
    try {
      await import("../../js/app.js");

      const liveSocket = asDouble<{ liveSocket: object }>(window).liveSocket;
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

      window.dispatchEvent(new Event("load"));
      await vi.advanceTimersByTimeAsync(10);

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
