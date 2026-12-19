// The shipped service worker (`priv/static/service-worker.js`) never puts an
// authenticated response into Cache Storage, and never serves one from it.
// The worker runs from disk against an in-memory worker global
// (`test/support/service_worker.ts`).

import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
// oxlint-disable-next-line no-restricted-imports -- loads the shipped service worker source: the scenario asserts on that shipped source, and the spec corpus names unit as its proof
import {
  AUTHENTICATED_MARKER,
  ORIGIN,
  loadServiceWorker,
} from "../support/service_worker";
import { installed, isStaticPath } from "./service_worker_support";

/**
 * The body of a response, or an empty string when there is no response.
 *
 * @param {Response | null | undefined} response - The response, if there is one.
 * @returns {Promise<string>} The response body, or an empty string.
 */
async function textOrEmpty(
  response: Response | null | undefined,
): Promise<string> {
  return (await response?.text()) ?? "";
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("service worker install", () => {
  it("precaches only static files, never a page", async () => {
    const worker = await installed();

    expect(worker.cachedPathnames().length).toBeGreaterThan(0);
    expect(worker.cachedPathnames().filter((p) => !isStaticPath(p))).toEqual(
      [],
    );
  });

  // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The service worker precaches the shell and drops the old cache
  it("precaches the shell under beaver-nest-shell-v2 and drops the old cache", async () => {
    const worker = loadServiceWorker({
      "beaver-nest-shell-v1": {
        "/": `<main ${AUTHENTICATED_MARKER}="test-user-sw">Signed in</main>`,
      },
    });
    await worker.install();

    expect([...worker.caches.keys()]).toContain("beaver-nest-shell-v2");

    await worker.activate();

    expect([...worker.caches.keys()]).toEqual(["beaver-nest-shell-v2"]);
    expect(worker.cachedPathnames().toSorted()).toEqual(
      [
        "/assets/css/app.css",
        "/assets/js/app.js",
        "/images/beaver-nest-192.png",
        "/images/beaver-nest-512.png",
        "/manifest.webmanifest",
      ].toSorted(),
    );
    expect(worker.cachedPathnames()).not.toContain("/");
  });

  it("removes a cache an earlier version left holding the signed-in home page", async () => {
    const worker = loadServiceWorker({
      "beaver-nest-shell-v1": {
        "/": `<main ${AUTHENTICATED_MARKER}="test-user-sw">Signed in</main>`,
      },
    });
    await worker.install();
    await worker.activate();

    expect(worker.caches.has("beaver-nest-shell-v1")).toBe(false);
    expect(worker.cachedPathnames()).not.toContain("/");
  });
});

describe("service worker fetch", () => {
  it("answers an online navigation from the network and caches nothing", async () => {
    const worker = await installed();
    const before = worker.cachedPathnames();

    const response = await worker.fetch("/family-chat/ruang-keluarga", {
      mode: "navigate",
    });

    expect(await response?.text()).toContain(AUTHENTICATED_MARKER);
    expect(worker.cachedPathnames()).toEqual(before);
  });

  it("answers an offline navigation with a page that holds no signed-in content", async () => {
    const worker = await installed();
    worker.online = false;

    const response = await worker.fetch("/family-chat/ruang-keluarga", {
      mode: "navigate",
    });

    expect(response).not.toBeNull();
    const body = await textOrEmpty(response);
    expect(body).toContain("offline");
    expect(body).not.toContain(AUTHENTICATED_MARKER);
    expect(worker.cachedPathnames().filter((p) => !isStaticPath(p))).toEqual(
      [],
    );
  });

  it("caches a static asset it fetched and serves it back offline", async () => {
    const worker = await installed();
    await worker.fetch("/assets/js/chunk-1.js");
    worker.online = false;

    const response = await worker.fetch("/assets/js/chunk-1.js");

    expect(await response?.text()).toBe("static /assets/js/chunk-1.js");
  });

  it("leaves GraphQL and every non-GET request to the network", async () => {
    const worker = await installed();

    expect(await worker.fetch("/api/graphql", { method: "POST" })).toBeNull();
    expect(await worker.fetch("/api/graphql")).toBeNull();
    expect(worker.cachedPathnames().filter((p) => !isStaticPath(p))).toEqual(
      [],
    );
  });
});

describe("service worker fetch lifetime", () => {
  // A write the worker starts after answering is not kept alive by the browser unless the worker hands it to
  // waitUntil; an unawaited write in a suspended worker never completes (ADR 004, Decision 4).
  it("keeps the worker alive until a static file it fetched is written", async () => {
    const worker = await installed();

    await worker.fetch("/assets/js/diagrams/chunks/chunk-9.js");

    expect(worker.fetchLifetimeCount()).toBe(1);
  });

  it("extends no lifetime for a request it does not cache", async () => {
    const worker = await installed();

    await worker.fetch("/api/graphql");

    expect(worker.fetchLifetimeCount()).toBe(0);
  });
});

describe("service worker cross-origin fetch", () => {
  it("leaves a cross-origin request to the network even when its path looks static", async () => {
    const worker = await installed();
    const before = worker.cachedPathnames();

    // Third-party image hosts may use /images/ or /assets/ paths; the worker
    // must not answer them, nor write them to Cache Storage.
    expect(
      await worker.fetch("https://cdn.example.test/images/x.png"),
    ).toBeNull();
    expect(
      await worker.fetch("https://cdn.example.test/assets/x.png"),
    ).toBeNull();
    expect(worker.cachedPathnames()).toEqual(before);
  });

  it("leaves a cross-origin page navigation to the browser, with no offline fallback", async () => {
    const worker = await installed();
    worker.online = false;

    expect(
      await worker.fetch("https://cdn.example.test/family-chat/x", {
        mode: "navigate",
      }),
    ).toBeNull();
  });

  it("still answers and caches a same-origin static request given as an absolute URL", async () => {
    const worker = await installed();

    await worker.fetch(`${ORIGIN}/images/x.png`);
    worker.online = false;

    const response = await worker.fetch(`${ORIGIN}/images/x.png`);

    expect(await response?.text()).toBe("static /images/x.png");
  });
});
