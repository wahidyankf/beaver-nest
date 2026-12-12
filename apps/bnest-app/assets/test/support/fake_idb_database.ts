// In-memory IndexedDB database double.

import type { Listener } from "./fake_idb_types";
import { FakeStore } from "./fake_idb_store";

export class FakeDatabase {
  readonly stores = new Map<string, FakeStore>();
  readonly objectStoreNames = {
    contains: (name: string) => this.stores.has(name),
  };

  createObjectStore(name: string): FakeStore {
    const store = new FakeStore();
    this.stores.set(name, store);
    return store;
  }

  transaction(storeName: string): {
    objectStore: (name: string) => FakeStore;
    addEventListener: (type: string, callback: Listener) => void;
    error: unknown;
  } {
    const store =
      this.stores.get(storeName) ?? this.createObjectStore(storeName);
    const listeners = new Map<string, Listener[]>();
    setTimeout(() => {
      for (const callback of listeners.get("complete") ?? []) callback();
    }, 0);
    return {
      objectStore: () => store,
      addEventListener: (type: string, callback: Listener) => {
        const list = listeners.get(type) ?? [];
        list.push(callback);
        listeners.set(type, list);
      },
      error: null,
    };
  }
}
