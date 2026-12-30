// In-memory IndexedDB database double.

import type { Listener } from "./fake_idb_types";
import { FakeStore } from "./fake_idb_store";

export class FakeDatabase {
  public readonly stores = new Map<string, FakeStore>();
  public readonly objectStoreNames = {
    contains: (name: string): boolean => this.stores.has(name),
  };

  public createObjectStore(name: string): FakeStore {
    const store = new FakeStore();
    this.stores.set(name, store);
    return store;
  }

  public transaction(storeName: string): {
    objectStore: (name: string) => FakeStore;
    addEventListener: (type: string, callback: Listener) => void;
    error: unknown;
  } {
    const store =
      this.stores.get(storeName) ?? this.createObjectStore(storeName);
    const listeners = new Map<string, Listener[]>();
    setTimeout(() => {
      for (const listener of listeners.get("complete") ?? []) {
        listener();
      }
    }, 0);
    return {
      addEventListener: (type: string, listener: Listener) => {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      },
      error: null,
      objectStore: () => store,
    };
  }
}
