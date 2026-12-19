/// <reference lib="webworker" />
// v2 drops the "/" entry v1 precached: `cache.addAll` sends the session
// cookie, so v1 could hold a signed-in page. Bumping the name is what makes
// `activate` delete that older cache on every device that still has it.

/**
 * Whether a worker scope is a service-worker scope: only that scope has a
 * registration and a set of clients.
 * @param {WorkerGlobalScope} scope
 * @returns {scope is ServiceWorkerGlobalScope}
 */
const isServiceWorkerScope = (scope) =>
  "registration" in scope && "clients" in scope;

/**
 * The worker's own global scope. Classic worker scripts type `self` as the
 * generic worker scope, so the service-worker members are reached through
 * this check.
 * @param {WorkerGlobalScope} scope
 * @returns {ServiceWorkerGlobalScope}
 */
const serviceWorkerScope = (scope) => {
  if (!isServiceWorkerScope(scope)) {
    throw new TypeError("service-worker.js runs only as a service worker");
  }
  return scope;
};

// oxlint-disable-next-line unicorn/prefer-global-this -- a classic worker script reaches its scope as self, and the unit-test harness hands the scope in as the self parameter
const worker = serviceWorkerScope(self);

const CACHE_NAME = "beaver-nest-shell-v2";
// Static files only -- never a page. A page is per-visitor and may be signed
// in, so no navigation response is ever written to Cache Storage.
const APP_SHELL = [
  "/manifest.webmanifest",
  "/assets/css/app.css",
  "/assets/js/app.js",
  "/images/beaver-nest-192.png",
  "/images/beaver-nest-512.png",
];

/**
 * @returns {Promise<void>}
 */
const precacheAppShell = async () => {
  const cache = await caches.open(CACHE_NAME);
  await cache.addAll(APP_SHELL);
  await worker.skipWaiting();
};

/**
 * @returns {Promise<void>}
 */
const deleteOldCaches = async () => {
  const keys = await caches.keys();
  await Promise.all(
    keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
  );
  await worker.clients.claim();
};

worker.addEventListener("install", (event) => {
  event.waitUntil(precacheAppShell());
});

worker.addEventListener("activate", (event) => {
  event.waitUntil(deleteOldCaches());
});

// Diagram chunks have content-hashed names, so every release adds new ones.
// Each is cached as it is used; once more than DIAGRAM_CACHE_LIMIT sit under
// the prefix, the oldest are deleted. Cache Storage lists entries in the order
// they were written, so the first matching keys are the oldest.
const DIAGRAM_PREFIX = "/assets/js/diagrams/";
const DIAGRAM_CACHE_LIMIT = 120;

// Best effort: a failed delete leaves extra entries for a later write to trim,
// and must never change the response that was already sent.
/**
 * @param {Cache} cache
 * @returns {Promise<void>}
 */
const trimDiagramChunks = async (cache) => {
  try {
    const cachedRequests = await cache.keys();
    const keys = cachedRequests.filter((request) =>
      new URL(request.url).pathname.startsWith(DIAGRAM_PREFIX),
    );
    const excess = keys.length - DIAGRAM_CACHE_LIMIT;
    if (excess <= 0) {
      return;
    }
    await Promise.all(
      keys.slice(0, excess).map((request) => cache.delete(request)),
    );
  } catch {
    // Left for the next diagram write to trim again.
  }
};

/**
 * @param {Request} request
 * @param {Response} copy
 * @param {boolean} diagramChunk
 * @returns {Promise<void>}
 */
const writeStaticResponse = async (request, copy, diagramChunk) => {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, copy);
    if (diagramChunk) {
      await trimDiagramChunks(cache);
    }
  } catch {
    // A failed write only means the next load fetches again.
  }
};

// Writes a successful static response to Cache Storage once the reply is
// sent. The write is handed to waitUntil: a write left unawaited can stay
// unfinished once the browser suspends the idle worker.
/**
 * @param {FetchEvent} event
 * @param {URL} url
 * @param {Response} response
 * @returns {void}
 */
const cacheStaticResponse = (event, url, response) => {
  if (!response.ok) {
    return;
  }
  const diagramChunk = url.pathname.startsWith(DIAGRAM_PREFIX);
  const copy = response.clone();
  event.waitUntil(writeStaticResponse(event.request, copy, diagramChunk));
};

/**
 * @param {FetchEvent} event
 * @param {URL} url
 * @returns {Promise<Response>}
 */
const fetchStaticAsset = async (event, url) => {
  try {
    const response = await fetch(event.request);
    cacheStaticResponse(event, url, response);
    return response;
  } catch {
    // A miss resolves undefined, and the browser then fails the request.
    // The cast keeps that runtime path; it only states the type, which
    // respondWith would refuse otherwise, so the line disables that check.
    const cached =
      /** @type {Response} */
      (await caches.match(event.request)); // oxlint-disable-line typescript/no-unsafe-type-assertion -- a cache miss resolves undefined on purpose
    return cached;
  }
};

const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Beaver Nest</title>
    <link rel="stylesheet" href="/assets/css/app.css" />
  </head>
  <body>
    <main>
      <h1>Beaver Nest</h1>
      <p>You are offline. Reconnect to open this page.</p>
    </main>
  </body>
