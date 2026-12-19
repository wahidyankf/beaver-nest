// The shipped service worker (`priv/static/service-worker.js`) never puts an
// authenticated response into Cache Storage, and never serves one from it.
// The worker runs from disk against an in-memory worker global
// (`test/support/service_worker.ts`).

import { describe, expect, it, afterEach, beforeEach, vi } from "vitest";
import {
  DIAGRAM_LIMIT,
  chunk,
  chunkPaths,
  diagramChunks,
  fetchChunks,
  fetchInOrder,
  installed,
  settle,
} from "./service_worker_support";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("service worker diagram chunk trim", () => {
  it("keeps the 120 newest chunks and evicts the oldest when the 121st is cached", async () => {
    const worker = await installed();

    await fetchChunks(worker, 0, DIAGRAM_LIMIT + 1);
    await settle();

    expect(diagramChunks(worker)).toEqual(chunkPaths(1, DIAGRAM_LIMIT + 1));
    expect([...worker.caches.keys()]).toEqual(["beaver-nest-shell-v2"]);
  });

  it("holds the cache at 120 chunks across several releases of new chunks", async () => {
    const worker = await installed();

    const fetched = 250;
    await fetchChunks(worker, 0, fetched);
    await settle();

    expect(diagramChunks(worker)).toEqual(
      chunkPaths(fetched - DIAGRAM_LIMIT, fetched),
    );
  });

  it("renews a chunk that is fetched again, so an older chunk is evicted first", async () => {
    const worker = await installed();
    await fetchChunks(worker, 0, DIAGRAM_LIMIT);

    await worker.fetch(chunk(0));
    await fetchChunks(worker, DIAGRAM_LIMIT, DIAGRAM_LIMIT + 1);
    await settle();

    expect(diagramChunks(worker)).toContain(chunk(0));
    expect(diagramChunks(worker)).not.toContain(chunk(1));
    expect(diagramChunks(worker)).toHaveLength(DIAGRAM_LIMIT);
  });
});

describe("service worker diagram chunk trim scope", () => {
  it("never evicts a static file outside the diagrams prefix, even one with a look-alike path", async () => {
    const worker = await installed();
    const others = Array.from(
      { length: 130 },
      (_, index) => `/assets/js/diagrams-legacy-${index}.js`,
    );
    await fetchInOrder(worker, others);

    await fetchChunks(worker, 0, DIAGRAM_LIMIT + 1);
    await settle();

    expect(worker.cachedPathnames()).toEqual(
      expect.arrayContaining([...others, "/assets/js/app.js"]),
    );
    expect(diagramChunks(worker)).toHaveLength(DIAGRAM_LIMIT);
  });

  it("does not count a cross-origin request under the prefix, so it evicts nothing", async () => {
    const worker = await installed();
    await fetchChunks(worker, 0, DIAGRAM_LIMIT);

    expect(
      await worker.fetch("https://cdn.example.test/assets/js/diagrams/x.js"),
    ).toBeNull();
    await settle();

    expect(diagramChunks(worker)).toEqual(chunkPaths(0, DIAGRAM_LIMIT));
  });
});

describe("service worker diagram chunk trim offline and failures", () => {
  it("still draws a chunk kept offline, and answers nothing for one the trim evicted", async () => {
    const worker = await installed();
    await fetchChunks(worker, 0, DIAGRAM_LIMIT + 1);
    await settle();
    worker.online = false;

    const kept = await worker.fetch(chunk(1));

    expect(await kept?.text()).toBe(`static ${chunk(1)}`);
    expect(await worker.fetch(chunk(0))).toBeUndefined();
  });

  it("keeps serving the response when the trim cannot delete an entry", async () => {
    const worker = await installed();
    await fetchChunks(worker, 0, DIAGRAM_LIMIT);
    worker.faults.cacheDelete = true;

    const response = await worker.fetch(chunk(DIAGRAM_LIMIT));
    await settle();

    expect(await response?.text()).toBe(`static ${chunk(DIAGRAM_LIMIT)}`);
    expect(diagramChunks(worker)).toHaveLength(DIAGRAM_LIMIT + 1);
  });
});
