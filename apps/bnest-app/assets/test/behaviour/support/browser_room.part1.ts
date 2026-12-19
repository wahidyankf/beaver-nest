import { fromJson } from "../../support/boundary";
import { fileURLToPath } from "node:url";
// The browser the frontend Gherkin scenarios of
// specs/apps/bnest/app-fe/behaviours/family_chat.feature run in.
//
// A scenario opens the production room exactly the way `app.js` does: the
// shipped `room.html.heex` shell is rendered into a happy-dom page, a fresh
// copy of `js/family_chat.js` is imported (`vi.resetModules`, so nothing a
// previous page load kept in module state survives -- a reload here is a
// reload), and `initRoomFromDocument` boots it. What a scenario cannot hand
// a browser, it hands the room as the collaborators `initRoom` already takes
// as parameters, each one a stand-in for something outside the browser tab:
//
// - `request` and `connectSocket` reach `graphql_server.ts`, an in-process
//   server that answers with the server's own contracts;
// - `persistence` and `readStorage` are this device's IndexedDB and
//   localStorage, which outlive every page load;
// - `clock` is the page's timers, advanced only when a scenario says time
//   passes.
//
// Everything else is the browser's, modelled here rather than in the room:
// layout (a fixed row height and history viewport, so scroll positions and
// "is it on screen" are arithmetic), the default actions of key and pointer
// input (Tab moves focus, Enter in a textarea inserts a newline, a press on
// a button focuses it unless the press was cancelled), the network going
// away, and a tab being backgrounded.
//
// Several pages can be open at once (two members, or one member's room and
// home page), but only one is the active tab: production modules read the
// ambient `window`/`document`, so the active page's are installed on
// `globalThis`. A page that is not active is frozen -- whatever reaches it
// (a socket push, a request's answer) waits until it is activated again --
// which is also what keeps one page's rendering out of another's document.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Window } from "happy-dom";
import type { findElements } from "../../../js/family_chat/elements.js";
import type { FakeClock } from "../../support/fake_clock";
import type {
  FakeSocket,
  GraphqlServer,
  Member,
} from "../../support/graphql_server";
import type { WorkerHarness } from "../../support/service_worker";

export type FamilyChatElements = ReturnType<typeof findElements>;

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
export const here = path.dirname(fileURLToPath(import.meta.url));

export const ASSETS = path.resolve(here, "../../..");

export const ROOM_SLUG = "ruang-keluarga";

// A message whose text contains a declared marker is drawn this tall. Cleared with the scenario's other declarations.
export const declaredRowHeights = new Map<string, number>();

/**
 * Scroll regions a scenario declares (happy-dom has no layout). A `wide` region measures wider than its box, so a
 * browser would make it a tab stop; a `fits` region measures exactly its box. A selector no scenario declares measures
 * nothing, as before. Set before the page opens, because the room's first render reads the measurements.
 */
export type ScrollRegionState = "wide" | "fits";

export const declaredScrollRegions = new Map<string, ScrollRegionState>();

// The production renderer's `bodyHtml` for each Markdown body the formatted-message scenarios use, recorded by
// the renderer itself (`apps/bnest-app/test/integration/bnest_app_web/family_chat_rendered_bodies_test.exs`
// keeps this file equal to the current renderer). The stub answers a body it holds with this markup, as the
// server does; a body it does not hold has no `bodyHtml`, and the room shows it as text.
const RENDERED_BODIES = path.resolve(
  ASSETS,
  "test/support/family_chat_rendered_bodies.json",
);

export const RENDERED_BODY_HTML = fromJson<Record<string, string>>(
  readFileSync(RENDERED_BODIES, "utf8"),
);

// --- Device ------------------------------------------------------------------
export interface PersistedRow extends Readonly<Record<string, unknown>> {
  readonly namespace: string;
  readonly clientMessageId: string;
}

interface DevicePersistenceShape {
  rows: Map<string, PersistedRow>;
  rowsFor: (namespace: string) => PersistedRow[];
  seed: (namespace: string, row: Readonly<Record<string, unknown>>) => void;
  loadAll: (
    namespace: string,
  ) => Promise<
    { timerHandle: undefined; namespace: string; clientMessageId: string }[]
  >;
  save: (namespace: string, message: Readonly<Record<string, unknown>>) => void;
  remove: (namespace: string, clientMessageId: string) => void;
  clear: (namespace: string) => void;
  clearUser: (userId: string) => Promise<void>;
}

const keyOf = (namespace: string, clientMessageId: string): string =>
  `${namespace}::${clientMessageId}`;

/**
 * The device's IndexedDB outbox store, holding rows in the shape
 * `persistence_indexeddb.js` writes them (`toRow`: no timer handle, no
 * `replyToMessageId` key unless there is a target), for every user who has
 * used this device.
 */
/**
 * A stored row as loaded back: the timer it was saved with belongs to the page that saved it.
 * @param {PersistedRow} row - The stored row.
 * @returns {PersistedRow &} The row without a timer handle.
 */
