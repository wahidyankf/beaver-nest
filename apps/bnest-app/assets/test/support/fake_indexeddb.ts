// In-memory IndexedDB doubles for the persistence round-trip tests: a request, a cursor, an object store and a database.

export interface Row {
  key: string;
  namespace: string;
  [key: string]: unknown;
}

export type Listener = () => void;

export class FakeRequest {
  result: unknown = undefined;
  error: unknown = undefined;
  private readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, callback: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(callback);
    this.listeners.set(type, list);
  }

  succeed(result?: unknown): void {
    this.result = result;
    queueMicrotask(() => {
      for (const callback of this.listeners.get("success") ?? []) callback();
    });
  }

  fire(type: string): void {
    queueMicrotask(() => {
      for (const callback of this.listeners.get(type) ?? []) callback();
    });
  }

  fail(error: unknown): void {
    this.error = error;
    queueMicrotask(() => {
      for (const callback of this.listeners.get("error") ?? []) callback();
    });
  }
}

export class FakeCursor {
  private readonly request: FakeRequest;
  private readonly keys: string[];
  readonly primaryKey: string;
  private readonly store: FakeStore;
  constructor(
    request: FakeRequest,
    keys: string[],
    primaryKey: string,
    store: FakeStore,
  ) {
    this.request = request;
    this.keys = keys;
    this.primaryKey = primaryKey;
    this.store = store;
  }

  continue(): void {
    const next = this.keys.shift();
    queueMicrotask(() => {
      if (next === undefined) {
        this.request.succeed(null);
      } else {
        const cursor = new FakeCursor(
          this.request,
          this.keys,
          next,
          this.store,
        );
        this.request.succeed(cursor);
      }
    });
  }
}

export class FakeStore {
  readonly rows = new Map<string, Row>();

  createIndex(): void {}

  put(row: Row): FakeRequest {
    const request = new FakeRequest();
    this.rows.set(row.key, row);
    request.succeed();
    return request;
  }

  delete(key: string): FakeRequest {
    const request = new FakeRequest();
    this.rows.delete(key);
    request.succeed();
    return request;
  }

  index(_name: string): {
    getAll: (namespace: string) => FakeRequest;
    openKeyCursor: (range: {
      matches: (namespace: string) => boolean;
    }) => FakeRequest;
  } {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the index methods are object-literal methods with their own this, so the store is captured for them
    const store = this; // oxlint-disable-line unicorn/no-this-assignment -- the index methods are object-literal methods with their own this, so the store is captured for them
    return {
      getAll(namespace: string): FakeRequest {
        const request = new FakeRequest();
        const rows = [...store.rows.values()].filter(
          (row) => row.namespace === namespace,
        );
        request.succeed(rows);
        return request;
      },
      openKeyCursor(range: {
        matches: (namespace: string) => boolean;
      }): FakeRequest {
        const request = new FakeRequest();
        const keys = [...store.rows.values()]
          .filter((row) => range.matches(row.namespace))
          .map((row) => row.key);
        const first = keys.shift();
        queueMicrotask(() => {
          if (first === undefined) {
            request.succeed(null);
          } else {
            request.succeed(new FakeCursor(request, keys, first, store));
          }
        });
        return request;
      },
    };
  }
}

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
