import { ORIGIN, pathnameOf, type Input } from "./service_worker_request";

// The Cache Storage double the worker script writes to and reads from. It keeps every response it is given, in the
// order it was written, and it replays the same failure a browser would give for a fault the test injected.
/**
 * Cache Storage lists entries in the order they were written, and a write to
 * an existing key replaces the entry and makes it the newest. A `Map` keeps
 * the first position on `set`, so the old entry is removed first.
 */
function store(
  cache: Map<string, Response>,
  key: string,
  response: Response,
): void {
  cache.delete(key);
  cache.set(key, response);
}

function openCache(
  stored: Map<string, Map<string, Response>>,
  network: (input: Input) => Promise<Response>,
  faults: { cacheDelete: boolean },
  name: string,
): {
  put(request: Input, response: Response): Promise<void>;
  addAll(requests: Input[]): Promise<void>;
  match(request: Input): Promise<Response | undefined>;
  keys(): Promise<Request[]>;
  delete(request: Input): Promise<boolean>;
} {
  let entries = stored.get(name);
  if (!entries) {
    entries = new Map();
    stored.set(name, entries);
  }
  const cache = entries;
  return {
    // eslint-disable-next-line @typescript-eslint/require-await -- the cache double implements the Promise-returning CacheStorage contract
    async put(request: Input, response: Response) {
      store(cache, pathnameOf(request), response);
    },
    async addAll(requests: Input[]) {
      for (const request of requests) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each result is recorded in order and feeds the next step
        const response = await network(request);
        store(cache, pathnameOf(request), response);
      }
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- the cache double implements the Promise-returning CacheStorage contract
    async match(request: Input) {
      return cache.get(pathnameOf(request))?.clone();
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- the cache double implements the Promise-returning CacheStorage contract
    async keys() {
      return [...cache.keys()].map((key) => new Request(`${ORIGIN}${key}`));
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- the cache double implements the Promise-returning CacheStorage contract
    async delete(request: Input) {
      if (faults.cacheDelete) throw new Error("injected delete failure");
      return cache.delete(pathnameOf(request));
    },
  };
}

export function createCacheStorage(
  stored: Map<string, Map<string, Response>>,
  network: (input: Input) => Promise<Response>,
  faults: { cacheDelete: boolean },
): {
  open: (name: string) => Promise<{
    put(request: Input, response: Response): Promise<void>;
    addAll(requests: Input[]): Promise<void>;
    match(request: Input): Promise<Response | undefined>;
    keys(): Promise<Request[]>;
    delete(request: Input): Promise<boolean>;
  }>;
  keys: () => Promise<string[]>;
  delete: (name: string) => Promise<boolean>;
  match: (request: Input) => Promise<Response | undefined>;
} {
  return {
    // eslint-disable-next-line @typescript-eslint/require-await -- the cache double implements the Promise-returning CacheStorage contract
    open: async (name: string) => openCache(stored, network, faults, name),
    // eslint-disable-next-line @typescript-eslint/require-await -- the cache double implements the Promise-returning CacheStorage contract
    keys: async () => [...stored.keys()],
    // eslint-disable-next-line @typescript-eslint/require-await -- the cache double implements the Promise-returning CacheStorage contract
    delete: async (name: string) => stored.delete(name),
    // eslint-disable-next-line @typescript-eslint/require-await -- the cache double implements the Promise-returning CacheStorage contract
    match: async (request: Input) => {
      const hit = [...stored.values()]
        .map((entries) => entries.get(pathnameOf(request)))
        .find((entry) => entry !== undefined);
      return hit?.clone();
    },
  };
}
