// In-memory IndexedDB cursor double.

import type { FakeRequest } from "./fake_idb_request";
import type { FakeStore } from "./fake_idb_store";

export class FakeCursor {
  private readonly request: FakeRequest;
  private readonly keys: readonly string[];
  public readonly primaryKey: string;
  private readonly store: FakeStore;
  public constructor(
    request: FakeRequest,
    keys: readonly string[],
    primaryKey: string,
    store: FakeStore,
  ) {
    this.request = request;
    this.keys = keys;
    this.primaryKey = primaryKey;
    this.store = store;
  }

  public continue(): void {
    const [next, ...rest] = this.keys;
    queueMicrotask(() => {
      if (next === undefined) {
        this.request.succeed(null);
      } else {
        const cursor = new FakeCursor(this.request, rest, next, this.store);
        this.request.succeed(cursor);
      }
    });
  }
}
