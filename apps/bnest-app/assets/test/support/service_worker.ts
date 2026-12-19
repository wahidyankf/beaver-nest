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
import { ORIGIN, isRequestLike, pathnameOf } from "./service_worker_request";
import type { EventRequest, Input } from "./service_worker_request";

export { ORIGIN } from "./service_worker_request";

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
    init?: Readonly<{ method?: string; mode?: RequestMode }>,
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
 * @param {string} pathname - The requested path.
 * @param {RequestCredentials} credentials - The request's credentials mode.
 * @returns {Response} The fixture response.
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
    { headers: { "content-type": "text/html" }, status: 200 },
  );
}

/**
 * Evaluates the shipped worker once. `seed` is Cache Storage as an earlier
 * worker version left it on the device.
 */
/**
 * The worker's network call: records the request, then answers from the fixture server or fails offline.
 * @param {WorkerHarness} harness - The worker harness.
 * @param {Input} input - The request.
 * @returns {Promise<Response>} The response.
 */
async function workerNetwork(
  harness: WorkerHarness,
  input: Input,
): Promise<Response> {
  const credentials = isRequestLike(input) ? input.credentials : "same-origin";
  const pathname = pathnameOf(input);
  harness.network.push({ credentials, pathname });
  if (!harness.online) {
    throw new TypeError("Failed to fetch");
  }
  return serverResponse(pathname, credentials);
}

function runWorkerScript(
  self: object,
  stored: Map<string, Map<string, Response>>,
  network: (input: Input) => Promise<Response>,
  faults: Readonly<{ cacheDelete: boolean }>,
): void {
  const source = readFileSync(WORKER_PATH, "utf8");
  // A classic worker script reads these as globals; handing them in as
  // parameters is the same thing without touching this process's own.
  // oxlint-disable-next-line typescript/no-implied-eval -- a classic worker script runs as a function body; the browser evaluates it the same way
  const workerBody = new Function( // oxlint-disable-line eslint/no-new-func -- a classic worker script runs as a function body; the browser evaluates it the same way
    "self",
    "caches",
    "fetch",
    "Request",
    "Response",
    source,
  );
  // Reflect.apply calls the untyped function body through a typed signature.
  Reflect.apply(workerBody, undefined, [
    self,
    createCacheStorage(stored, network, faults),
    network,
    Request,
    Response,
  ]);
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
  lifetimes: Readonly<{
    reset: () => void;
    keep: (promise: Promise<unknown>) => number;
    settled: () => Promise<unknown>;
  }>,
  pathname: string,
  init: Readonly<{ method?: string; mode?: RequestMode }> = {},
): Promise<Response | null> {
  // A plain object rather than a `Request`: Node refuses the "navigate"
  // mode a browser reports for a page load.
  // `pathname` may also be an absolute URL, which is how a cross-origin request is modelled.
  const eventRequest: EventRequest = {
    credentials: "include",
    method: init.method ?? "GET",
    mode: init.mode ?? "cors",
    url: new URL(pathname, ORIGIN).href,
  };
  const answer: { current: Promise<Response> | null } = { current: null };
  lifetimes.reset();
  const respondWith = (response: Promise<Response>): void => {
    answer.current = response;
  };
  const waitUntil = (promise: Promise<unknown>): number =>
    lifetimes.keep(promise);
  for (const listener of listeners.get("fetch") ?? []) {
    listener({ request: eventRequest, respondWith, waitUntil });
  }
  const response =
    answer.current === null ? null : await Promise.resolve(answer.current);
  // A browser keeps the worker running until these settle. The harness waits for them too, so a test reads
  // Cache Storage only after the worker's writes are done.
  await lifetimes.settled();
  return response;
}

export function loadServiceWorker(
  seed: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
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
    faults,
    network: asDouble<NetworkRequest[]>([]),
    online: true,
  });

  const network = async (input: Input): Promise<Response> =>
    workerNetwork(harness, input);

  const self = {
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    clients: {
      claim: async (): Promise<void> => {
        // The harness has no open page for the worker to claim.
      },
    },
    location: new URL(`${ORIGIN}/service-worker.js`),
    registration: {
      showNotification: async (): Promise<void> => {
        // The harness shows no notification; no test reads one.
      },
    },
    skipWaiting: async (): Promise<void> => {
      // The harness has no waiting worker to replace.
    },
  };

  runWorkerScript(self, stored, network, faults);

  // The promises the worker's last fetch handler passed to waitUntil; a new fetch starts a new list.
  let kept: Promise<unknown>[] = [];
  const lifetimes = {
    keep: (promise: Promise<unknown>): number => kept.push(promise),
    reset: (): void => {
      kept = [];
    },
    settled: async (): Promise<unknown> => Promise.allSettled(kept),
  };

  harness.install = async () => dispatchLifecycle(listeners, "install");
  harness.activate = async () => dispatchLifecycle(listeners, "activate");
  harness.fetch = async (pathname, init) =>
    fetchThroughWorker(listeners, lifetimes, pathname, init);
  harness.fetchLifetimeCount = () => kept.length;
  harness.cachedPathnames = (): string[] => {
    const pathnames: string[] = [];
    for (const entries of stored.values()) {
      pathnames.push(...entries.keys());
    }
    return pathnames;
  };
  return harness;
}