function withoutTimer(
  row: PersistedRow,
): PersistedRow & { timerHandle: undefined } {
  return { ...row, timerHandle: undefined };
}

export function createDevicePersistence(): DevicePersistenceShape {
  const rows = new Map<string, PersistedRow>();
  return {
    clear(namespace: string): void {
      for (const [key, row] of rows) {
        if (row.namespace === namespace) {
          rows.delete(key);
        }
      }
    },
    async clearUser(userId: string): Promise<void> {
      await Promise.resolve();
      for (const [key, row] of rows) {
        if (row.namespace.startsWith(`${userId}:`)) {
          rows.delete(key);
        }
      }
    },
    async loadAll(namespace: string) {
      await Promise.resolve();
      return [...rows.values()]
        .filter((row) => row.namespace === namespace)
        .map((row) => withoutTimer(row));
    },
    remove(namespace: string, clientMessageId: string): void {
      rows.delete(keyOf(namespace, clientMessageId));
    },
    rows,
    rowsFor: (namespace: string): PersistedRow[] =>
      [...rows.values()].filter((row) => row.namespace === namespace),
    save(namespace: string, message: Readonly<Record<string, unknown>>): void {
      const { timerHandle: _timer, ...row } = message;
      const stored = fromJson<PersistedRow>(
        JSON.stringify({ ...row, namespace }),
      );
      rows.set(keyOf(namespace, stored.clientMessageId), stored);
    },
    /**
     * What a tab closed earlier left behind.
     * @param {string} namespace - The outbox namespace.
     * @param {Readonly<Record<string, unknown>>} row - The stored row.
     */
    seed(namespace: string, row: Readonly<Record<string, unknown>>): void {
      const stored = fromJson<PersistedRow>(
        JSON.stringify({ ...row, namespace }),
      );
      rows.set(keyOf(namespace, stored.clientMessageId), stored);
    },
  };
}

export type DevicePersistence = ReturnType<typeof createDevicePersistence>;

export type DevicePushState =
  | "unsupported"
  | "requires installation"
  | "available, not yet decided"
  | "permission denied"
  | "subscription active";

export interface Viewport {
  width: number;
  height: number;
  deviceScaleFactor: number;
}

export interface Device {
  persistence: DevicePersistence;
  readStorage: Map<string, string>;
  clipboard: { writes: string[]; refuse: boolean };
  push: DevicePushState;
  /** Browser-side push unsubscribes, as `attemptPushDisable` makes them. */
  pushUnsubscribes: number;
  reducedMotion: boolean;
  viewport: Viewport;
  online: boolean;
  serviceWorker: WorkerHarness | null;
  /** Wall-clock time on this device, carried from one page load to the next. */
  now: number;
}

// --- Pages -------------------------------------------------------------------
/** Which bundle a page runs: this revision's own, or the frozen previous bundle that sends the earlier documents. */
export type Bundle = "current" | "previous";

/**
 * One GraphQL document a previous-bundle page put on the wire: its channel, its operation, and the text the double
 * received for it.
 */
export interface SentDocument {
  channel: "http" | "socket";
  operation: string;
  wire: string;
}

export interface Page {
  id: number;
  kind: "room" | "home";
  member: Member;
  device: Device;
  window: Window;
  document: Document;
  clock: FakeClock;
  /** What `initRoomFromDocument` returned. */
  room: Record<string, unknown> | null;
  elements: FamilyChatElements;
  sockets: FakeSocket[];
  scrolledTo: string[];
  visibility: "visible" | "hidden";
  inflight: number;
  bundle: Bundle;
  /** The documents a previous-bundle page sent, in order; the step checks them against the frozen contract. */
  sentDocuments: SentDocument[];
  closed: boolean;
  /** Where a submitted form sent this page, if anywhere. */
  navigatedTo: string | null;
  /** Every `confirm()` dialog the page raised, in order. */
  dialogs: string[];
  /** What the member answers the next `confirm()` dialog with. */
  confirmAnswer: boolean;
  pending: (() => void)[];
  activationWaiters: (() => void)[];
  restoreGlobals: (() => void) | null;
}

export interface World {
  server: GraphqlServer;
  visitor: Member;
  device: Device;
  pages: Page[];
  active: Page | null;
  sequence: number;
}

/**
 * The photo-upload collaborator a scenario drives: uploads succeed with a
 * fresh server-shaped id unless the scenario turns failure on, and every
 * upload and discard is recorded by member.
 */
export const uploadControl: {
  fail: boolean;
  hold: boolean;
  held: {
    memberId: string;
    name: string;
    complete: () => void;
    failUpload: () => void;
  }[];
  uploads: { memberId: string; name: string; id: string }[];
  discards: { memberId: string; id: string }[];
  sequence: number;
} = {
  discards: [],
  fail: false,
  held: [],
  hold: false,
  sequence: 0,
  uploads: [],
};

export function resetUploadControl(): void {
  uploadControl.fail = false;
  uploadControl.hold = false;
  uploadControl.held = [];
  uploadControl.uploads = [];
  uploadControl.discards = [];
}
