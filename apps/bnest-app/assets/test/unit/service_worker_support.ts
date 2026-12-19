import { vi } from "vitest";
// oxlint-disable-next-line no-restricted-imports -- loads the shipped service worker source: the scenario asserts on that shipped source, and the spec corpus names unit as its proof
import { loadServiceWorker } from "../support/service_worker";
import type { WorkerHarness } from "../support/service_worker";

export function isStaticPath(pathname: string): boolean {
  return (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/images/") ||
    pathname === "/manifest.webmanifest"
  );
}

export async function installed(): Promise<WorkerHarness> {
  const worker = loadServiceWorker();
  await worker.install();
  await worker.activate();
  return worker;
}

const DIAGRAMS = "/assets/js/diagrams/";

export const DIAGRAM_LIMIT = 120;

/**
 * A content-hashed chunk name, as a release writes them.
 *
 * @param {number} index - The chunk number.
 * @returns {string} The chunk file name.
 */
export function chunk(index: number): string {
  return `${DIAGRAMS}chunks/chunk-${index}.js`;
}

export function chunkPaths(from: number, to: number): string[] {
  return Array.from({ length: to - from }, (_, offset) => chunk(from + offset));
}

/**
 * Each fetch finishes before the next starts, so Cache Storage sees them in order.
 *
 * @param {WorkerHarness} worker - The service worker under test.
 * @param {string[]} paths - The paths to fetch, in order.
 */
export async function fetchInOrder(
  worker: WorkerHarness,
  paths: readonly string[],
): Promise<void> {
  for (const path of paths) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each result is recorded in order and feeds the next step
    await worker.fetch(path);
  }
}

export async function fetchChunks(
  worker: WorkerHarness,
  from: number,
  to: number,
): Promise<void> {
  await fetchInOrder(worker, chunkPaths(from, to));
}

export function diagramChunks(worker: WorkerHarness): string[] {
  return worker.cachedPathnames().filter((p) => p.startsWith(DIAGRAMS));
}

/** Lets the worker's background `put` and trim settle before asserting. */
export async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}
