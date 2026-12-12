// In-memory IndexedDB request double.

import type { Listener } from "./fake_idb_types";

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