</html>`;

/**
 * @returns {Response}
 */
const offlinePage = () =>
  new Response(OFFLINE_PAGE, {
    headers: { "content-type": "text/html; charset=utf-8" },
    status: 503,
  });

/**
 * @param {Request} request
 * @returns {Promise<Response>}
 */
const fetchPageOrOffline = async (request) => {
  try {
    return await fetch(request);
  } catch {
    return offlinePage();
  }
};

worker.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") {
    return;
  }

  // Only true static build assets of this origin are ever written to or read
  // from Cache Storage (Family Chat plan requirement: authenticated GraphQL/page
  // responses must never be cached). A third-party image with a static-looking
  // path is never answered here either (ADR 003, Decision 3).
  // `assets/test/unit/service_worker.test.ts` runs this file to prove it.
  const url = new URL(event.request.url);
  const sameOrigin = url.origin === worker.location.origin;
  const cacheable =
    sameOrigin &&
    (url.pathname.startsWith("/assets/") ||
      url.pathname.startsWith("/images/"));

  if (cacheable) {
    event.respondWith(fetchStaticAsset(event, url));
    return;
  }

  // Every other request -- every authenticated page and every GraphQL
  // response included -- always goes straight to the network, never cached
  // and never served from cache. A failed top-level navigation while
  // offline gets a page built here rather than a bare browser error; it
  // carries nothing about the visitor, and is never stored.
  if (sameOrigin && event.request.mode === "navigate") {
    event.respondWith(fetchPageOrOffline(event.request));
  }
});

// The one room this plan seeds; tech-doc 004 fixes both the payload's `url`
// and the generic fallback notification to this exact same-origin path.
const ROOM_PATH = "/family-chat/ruang-keluarga";

const GENERIC_NOTIFICATION_PAYLOAD = {
  body: "",
  tag: "family-chat-message",
  title: "New family message",
  url: ROOM_PATH,
};

// Literal copy of `assets/js/family_chat/push.js`'s `resolveNotificationPayload`
// -- this classic, unbundled worker script (registered without
// `{type: "module"}`) cannot `import` that ES module, so it keeps its own
// copy of the same bounded-parse rule rather than importing it. Keep both
// copies in sync when either changes.
/**
 * @param {unknown} rawData
 * @returns {{ body: string, tag: string, title: string, url: string }}
 */
const resolveNotificationPayload = (rawData) => {
  if (
    rawData !== null &&
    typeof rawData === "object" &&
    "type" in rawData &&
    rawData.type === "family-chat-message" &&
    "title" in rawData &&
    typeof rawData.title === "string" &&
    "body" in rawData &&
    typeof rawData.body === "string" &&
    "tag" in rawData &&
    typeof rawData.tag === "string" &&
    "url" in rawData &&
    rawData.url === ROOM_PATH
  ) {
    return {
      body: rawData.body,
      tag: rawData.tag,
      title: rawData.title,
      url: rawData.url,
    };
  }

  return GENERIC_NOTIFICATION_PAYLOAD;
};

// Literal copy of `assets/js/family_chat/push.js`'s
// `resolveNotificationClickTarget` -- same import boundary as above. Never
// trusts arbitrary stored notification data as a navigation target.
/**
 * @param {unknown} rawData
 * @returns {string}
 */
const resolveNotificationClickTarget = (rawData) => {
  if (
    rawData !== null &&
    typeof rawData === "object" &&
    "url" in rawData &&
    rawData.url === ROOM_PATH
  ) {
    return rawData.url;
  }

  return ROOM_PATH;
};

/**
 * The push payload as JSON, or null when there is none or it is not JSON.
 * @param {PushMessageData | null} data
 * @returns {unknown}
 */
const readPushData = (data) => {
  try {
    return data ? data.json() : null;
  } catch {
    return null;
  }
};

// A bounded JSON object is parsed defensively -- `event.data.json()` itself
// throws on non-JSON bytes, and `resolveNotificationPayload` rejects
// anything that is not exactly the expected shape -- so invalid or missing
// push data always displays the generic same-room notification rather than
// unvalidated content or a thrown error (tech-doc 004).
worker.addEventListener("push", (event) => {
  const payload = resolveNotificationPayload(readPushData(event.data));

  event.waitUntil(
    worker.registration.showNotification(payload.title, {
      body: payload.body,
      data: { url: payload.url },
      tag: payload.tag,
    }),
  );
});

/**
 * @param {string} targetUrl
 * @returns {Promise<WindowClient | null | undefined>}
 */
const focusOrOpenRoom = async (targetUrl) => {
  const clientList = await worker.clients.matchAll({
    includeUncontrolled: true,
    type: "window",
  });
  for (const client of clientList) {
    if (new URL(client.url).pathname === targetUrl) {
      return "focus" in client ? client.focus() : undefined;
    }
  }

  const focusable = clientList.find((client) => "focus" in client);
  if (focusable !== undefined) {
    await focusable.focus();
    return "navigate" in focusable ? focusable.navigate(targetUrl) : undefined;
  }

  return "openWindow" in worker.clients
    ? worker.clients.openWindow(targetUrl)
    : undefined;
};

// Accepts only the one same-origin fixed room path (never arbitrary stored
// data), closes the notification, and focuses an existing Bnest client when
// one is already open on that path, focuses-then-navigates an existing
// client on a different path, or opens a new client only when none exists
// (tech-doc 004).
worker.addEventListener("notificationclick", (event) => {
  /** @type {unknown} */
  const notificationData = event.notification.data;
  const targetUrl = resolveNotificationClickTarget(notificationData);
  event.notification.close();

  event.waitUntil(focusOrOpenRoom(targetUrl));
});
