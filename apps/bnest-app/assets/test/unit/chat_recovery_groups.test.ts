// @vitest-environment happy-dom
//
// Unit coverage for the reconnect recovery behind the ten-visitor scenario:
// every visitor's draft reaches the browser store through the production
// `phx:persist-chat` wiring in `js/app.js`, and the reconnecting LiveSocket
// reads exactly that snapshot back through its `params`. Each visitor owns an
// isolated session store, the way a browser context owns one, so one
// visitor's reconnect can never pick up another visitor's draft.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { asDouble, fromJson } from "../support/boundary";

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
      config: vi.fn<(...args: readonly unknown[]) => unknown>(),
      hide: vi.fn<(...args: readonly unknown[]) => unknown>(),
      show: vi.fn<(...args: readonly unknown[]) => unknown>(),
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

interface Snapshot {
  readonly route: string;
  readonly draft: string;
  readonly group: number;
  readonly transcript: readonly string[];
}

/**
 * One visitor's session store: a Map behind the Storage surface.
 *
 * @returns {object} The visitor's storage double.
 */
function visitorStore(): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
} {
  const backing = new Map<string, string>();
  return {
    getItem: (key: string): string | null => backing.get(key) ?? null,
    removeItem: (key: string): void => {
      backing.delete(key);
    },
    setItem: (key: string, value: string): void => {
      backing.set(key, value);
    },
  };
}

function installStore(store: Readonly<ReturnType<typeof visitorStore>>): void {
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: store,
  });
}

function reconnectParams(): Record<string, unknown> {
  const last = asDouble<unknown[] | undefined>(doubles.constructed.at(-1));
  const options = asDouble<
    { params?: () => Record<string, unknown> } | undefined
  >(last?.[2]);
  if (typeof options?.params !== "function") {
    throw new TypeError("the LiveSocket has no reconnect params");
  }
  return options.params();
}

function persist(snapshot: Snapshot): void {
  globalThis.dispatchEvent(
    new CustomEvent("phx:persist-chat", { detail: snapshot }),
  );
}

function reconnectedSnapshot(): Snapshot {
  const raw = reconnectParams()["chat"];
  expect(typeof raw, "the reconnect carries no chat snapshot").toBe("string");
  return fromJson<Snapshot>(asDouble<string>(raw));
}

/**
 * The store and the snapshot a visitor was prepared with; a visitor missing either was never prepared.
 *
 * @param {ReadonlyMap<number, S>} stores - Each visitor's store, by visitor index.
 * @param {ReadonlyMap<number, E>} snapshots - Each visitor's expected snapshot, by visitor index.
 * @param {number} index - The visitor to look up.
 * @returns {[S, E]} The visitor's store and expected snapshot.
 */
function preparedVisitor<S, E>(
  stores: ReadonlyMap<number, S>,
  snapshots: ReadonlyMap<number, E>,
  index: number,
): [S, E] {
  const store = stores.get(index);
  const expected = snapshots.get(index);
  if (store === undefined || expected === undefined) {
    throw new Error(`visitor ${index + 1} was not prepared`);
  }
  return [store, expected];
}

const VISITOR_COUNT = 10;
const GROUP_COUNT = 3;
const ROUTE = "/chat";

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Ten synthetic visitors preserve recoverable state across three groups
describe("ten recovery-group visitors keep their route and draft", () => {
  beforeAll(async () => {
    document.head.innerHTML = `<meta name="csrf-token" content="test-token">`;
    document.documentElement.dataset["browserPersistence"] = "true";
    await import("../../js/app.js");
    expect(doubles.connected).toHaveLength(1);
  });

  it("recovers every visitor's own draft on its own route after a deployment", () => {
    const stores = new Map<number, ReturnType<typeof visitorStore>>();
    const snapshots = new Map<number, Snapshot>();

    for (let index = 0; index < VISITOR_COUNT; index += 1) {
      const store = visitorStore();
      const snapshot: Snapshot = {
        draft: `Recovery draft ${index + 1}`,
        group: (index % GROUP_COUNT) + 1,
        route: ROUTE,
        transcript: [`Acknowledged exchange ${index + 1}`],
      };
      installStore(store);
      persist(snapshot);
      stores.set(index, store);
      snapshots.set(index, snapshot);
    }

    const sent = [...snapshots.values()];
    expect(new Set(sent.map((s) => s.group)).size).toBe(GROUP_COUNT);
    expect(new Set(sent.map((s) => s.draft)).size).toBe(VISITOR_COUNT);

    // The deployment: every visitor reconnects, each against its own store.
    for (let index = 0; index < VISITOR_COUNT; index += 1) {
      const [store, expected] = preparedVisitor(stores, snapshots, index);
      installStore(store);
      const recovered = reconnectedSnapshot();
      expect(recovered, `visitor ${index + 1} lost its snapshot`).toEqual(
        expected,
      );
      expect(recovered.route, `visitor ${index + 1} left its route`).toBe(
        ROUTE,
      );
      expect(recovered.draft, `visitor ${index + 1} lost its draft`).toBe(
        expected.draft,
      );
    }
  });
});
