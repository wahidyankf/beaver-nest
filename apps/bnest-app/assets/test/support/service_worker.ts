import { fileURLToPath } from "node:url";
// Runs the shipped `priv/static/service-worker.js` -- the real file, read
// from disk and evaluated as the classic worker script it is -- against an
// in-memory worker global: a Cache Storage that keeps every response it is
// given, and a network double that records each request it is asked for.
//
// There is no browser here, so nothing about registration or scope is
// proven; what is proven is what the worker's own handlers decide to write
// to, and read back from, Cache Storage. A test drives it the way a browser
// would: `install`, then `activate`, then `fetch` events.

import { readFileSync } from "node:fs";
import path from "node:path";
import { asDouble } from "./boundary";
import { createCacheStorage } from "./service_worker_cache";
import {
  ORIGIN,
  isRequestLike,
  pathnameOf,
  type EventRequest,
  type Input,
} from "./service_worker_request";

export { ORIGIN };

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.resolve(
  here,
  "../../../priv/static/service-worker.js",
);

/** Markup only a signed-in page carries; a cached copy of it is the leak. */
export const AUTHENTICATED_MARKER = "data-current-user-id";

type Listener = (event: unknown) => void;

export interface NetworkRequest {
  pathname: string;
  credentials: RequestCredentials;
}

export interface WorkerHarness {
  /** Cache name -> pathname -> stored response. */
  caches: Map<string, Map<string, Response>>;
  network: NetworkRequest[];
  online: boolean;
  /** Set a flag to make the matching Cache Storage call reject, as a full disk would. */
  faults: { cacheDelete: boolean };
  install: () => Promise<void>;
  activate: () => Promise<void>;
  /** The worker's answer, or `null` when it left the request to the browser. */
  fetch: (
    pathname: string,
    init?: { method?: string; mode?: RequestMode },
  ) => Promise<Response | null>;
  cachedPathnames: () => string[];
  /** How many `waitUntil` promises the last fetch event extended the worker's lifetime with. */
  fetchLifetimeCount: () => number;
}

/** What a fetch event carries: the parts of a `Request` the worker reads. */

/**
 * What the server answers: a signed-in page for any navigation (the session
 * cookie rides along unless the request omits credentials), and a plain
 * static body for everything else.
 */
function serverResponse(
  pathname: string,
  credentials: RequestCredentials,
): Response {
  if (pathname.startsWith("/assets/") || pathname.startsWith("/images/")) {
    return new Response(`static ${pathname}`, { status: 200 });
  }
  if (pathname === "/manifest.webmanifest") {
    return new Response("{}", { status: 200 });
  }
  const signedIn = credentials !== "omit";
  return new Response(
    signedIn
      ? `<main ${AUTHENTICATED_MARKER}="test-user-sw">Signed in</main>`
      : "<main>Beaver Nest</main>",
    { status: 200, headers: { "content-type": "text/html" } },
  );
}

/**
 * Evaluates the shipped worker once. `seed` is Cache Storage as an earlier
 * worker version left it on the device.
 */
/** The worker's network call: records the request, then answers from the fixture server or fails offline. */
// eslint-disable-next-line @typescript-eslint/require-await -- the cache double implements the Promise-returning CacheStorage contract
async function workerNetwork(
  harness: WorkerHarness,
  input: Input,
): Promise<Response> {
  const credentials = isRequestLike(input) ? input.credentials : "same-origin";
  const pathname = pathnameOf(input);
  harness.network.push({ pathname, credentials });
  if (!harness.online) throw new TypeError("Failed to fetch");
  return serverResponse(pathname, credentials);
}

function runWorkerScript(
  self: object,
  stored: Map<string, Map<string, Response>>,
  network: (input: Input) => Promise<Response>,
  faults: { cacheDelete: boolean },
): void {
  const source = readFileSync(WORKER_PATH, "utf8");
  // A classic worker script reads these as globals; handing them in as
  // parameters is the same thing without touching this process's own.
  /* eslint-disable @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call -- a classic worker script runs as a function body; the browser evaluates it the same way */
  // oxlint-disable-next-line no-new-func
  new Function("self", "caches", "fetch", "Request", "Response", source)(
    self,
    createCacheStorage(stored, network, faults),
    network,
    Request,
    Response,
  );
  /* eslint-enable @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call */
}

async function dispatchLifecycle(
  listeners: Map<string, Listener[]>,
  type: string,
): Promise<void> {
  const pending: Promise<unknown>[] = [];
  for (const listener of listeners.get(type) ?? []) {
    listener({
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    });
  }
  await Promise.all(pending);
}

async function fetchThroughWorker(
  listeners: Map<string, Listener[]>,
  lifetimes: { current: Promise<unknown>[] },
  pathname: string,
  init: { method?: string; mode?: RequestMode } = {},
): Promise<Response | null> {
  // A plain object rather than a `Request`: Node refuses the "navigate"
  // mode a browser reports for a page load.
  // `pathname` may also be an absolute URL, which is how a cross-origin request is modelled.
  const eventRequest: EventRequest = {
    url: new URL(pathname, ORIGIN).href,
    method: init.method ?? "GET",
    mode: init.mode ?? "cors",
    credentials: "include",
  };
  let answer: Promise<Response> | null = null;
  lifetimes.current = [];
  const respondWith = (response: Promise<Response>): void => {
    answer = response;
  };
  const waitUntil = (promise: Promise<unknown>): number =>
    lifetimes.current.push(promise);
  for (const listener of listeners.get("fetch") ?? []) {
    listener({ request: eventRequest, respondWith, waitUntil });
  }
  const response = answer === null ? null : await Promise.resolve(answer);
  // A browser keeps the worker running until these settle. The harness waits for them too, so a test reads
  // Cache Storage only after the worker's writes are done.
  await Promise.allSettled(lifetimes.current);
  return response;
}

export function loadServiceWorker(
  seed: Record<string, Record<string, string>> = {},
): WorkerHarness {
  const listeners = new Map<string, Listener[]>();
  const stored = new Map<string, Map<string, Response>>();
  for (const [name, entries] of Object.entries(seed)) {
    stored.set(
      name,
      new Map(
        Object.entries(entries).map(([key, body]) => [key, new Response(body)]),
      ),
    );
  }

  const faults = { cacheDelete: false };
  const harness = asDouble<WorkerHarness>({
    caches: stored,
    network: asDouble<NetworkRequest[]>([]),
    online: true,
    faults,
  });

  const network = (input: Input): Promise<Response> =>
    workerNetwork(harness, input);

  const self = {
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    registration: { showNotification: async () => {} },
    location: new URL(`${ORIGIN}/service-worker.js`),
  };

  runWorkerScript(self, stored, network, faults);

  const lifetimes: { current: Promise<unknown>[] } = { current: [] };

  harness.install = () => dispatchLifecycle(listeners, "install");
  harness.activate = () => dispatchLifecycle(listeners, "activate");
  harness.fetch = (pathname, init) =>
    fetchThroughWorker(listeners, lifetimes, pathname, init);
  harness.fetchLifetimeCount = () => lifetimes.current.length;
  harness.cachedPathnames = () =>
    [...stored.values()].flatMap((entries) => Array.from(entries.keys()));
  return harness;
}
