// In-memory IndexedDB cursor double.

import { FakeRequest } from "./fake_idb_request";
import type { FakeStore } from "./fake_idb_store";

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
