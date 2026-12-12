// Shared shapes for the in-memory IndexedDB doubles used by the persistence round-trip tests.

export interface Row {
  key: string;
  namespace: string;
  [key: string]: unknown;
}

export type Listener = () => void;
