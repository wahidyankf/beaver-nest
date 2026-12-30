// In-memory IndexedDB object store double.

import type { Row } from "./fake_idb_types";
import { FakeRequest } from "./fake_idb_request";
import { FakeCursor } from "./fake_idb_cursor";

export class FakeStore {
  public readonly rows = new Map<string, Row>();
  /** How many indexes the code under test created; the double answers every index the same way. */
  public indexCount = 0;

  public createIndex(): void {
    this.indexCount += 1;
  }

  public put(row: Row): FakeRequest {
    const request = new FakeRequest();
    this.rows.set(row.key, row);
    request.succeed();
    return request;
  }

  public delete(key: string): FakeRequest {
    const request = new FakeRequest();
    this.rows.delete(key);
    request.succeed();
    return request;
  }

  public index(_name: string): {
    getAll: (namespace: string) => FakeRequest;
    openKeyCursor: (
      range: Readonly<{
        matches: (namespace: string) => boolean;
      }>,
    ) => FakeRequest;
  } {
    // oxlint-disable-next-line typescript/no-this-alias -- the index methods are object-literal methods with their own this, so the store is captured for them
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
      openKeyCursor(
        range: Readonly<{
          matches: (namespace: string) => boolean;
        }>,
      ): FakeRequest {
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
