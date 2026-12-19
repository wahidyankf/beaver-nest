// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/family_chat/persistence_indexeddb.js`:
// the real-browser IndexedDB binding behind an in-memory IDB double (no
// browser store exists in this environment). Every adapter operation is
// exercised: save, load, remove, namespace clear, user clear, and the
// best-effort degradation when the store refuses.

import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import {
  createIndexedDbPersistence,
  resolvePersistence,
  toRow,
} from "../../../js/family_chat/persistence_indexeddb.js";
import { FakeDatabase } from "../../support/fake_idb_database";
import { FakeRequest } from "../../support/fake_idb_request";

function installIdb(db: FakeDatabase): void {
  const openRequest = (): FakeRequest => {
    const request = new FakeRequest();
    request.result = db;
    request.fire("upgradeneeded");
    request.succeed(db);
    return request;
  };
  vi.stubGlobal("indexedDB", { open: () => openRequest() });
  vi.stubGlobal("IDBKeyRange", {
    bound: (lower: string, upper: string) => ({
      matches: (namespace: string) => namespace >= lower && namespace <= upper,
    }),
    only: (value: string) => ({
      matches: (namespace: string) => namespace === value,
    }),
  });
}

const NAMESPACE = "u-me:ruang-keluarga";
const MESSAGE = {
  attempt: 1,
  body: "Dinner is ready",
  clientMessageId: "c-1",
  createdAt: 100,
  nextRetryAt: 0,
  retryCount: 0,
  status: "Sending",
  timerHandle: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

// Long enough for the fake database's queued callbacks to run.
const SETTLE_MS = 10;

describe("indexeddb persistence: round trips", () => {
  it("round-trips a saved message through load", async () => {
    installIdb(new FakeDatabase());
    const persistence = createIndexedDbPersistence();

    persistence.save(NAMESPACE, { ...MESSAGE });
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    const loaded = await persistence.loadAll(NAMESPACE);

    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toMatchObject({
      body: "Dinner is ready",
      clientMessageId: "c-1",
    });
  });
  it("removes a single message and clears a namespace", async () => {
    installIdb(new FakeDatabase());
    const persistence = createIndexedDbPersistence();

    persistence.save(NAMESPACE, { ...MESSAGE, clientMessageId: "c-1" });
    persistence.save(NAMESPACE, { ...MESSAGE, clientMessageId: "c-2" });
    persistence.save("u-me:other-room", { ...MESSAGE, clientMessageId: "c-3" });
    await vi.advanceTimersByTimeAsync(SETTLE_MS);

    persistence.remove(NAMESPACE, "c-1");
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(await persistence.loadAll(NAMESPACE)).toHaveLength(1);

    persistence.clear(NAMESPACE);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(await persistence.loadAll(NAMESPACE)).toHaveLength(0);
    expect(await persistence.loadAll("u-me:other-room")).toHaveLength(1);
  });
});

describe("indexeddb persistence: clearing and refusals", () => {
  it("clears every namespace of one user", async () => {
    installIdb(new FakeDatabase());
    const persistence = createIndexedDbPersistence();

    persistence.save("u-me:room-a", { ...MESSAGE, clientMessageId: "c-1" });
    persistence.save("u-me:room-b", { ...MESSAGE, clientMessageId: "c-2" });
    persistence.save("u-you:room-a", { ...MESSAGE, clientMessageId: "c-3" });
    await vi.advanceTimersByTimeAsync(SETTLE_MS);

    const cleared = persistence.clearUser("u-me");
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    await cleared;

    expect(await persistence.loadAll("u-me:room-a")).toHaveLength(0);
    expect(await persistence.loadAll("u-me:room-b")).toHaveLength(0);
    expect(await persistence.loadAll("u-you:room-a")).toHaveLength(1);
  });
  it("degrades to empty when the store refuses", async () => {
    vi.stubGlobal("indexedDB", {
      open: () => {
        const request = new FakeRequest();
        request.fail(new Error("denied"));
        return request;
      },
    });
    vi.stubGlobal("IDBKeyRange", { bound: () => ({}), only: () => ({}) });
    const persistence = createIndexedDbPersistence();

    expect(await persistence.loadAll(NAMESPACE)).toEqual([]);
    persistence.save(NAMESPACE, { ...MESSAGE });
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
  });
});

describe("indexeddb persistence: choosing a persistence", () => {
  it("resolves an injected persistence without touching indexeddb", async () => {
    const loaded: string[] = [];
    const injected = {
      clear: async () => {
        // The double records nothing.
      },
      loadAll: async (namespace: string) => {
        loaded.push(namespace);
        return [];
      },
      remove: async () => {
        // The double records nothing.
      },
      save: async () => {
        // The double records nothing.
      },
    };
    const persistence = await resolvePersistence(
      "u-me",
      "ruang-keluarga",
      injected,
    );
    expect(persistence).toBe(injected);
    expect(loaded).toEqual(["u-me:ruang-keluarga"]);
  });
  it("resolves the indexeddb persistence when none is injected", async () => {
    installIdb(new FakeDatabase());
    const persistence = await resolvePersistence("u-me", "ruang-keluarga");
    expect(await persistence.loadAll("u-me:ruang-keluarga")).toEqual([]);
    expect(toRow(NAMESPACE, { ...MESSAGE }).key).toBe(`${NAMESPACE}::c-1`);
  });
});
