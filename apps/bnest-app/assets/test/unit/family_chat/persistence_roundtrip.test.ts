// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/family_chat/persistence_indexeddb.js`:
// the real-browser IndexedDB binding behind an in-memory IDB double (no
// browser store exists in this environment). Every adapter operation is
// exercised: save, load, remove, namespace clear, user clear, and the
// best-effort degradation when the store refuses.

import { afterEach, describe, expect, it, vi } from "vitest";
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
    only: (value: string) => ({
      matches: (namespace: string) => namespace === value,
    }),
    bound: (lower: string, upper: string) => ({
      matches: (namespace: string) => namespace >= lower && namespace <= upper,
    }),
  });
}

const NAMESPACE = "u-me:ruang-keluarga";
const MESSAGE = {
  clientMessageId: "c-1",
  body: "Dinner is ready",
  status: "Sending",
  attempt: 1,
  retryCount: 0,
  createdAt: 100,
  nextRetryAt: 0,
  timerHandle: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("indexeddb persistence: round trips", () => {
  it("round-trips a saved message through load", async () => {
    installIdb(new FakeDatabase());
    const persistence = createIndexedDbPersistence();

    persistence.save(NAMESPACE, { ...MESSAGE });
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    const loaded = await persistence.loadAll(NAMESPACE);

    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toMatchObject({
      clientMessageId: "c-1",
      body: "Dinner is ready",
    });
  });
  it("removes a single message and clears a namespace", async () => {
    installIdb(new FakeDatabase());
    const persistence = createIndexedDbPersistence();

    persistence.save(NAMESPACE, { ...MESSAGE, clientMessageId: "c-1" });
    persistence.save(NAMESPACE, { ...MESSAGE, clientMessageId: "c-2" });
    persistence.save("u-me:other-room", { ...MESSAGE, clientMessageId: "c-3" });
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });

    persistence.remove(NAMESPACE, "c-1");
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(await persistence.loadAll(NAMESPACE)).toHaveLength(1);

    persistence.clear(NAMESPACE);
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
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
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });

    await persistence.clearUser("u-me");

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
    vi.stubGlobal("IDBKeyRange", { only: () => ({}), bound: () => ({}) });
    const persistence = createIndexedDbPersistence();

    expect(await persistence.loadAll(NAMESPACE)).toEqual([]);
    persistence.save(NAMESPACE, { ...MESSAGE });
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
  });
});

describe("indexeddb persistence: choosing a persistence", () => {
  it("resolves an injected persistence without touching indexeddb", async () => {
    const loaded: string[] = [];
    const injected = {
      // eslint-disable-next-line @typescript-eslint/require-await -- the persistence contract returns a Promise
      loadAll: async (namespace: string) => {
        loaded.push(namespace);
        return [];
      },
      save: async () => {},
      remove: async () => {},
      clear: async () => {},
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
