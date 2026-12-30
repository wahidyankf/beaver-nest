// In-memory IndexedDB request double.

import type { Listener } from "./fake_idb_types";

export class FakeRequest {
  public result: unknown = undefined;
  public error: unknown = undefined;
  private readonly listeners = new Map<string, Listener[]>();

  public addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  public succeed(result?: unknown): void {
    this.result = result;
    queueMicrotask(() => {
      for (const listener of this.listeners.get("success") ?? []) {
        listener();
      }
    });
  }

  public fire(type: string): void {
    queueMicrotask(() => {
      for (const listener of this.listeners.get(type) ?? []) {
        listener();
      }
    });
  }

  public fail(error: unknown): void {
    this.error = error;
    queueMicrotask(() => {
      for (const listener of this.listeners.get("error") ?? []) {
        listener();
      }
    });
  }
}
