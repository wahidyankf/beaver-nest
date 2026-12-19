import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

// The browser's own outbox database, read from outside the room the way
// the room itself reads it, and the namespace a member's rows live under.
// Split from `family-chat-delivery.ts`, which drives and observes sends.

const OUTBOX_DATABASE = "bnest-family-chat-outbox";
const OUTBOX_STORE = "queuedMessages";
const ROOM_SLUG = "ruang-keluarga";

export interface StoredRow {
  readonly namespace: string;
  readonly clientMessageId: string;
  readonly body: string;
  readonly replyToMessageId?: string;
  readonly status: string;
  readonly createdAt: number;
}

// The fields the room writes for every queued message (`persistence_indexeddb.js`, `PersistedRow`).
function isStoredRow(value: unknown): value is StoredRow {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const isText = (key: string): boolean =>
    typeof Reflect.get(value, key) === "string";
  const replyTo: unknown = Reflect.get(value, "replyToMessageId");
  return (
    isText("namespace") &&
    isText("clientMessageId") &&
    isText("body") &&
    isText("status") &&
    typeof Reflect.get(value, "createdAt") === "number" &&
    (replyTo === undefined || typeof replyTo === "string")
  );
}

export async function currentUserId(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      document.querySelector<HTMLElement>('[data-role="family-chat-room"]')
        ?.dataset["currentUserId"] ?? "",
  );
}

export function roomNamespace(userId: string): string {
  return `${userId}:${ROOM_SLUG}`;
}

/**
 * Every row in the browser's own outbox database, read the way the room
 * reads it. An absent database is reported as empty rather than created:
 * opening one that does not exist would make an empty version-1 database
 * without the room's store, which the room would then never upgrade.
 *
 * @param {Page} page - The page whose outbox is read.
 * @returns {Promise<StoredRow[]>} Every stored outbox row.
 */
export async function storedOutboxRows(page: Page): Promise<StoredRow[]> {
  const rows: unknown[] = await page.evaluate(
    async ({ name, store }: Readonly<{ name: string; store: string }>) => {
      const known = await indexedDB.databases();
      if (
        !known.some(
          (database: Readonly<IDBDatabaseInfo>) => database.name === name,
        )
      ) {
        return [];
      }
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.addEventListener("success", () => {
          resolve(request.result);
        });
        request.addEventListener("error", () => {
          reject(request.error ?? new Error(`${name} did not open`));
        });
      });
      try {
        if (!database.objectStoreNames.contains(store)) {
          return [];
        }
        return await new Promise<unknown[]>((resolve, reject) => {
          const request = database
            .transaction(store, "readonly")
            .objectStore(store)
            .getAll();
          request.addEventListener("success", () => {
            resolve(request.result);
          });
          request.addEventListener("error", () => {
            reject(request.error ?? new Error(`${store} could not be read`));
          });
        });
      } finally {
        database.close();
      }
    },
    { name: OUTBOX_DATABASE, store: OUTBOX_STORE },
  );
  return rows.map((row) => {
    if (!isStoredRow(row)) {
      throw new Error("the outbox holds a row of an unknown shape");
    }
    return row;
  });
}

export async function storedRowFor(
  page: Page,
  body: string,
): Promise<StoredRow | undefined> {
  const rows = await storedOutboxRows(page);
  return rows.find((row: StoredRow) => row.body === body);
}

/**
 * Waits until the room has written `body` through to IndexedDB.
 *
 * @param {Page} page - The page whose outbox is read.
 * @param {string} body - The body of the queued message.
 * @returns {Promise<StoredRow>} The row that holds it.
 */
export async function expectStored(
  page: Page,
  body: string,
): Promise<StoredRow> {
  await expect
    .poll(async () => (await storedRowFor(page, body)) !== undefined, {
      timeout: 10_000,
    })
    .toBe(true);
  const row = await storedRowFor(page, body);
  if (!row) {
    throw new Error(`no stored row for ${body}`);
  }
  return row;
}

/**
 * Waits until the page is controlled by the service worker.
 *
 * @param {Page} page - The page under test.
 */
export async function expectServiceWorkerControl(page: Page): Promise<void> {
  await page.evaluate(async () => navigator.serviceWorker.ready);
  await expect
    .poll(async () =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true);
}
