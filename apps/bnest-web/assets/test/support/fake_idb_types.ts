// Shared shapes for the in-memory IndexedDB doubles used by the persistence round-trip tests.

export interface Row {
  readonly key: string;
  readonly namespace: string;
  readonly [key: string]: unknown;
}

export type Listener = () => void;
