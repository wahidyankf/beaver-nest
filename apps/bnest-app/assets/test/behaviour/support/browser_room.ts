/* oxlint-disable eslint/max-lines -- one suite covers browser room end to end, and its fixtures are shared across the cases; splitting it would scatter them */
import { asDom, asDouble, fromJson } from "../../support/boundary";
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
import { Window } from "happy-dom";
import { vi } from "vitest";
import { findElements } from "../../../js/family_chat/elements.js";
import { createFakeClock, type FakeClock } from "../../support/fake_clock";
import { releaseDiagramEngine } from "../../support/fake_diagram_engine";
import { recallOr } from "./scenario_memory";
import {
  createGraphqlServer,
  type FakeSocket,
  type GraphqlServer,
  type Member,
  parseDocument,
  type PostOptions,
  type SchemaSnapshot,
  type ServerMessage,
} from "../../support/graphql_server";
import type { WorkerHarness } from "../../support/service_worker";

export type { Member, PostOptions, ServerMessage };
export type FamilyChatElements = ReturnType<typeof findElements>;

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.resolve(here, "../../..");
const ROOM_TEMPLATE = path.resolve(
  ASSETS,
  "../lib/bnest_app_web/controllers/family_chat_html/room.html.heex",
);
const HOME_TEMPLATE = path.resolve(
  ASSETS,
  "../lib/bnest_app_web/controllers/page_html/home.html.heex",
);
const APP_CSS = path.resolve(ASSETS, "css/app.css");
// The Bnest tokens and the shared Markdown rules are imported by app.css, so the page carries them too.
const CHAT_SHARED_CSS = path.resolve(ASSETS, "css/chat_shared.css");
// The address the root layout gives the diagram engine (`bnest-diagram-engine`). A test page loads a stand-in for
// the bundled engine; a scenario where the engine cannot load points the page at a module that does not exist.
const FAKE_DIAGRAM_ENGINE = path.resolve(
  here,
  "../../support/fake_diagram_engine.ts",
);
const MISSING_DIAGRAM_ENGINE = path.resolve(
  here,
  "../../support/missing_diagram_engine.ts",
);
const ROOM_MODULE = new URL("../../../js/family_chat.js", import.meta.url).href;
const LOGOUT_MODULE = new URL("../../../js/logout.js", import.meta.url).href;

export const ORIGIN = "https://bnest.test";
export const ROOM_SLUG = "ruang-keluarga";
export const ROOM_PATH = `/family-chat/${ROOM_SLUG}`;
/** The seeded room's name (`BnestApp.FamilyChat`'s canonical room). */
export const ROOM_NAME = "Ruang Keluarga";

// --- Layout model ----------------------------------------------------------
//
// happy-dom has no layout engine, so the history's geometry is modelled:
// every list item is one row, stacked under the "Load older" control, inside
// a history viewport of fixed height. A row is `ROW_HEIGHT_PX` tall unless a
// scenario declares it taller with `declareTallRow`. `scrollTop` clamps the
// way a browser's does, and `getBoundingClientRect` reports where a row is
// for the scroll position the room set -- so "the message is in view" and
// "the anchor stayed put" are measured from the positions production code
// produced, never read back from anything it reports about itself.

export const HISTORY_TOP_PX = 100;
export const HISTORY_HEIGHT_PX = 400;
export const ROW_HEIGHT_PX = 40;
const LOAD_OLDER_HEIGHT_PX = 40;

// A message whose text contains a declared marker is drawn this tall. Cleared with the scenario's other declarations.
const declaredRowHeights = new Map<string, number>();

/** Makes the message whose text contains `marker` `heightPx` tall (taller than the window, for a tall message). */
export function declareTallRow(marker: string, heightPx: number): void {
  declaredRowHeights.set(marker, heightPx);
}

/** The height the layout gives a message with this text: the declared height of its marker, else the ordinary row. */
export function heightOfText(text: string): number {
  for (const [marker, height] of declaredRowHeights) {
    if (text.includes(marker)) return height;
  }
  return ROW_HEIGHT_PX;
}

function heightOfRow(row: Element): number {
  return heightOfText(row.textContent ?? "");
}

interface Layout {
  page: Page;
  history: HTMLElement;
  list: HTMLElement;
  scrollTop: number;
  scrollEventQueued: boolean;
}

const layouts = new WeakMap<object, Layout>();
const patchedPrototypes = new WeakSet<object>();

function rowOf(layout: Layout, element: Element): Element | null {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.parentElement === layout.list) return node;
  }
  return null;
}

function scrollHeightOf(layout: Layout): number {
  return (
    LOAD_OLDER_HEIGHT_PX +
    Array.from(layout.list.children).reduce(
      (sum, row) => sum + heightOfRow(row),
      0,
    )
  );
}

/** A row's top edge inside the scrollable content, before scrolling. */
function rowOffset(layout: Layout, row: Element): number {
  let offset = LOAD_OLDER_HEIGHT_PX;
  for (const child of Array.from(layout.list.children)) {
    if (child === row) break;
    offset += heightOfRow(child);
  }
  return offset;
}

function rect(
  top: number,
  height: number,
  width: number,
): {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
  x: number;
  y: number;
  toJSON: () => { top: number; height: number; width: number };
} {
  return {
    top,
    bottom: top + height,
    left: 0,
    right: width,
    width,
    height,
    x: 0,
    y: top,
    toJSON: () => ({ top, height, width }),
  };
}

function layoutRect(
  layout: Layout,
  element: Element,
): {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
  x: number;
  y: number;
  toJSON: () => { top: number; height: number; width: number };
} | null {
  const width = layout.page.device.viewport.width;
  if (element === layout.history) {
    return rect(HISTORY_TOP_PX, HISTORY_HEIGHT_PX, width);
  }
  const row = rowOf(layout, element);
  if (!row) return null;
  return rect(
    HISTORY_TOP_PX + rowOffset(layout, row) - layout.scrollTop,
    heightOfRow(row),
    width,
  );
}

function setScrollTop(layout: Layout, value: number): void {
  const max = Math.max(0, scrollHeightOf(layout) - HISTORY_HEIGHT_PX);
  const next = Math.min(Math.max(0, Number(value) || 0), max);
  if (next === layout.scrollTop) return;
  layout.scrollTop = next;
  // A browser reports a scroll position change on a later task, never
  // within the script that made it.
  if (layout.scrollEventQueued) return;
  layout.scrollEventQueued = true;
  setTimeout(() => {
    layout.scrollEventQueued = false;
    whenActive(layout.page, () =>
      layout.history.dispatchEvent(
        asDouble<Event>(new layout.page.window.Event("scroll")),
      ),
    );
  }, 0);
}

function patchLayoutPrototype(win: Window): void {
  const prototype = asDouble<{
    HTMLElement: { prototype: Record<string, unknown> };
  }>(win).HTMLElement.prototype;
  if (patchedPrototypes.has(prototype)) return;
  patchedPrototypes.add(prototype);
  const original = asDouble<(this: Element) => unknown>(
    prototype["getBoundingClientRect"],
  );
  prototype["getBoundingClientRect"] = function getBoundingClientRect(
    this: Element,
  ) {
    const layout = layouts.get(this.ownerDocument);
    return (layout && layoutRect(layout, this)) ?? original.call(this);
  };
  prototype["scrollIntoView"] = function scrollIntoView(
    this: HTMLElement,
    options?: { block?: string },
  ): void {
    const layout = layouts.get(this.ownerDocument);
    if (!layout) return;
    const row = rowOf(layout, this);
    if (!row) return;
    layout.page.scrolledTo.push(
      asDom<HTMLElement>(row).dataset["messageId"] ?? "",
    );
    const offset = rowOffset(layout, row);
    const height = heightOfRow(row);
    const block = options?.block ?? "start";
    const target =
      block === "center"
        ? offset + height / 2 - HISTORY_HEIGHT_PX / 2
        : block === "end"
          ? offset + height - HISTORY_HEIGHT_PX
          : offset;
    setScrollTop(layout, target);
  };
}

/**
 * Scroll regions a scenario declares (happy-dom has no layout). A `wide` region measures wider than its box, so a
 * browser would make it a tab stop; a `fits` region measures exactly its box. A selector no scenario declares measures
 * nothing, as before. Set before the page opens, because the room's first render reads the measurements.
 */
export type ScrollRegionState = "wide" | "fits";
const declaredScrollRegions = new Map<string, ScrollRegionState>();
const patchedScrollPrototypes = new WeakSet<object>();
const SCROLL_BOX_PX = 300;
const SCROLL_CONTENT_PX = 1000;

export function declareScrollRegion(
  selector: string,
  state: ScrollRegionState,
): void {
  declaredScrollRegions.set(selector, state);
}

function declaredSizeOf(element: Element, measure: string): number | undefined {
  for (const [selector, state] of declaredScrollRegions) {
    if (!element.matches(selector)) continue;
    if (state === "fits") return SCROLL_BOX_PX;
    return measure.startsWith("scroll") ? SCROLL_CONTENT_PX : SCROLL_BOX_PX;
  }
  return undefined;
}

/**
 * The getter a measure resolves to from this prototype, walking up the chain. happy-dom defines these measures on
 * HTMLElement as well as Element, so a patch on Element alone is shadowed for every HTML element (a table, a code block).
 */
function inheritedGetter(
  prototype: object,
  measure: string,
): ((this: Element) => number) | undefined {
  for (
    let node: object | null = prototype;
    node;
    node = asDouble<object | null>(Object.getPrototypeOf(node))
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(node, measure);
    if (descriptor?.get)
      // eslint-disable-next-line @typescript-eslint/unbound-method -- the getter is returned unbound; the caller binds it to each element it measures
      return asDouble<(this: Element) => number>(descriptor.get);
  }
  return undefined;
}

function patchScrollPrototype(win: Window): void {
  const { Element, HTMLElement } = asDouble<{
    Element: { prototype: object };
    HTMLElement: { prototype: object };
  }>(win);
  for (const prototype of [Element.prototype, HTMLElement.prototype]) {
    if (patchedScrollPrototypes.has(prototype)) continue;
    patchedScrollPrototypes.add(prototype);
    for (const measure of [
      "scrollWidth",
      "scrollHeight",
      "clientWidth",
      "clientHeight",
    ]) {
      const original = inheritedGetter(prototype, measure);
      Object.defineProperty(prototype, measure, {
        configurable: true,
        get(this: Element) {
          const declared = declaredSizeOf(this, measure);
          if (declared !== undefined) return declared;
          return original?.call(this) ?? 0;
        },
      });
    }
  }
}

function installLayout(page: Page): void {
  const document = page.document;
  const history = document.querySelector<HTMLElement>(
    '[data-role="family-chat-history"]',
  );
  const list = document.querySelector<HTMLElement>(
    '[data-role="family-chat-message-list"]',
  );
  if (!history || !list) return;
  const layout: Layout = {
    page,
    history,
    list,
    scrollTop: 0,
    scrollEventQueued: false,
  };
  layouts.set(document, layout);
  patchLayoutPrototype(page.window);
  patchScrollPrototype(page.window);
  Object.defineProperty(history, "scrollTop", {
    configurable: true,
    get: () => layout.scrollTop,
    set: (value: number) => setScrollTop(layout, value),
  });
  Object.defineProperty(history, "scrollHeight", {
    configurable: true,
    get: () => scrollHeightOf(layout),
  });
  Object.defineProperty(history, "clientHeight", {
    configurable: true,
    get: () => HISTORY_HEIGHT_PX,
  });
}

/** Where a rendered row sits, relative to the top of the history viewport. */
export function offsetInHistory(element: Element): number {
  const layout = layouts.get(element.ownerDocument);
  if (!layout) throw new Error("this page has no history layout");
  return element.getBoundingClientRect().top - HISTORY_TOP_PX;
}

/** Whether the whole row is inside the history viewport. */
export function isInView(element: Element): boolean {
  const offset = offsetInHistory(element);
  const layout = layouts.get(element.ownerDocument);
  const row = layout ? rowOf(layout, element) : null;
  const height = row ? heightOfRow(row) : ROW_HEIGHT_PX;
  return offset >= 0 && offset + height <= HISTORY_HEIGHT_PX;
}

/** What a member scrolling the history with a finger or wheel does. */
export function scrollHistoryTo(page: Page, scrollTop: number): void {
  const layout = layouts.get(page.document);
  if (!layout) throw new Error("this page has no history layout");
  setScrollTop(layout, scrollTop);
}

// --- Templates ---------------------------------------------------------------

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

/**
 * Replaces each HEEx expression with what the controller renders for it,
 * and refuses to render if the template holds one this list does not know:
 * a harness that silently left `{@...}` in the markup would test a page no
 * visitor ever sees.
 */
function renderHeex(
  template: string,
  substitutions: [string, string][],
  name: string,
): string {
  let html = template;
  for (const [expression, value] of substitutions) {
    if (!html.includes(expression)) {
      throw new Error(`${name} no longer contains ${expression}`);
    }
    html = html.replaceAll(expression, value);
  }
  const withoutComments = html.replaceAll(/<!--[\s\S]*?-->/gu, "");
  const leftover = /\{[^}]*\}|<\.|<%|<Layouts/u.exec(withoutComments);
  if (leftover) {
    throw new Error(
      `${name} holds ${leftover[0]}, which the harness cannot render`,
    );
  }
  return html;
}

/**
 * What `ChatComponents.composer/1` renders for the family chat call in
 * `room.html.heex`, expanded by hand because this harness renders HEEx by
 * substitution. The Elixir component tests keep the two in step: they assert
 * the same roles, ids, and disabled start state this markup carries.
 */
const FAMILY_COMPOSER_HTML = `
  <form id="family-chat-composer-form" class="family-chat-composer" data-attach="true" data-composer="true" data-role="family-chat-composer">
    <div data-role="attach-row">
      <ul data-role="attachment-previews" hidden></ul>
      <div data-role="attachment-errors" hidden></div>
      <button type="button" data-role="attach-toggle" aria-haspopup="menu" aria-expanded="false" aria-controls="family-chat-attach-menu">Attach</button>
      <div id="family-chat-attach-menu" data-role="attach-menu" role="menu" hidden>
        <button type="button" role="menuitem" data-role="attach-library">Photo library</button>
        <button type="button" role="menuitem" data-role="attach-camera">Camera</button>
      </div>
      <input type="file" id="family-chat-attach-input" name="photo" accept="image/png,image/jpeg,image/gif,image/webp" multiple data-role="attach-input" hidden />
    </div>
    <div class="family-chat-reply-strip" data-role="family-chat-reply-strip" hidden>
      <span class="family-chat-reply-strip-name" data-role="family-chat-reply-strip-name"></span>
      <span class="family-chat-reply-strip-preview" data-role="family-chat-reply-strip-preview"></span>
      <button type="button" class="family-chat-reply-strip-cancel" data-role="family-chat-reply-strip-cancel">Cancel reply</button>
    </div>
    <label for="family-chat-message-input">Message the family</label>
    <textarea id="family-chat-message-input" class="family-chat-message-input" name="body" rows="1" data-role="family-chat-message-input" data-has-attachments="false" placeholder="Write a message" enterkeyhint="enter" aria-describedby="family-chat-composer-hint" disabled></textarea>
    <button type="submit" class="composer-send family-chat-send" data-role="family-chat-send" disabled>Send</button>
    <p id="family-chat-composer-hint" class="composer-hint family-chat-composer-hint" data-role="family-chat-composer-hint">
      <span class="hint-keyboard">Enter to send, Shift+Enter for a new line</span>
      <span class="hint-touch">Shift+Enter to send</span>
    </p>
    <p class="family-chat-remediation" role="alert" data-role="family-chat-remediation" hidden></p>
    <p class="family-chat-outbox-status" data-role="family-chat-outbox-status"></p>
  </form>`;

function renderRoom(member: Member): string {
  const template = readFileSync(ROOM_TEMPLATE, "utf8").replace(
    /<ChatComponents\.composer[\s\S]*?<\/ChatComponents\.composer>/u,
    FAMILY_COMPOSER_HTML,
  );
  const html = renderHeex(
    template,
    [
      ["<Layouts.flash_group flash={@flash} />", ""],
      [
        'data-current-user-id={@current_user["userId"]}',
        `data-current-user-id="${escapeAttribute(member.id)}"`,
      ],
      [
        'aria-label={"Conversation in " <> @room.name}',
        `aria-label="Conversation in ${ROOM_NAME}"`,
      ],
      ["{@room.name}", ROOM_NAME],
    ],
    "room.html.heex",
  );
  // Served on purpose: the frozen pre-#239 client (family_chat.js at 4ee4027) reads dataset["familyChatReplyEnabled"]
  // === "true", and a browser still holding that bundle runs this markup after a reload into this revision. No code
  // in the current bundle reads the attribute.
  if (!html.includes('data-family-chat-reply-enabled="true"')) {
    throw new Error(
      "room.html.heex no longer serves the room with replies enabled",
    );
  }
  return html;
}

/** The home page's log-out form, as `home.html.heex` renders it. */
function renderLogoutForm(member: Member): string {
  const template = readFileSync(HOME_TEMPLATE, "utf8");
  const form = /<form\s+action="\/logout"[\s\S]*?<\/form>/u.exec(template);
  if (!form) throw new Error("home.html.heex no longer renders a log-out form");
  return renderHeex(
    form[0],
    [
      ["{get_csrf_token()}", "test-csrf-token"],
      [
        'data-current-user-id={@current_user["userId"]}',
        `data-current-user-id="${escapeAttribute(member.id)}"`,
      ],
    ],
    "home.html.heex's log-out form",
  );
}

const APP_CSS_TEXT = [CHAT_SHARED_CSS, APP_CSS]
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");

// The production renderer's `bodyHtml` for each Markdown body the formatted-message scenarios use, recorded by
// the renderer itself (`apps/bnest-app/test/integration/bnest_app_web/family_chat_rendered_bodies_test.exs`
// keeps this file equal to the current renderer). The stub answers a body it holds with this markup, as the
// server does; a body it does not hold has no `bodyHtml`, and the room shows it as text.
const RENDERED_BODIES = path.resolve(
  ASSETS,
  "test/support/family_chat_rendered_bodies.json",
);
const RENDERED_BODY_HTML = fromJson<Record<string, string>>(
  readFileSync(RENDERED_BODIES, "utf8"),
);

// The frozen wire contract of two earlier revisions, captured from commit 4ee4027 (see the file's `_about`). A page
// opened with `bundle: "previous"` sends the previous bundle's documents; a rolled-back routed slot answers from the
// frozen schema.
interface FrozenDocument {
  document: string;
  variables: string[];
}

interface PreviousRevision {
  previousClient: { documents: Record<string, FrozenDocument> };
  rolledBackSlot: { schema: SchemaSnapshot };
}

const PREVIOUS_REVISION = fromJson<PreviousRevision>(
  readFileSync(
    path.resolve(ASSETS, "test/support/family_chat_previous_revision.json"),
    "utf8",
  ),
);

function renderedBodyHtml(body: string): string | null {
  return Object.hasOwn(RENDERED_BODY_HTML, body)
    ? (RENDERED_BODY_HTML[body] ?? null)
    : null;
}

// --- Device ------------------------------------------------------------------

export interface PersistedRow extends Record<string, unknown> {
  namespace: string;
  clientMessageId: string;
}

type DevicePersistenceShape = {
  rows: Map<string, PersistedRow>;
  rowsFor: (namespace: string) => PersistedRow[];
  seed(namespace: string, row: Record<string, unknown>): void;
  loadAll(
    namespace: string,
  ): Promise<
    { timerHandle: undefined; namespace: string; clientMessageId: string }[]
  >;
  save(namespace: string, message: Record<string, unknown>): void;
  remove(namespace: string, clientMessageId: string): void;
  clear(namespace: string): void;
  clearUser(userId: string): Promise<void>;
};

const keyOf = (namespace: string, clientMessageId: string): string =>
  `${namespace}::${clientMessageId}`;

/**
 * The device's IndexedDB outbox store, holding rows in the shape
 * `persistence_indexeddb.js` writes them (`toRow`: no timer handle, no
 * `replyToMessageId` key unless there is a target), for every user who has
 * used this device.
 */
export function createDevicePersistence(): DevicePersistenceShape {
  const rows = new Map<string, PersistedRow>();
  return {
    rows,
    rowsFor: (namespace: string): PersistedRow[] =>
      [...rows.values()].filter((row) => row.namespace === namespace),
    /** What a tab closed earlier left behind. */
    seed(namespace: string, row: Record<string, unknown>): void {
      const stored = fromJson<PersistedRow>(
        JSON.stringify({ ...row, namespace }),
      );
      rows.set(keyOf(namespace, stored.clientMessageId), stored);
    },
    async loadAll(namespace: string) {
      await Promise.resolve();
      return [...rows.values()]
        .filter((row) => row.namespace === namespace)
        .map((row) => Object.assign({}, row, { timerHandle: undefined }));
    },
    save(namespace: string, message: Record<string, unknown>): void {
      const { timerHandle: _timer, ...row } = message;
      const stored = fromJson<PersistedRow>(
        JSON.stringify({ ...row, namespace }),
      );
      rows.set(keyOf(namespace, stored.clientMessageId), stored);
    },
    remove(namespace: string, clientMessageId: string): void {
      rows.delete(keyOf(namespace, clientMessageId));
    },
    clear(namespace: string): void {
      for (const [key, row] of rows) {
        if (row.namespace === namespace) rows.delete(key);
      }
    },
    async clearUser(userId: string): Promise<void> {
      await Promise.resolve();
      for (const [key, row] of rows) {
        if (row.namespace.startsWith(`${userId}:`)) rows.delete(key);
      }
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

const DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36";
const IPHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

export function createDevice(): Device {
  return {
    persistence: createDevicePersistence(),
    readStorage: new Map(),
    clipboard: { writes: [], refuse: false },
    push: "unsupported",
    pushUnsubscribes: 0,
    reducedMotion: false,
    viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
    online: true,
    serviceWorker: null,
    now: 1_767_225_600_000,
  };
}

function storageOf(map: Map<string, string>): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => undefined;
  removeItem: (key: string) => undefined;
} {
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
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

interface World {
  server: GraphqlServer;
  visitor: Member;
  device: Device;
  pages: Page[];
  active: Page | null;
  sequence: number;
}

let world: World | null = null;
let pageSequence = 0;
let worldSequence = 0;
let diagramEngineAvailable = true;

/**
 * Whether the pages a scenario opens can load the diagram engine. Set before the page opens: the engine address is
 * part of the document the room boots from.
 */
export function setDiagramEngineAvailable(available: boolean): void {
  diagramEngineAvailable = available;
}

/**
 * The photo-upload collaborator a scenario drives: uploads succeed with a
 * fresh server-shaped id unless the scenario turns failure on, and every
 * upload and discard is recorded by member.
 */
export const uploadControl: {
  fail: boolean;
  uploads: { memberId: string; name: string; id: string }[];
  discards: { memberId: string; id: string }[];
  sequence: number;
} = { fail: false, uploads: [], discards: [], sequence: 0 };

export function resetUploadControl(): void {
  uploadControl.fail = false;
  uploadControl.uploads = [];
  uploadControl.discards = [];
}

function fakeUploadFor(member: Member): {
  uploadAttachment: (file: File) => Promise<{ id: string }>;
  discardAttachment: (id: string) => Promise<void>;
} {
  return {
    uploadAttachment(file: File): Promise<{ id: string }> {
      if (uploadControl.fail)
        return Promise.reject(new TypeError("photo upload failed"));
      uploadControl.sequence += 1;
      const id = uploadControl.sequence.toString(16).padStart(32, "0");
      uploadControl.uploads.push({ memberId: member.id, name: file.name, id });
      return Promise.resolve({ id });
    },
    discardAttachment(id: string): Promise<void> {
      uploadControl.discards.push({ memberId: member.id, id });
      return Promise.resolve();
    },
  };
}

/** Puts files on the page's photo input and fires its change, as a browser picker does. */
export async function attachFilesToDraft(
  page: Page,
  files: File[],
): Promise<void> {
  const input = page.document.querySelector<HTMLInputElement>(
    '[data-role="attach-input"]',
  );
  if (!input) throw new Error("the composer has no photo input");
  Object.defineProperty(input, "files", {
    configurable: true,
    value: files,
  });
  input.dispatchEvent(
    asDouble<Event>(new page.window.Event("change", { bubbles: true })),
  );
  await settle(page);
}

export function startWorld(): World {
  if (world) throw new Error("a previous scenario's world is still open");
  resetUploadControl();
  worldSequence += 1;
  diagramEngineAvailable = true;
  // A hold an earlier scenario left open would keep this scenario's engine waiting: the new world starts with it released.
  releaseDiagramEngine();
  declaredScrollRegions.clear();
  declaredRowHeights.clear();
  const created: World = {
    server: createGraphqlServer({
      now: () => world?.active?.clock.now() ?? 0,
      roomSlug: ROOM_SLUG,
      renderBodyHtml: renderedBodyHtml,
    }),
    // Synthetic, per scenario (test-identities.md): never a real account,
    // and never the same one twice, so no scenario inherits another's queue.
    visitor: {
      id: `test-user-family-chat-${worldSequence}`,
      displayName: "You",
    },
    device: createDevice(),
    pages: [],
    active: null,
    sequence: worldSequence,
  };
  world = created;
  return created;
}

export function requireWorld(): World {
  if (!world) throw new Error("no scenario world: the Background did not run");
  return world;
}

/** Who "the visitor" is for the rest of the scenario. */
export function useVisitor(member: Member): void {
  requireWorld().visitor = member;
}

/** Another synthetic member of the family. */
export function otherMember(name: string): Member {
  const current = requireWorld();
  return {
    id: `test-user-family-chat-${name.toLowerCase()}-${current.sequence}`,
    displayName: name,
  };
}

export function activePage(): Page {
  const page = requireWorld().active;
  if (!page) throw new Error("no page is open in this scenario");
  return page;
}

export function hasActivePage(): boolean {
  return world?.active !== null && world?.active !== undefined;
}

function whenActive(page: Page, task: () => void): void {
  if (page.closed) return;
  if (world?.active === page) task();
  else page.pending.push(task);
}

function untilActive(page: Page): Promise<void> {
  if (world?.active === page) return Promise.resolve();
  return new Promise((resolve) => {
    page.activationWaiters.push(resolve);
  });
}

// Everything production modules reach for on the ambient global rather than
// through an injected collaborator.
const WINDOW_GLOBALS = [
  "window",
  "document",
  "location",
  "CSS",
  "Element",
  "Node",
  "Text",
  "DocumentFragment",
  "HTMLElement",
  "HTMLButtonElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLFormElement",
  "HTMLMetaElement",
  "HTMLLIElement",
  "MutationObserver",
  "Event",
  "MouseEvent",
  "PointerEvent",
  "KeyboardEvent",
  "FocusEvent",
  "InputEvent",
  "CustomEvent",
  "getComputedStyle",
  "matchMedia",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  // A scenario that lays out the screen mirrors the room's size here; restoring them keeps it from leaking.
  "innerWidth",
  "innerHeight",
] as const;

function grantPermission(): string {
  return "granted";
}

function PushManager(): void {}

/** The push subscription a page gets from its service worker registration. */
type PushSubscriptionDouble = {
  endpoint: string;
  toJSON: () => { keys: { p256dh: string; auth: string } };
  unsubscribe: () => boolean;
};

/** The registration whose push manager hands out the device's one subscription. */
function pushRegistration(page: Page): {
  pushManager: {
    subscribe: () => PushSubscriptionDouble;
    getSubscription: () => PushSubscriptionDouble;
  };
} {
  const clientDevice = page.device;
  const subscription: PushSubscriptionDouble = {
    endpoint: `https://push.example.test/${page.member.id}`,
    toJSON: () => ({ keys: { p256dh: "test-p256dh", auth: "test-auth" } }),
    unsubscribe: () => {
      clientDevice.pushUnsubscribes += 1;
      return true;
    },
  };
  return {
    pushManager: {
      subscribe: () => subscription,
      getSubscription: () => subscription,
    },
  };
}

/** The navigator a page sees: its user agent, clipboard, and whether it is online. */
function pushNavigator(clientDevice: Page["device"]): Record<string, unknown> {
  const navigator: Record<string, unknown> = {
    userAgent:
      clientDevice.push === "requires installation"
        ? IPHONE_USER_AGENT
        : DESKTOP_USER_AGENT,
    clipboard: {
      writeText: async (text: string): Promise<void> => {
        await Promise.resolve();
        if (clientDevice.clipboard.refuse) {
          throw new Error("clipboard write refused");
        }
        clientDevice.clipboard.writes.push(text);
      },
    },
  };
  Object.defineProperty(navigator, "onLine", {
    enumerable: true,
    get: () => clientDevice.online,
  });
  return navigator;
}

function pushGlobals(page: Page): Record<string, unknown> {
  const clientDevice = page.device;
  const supported =
    clientDevice.push === "available, not yet decided" ||
    clientDevice.push === "permission denied" ||
    clientDevice.push === "subscription active";
  const permission =
    clientDevice.push === "permission denied"
      ? "denied"
      : clientDevice.push === "subscription active"
        ? "granted"
        : "default";
  const navigator = pushNavigator(clientDevice);
  if (supported) {
    navigator["serviceWorker"] = {
      ready: Promise.resolve(pushRegistration(page)),
    };
  }
  return {
    navigator,
    ...(supported
      ? {
          Notification: {
            permission,
            requestPermission: grantPermission,
          },
          PushManager,
        }
      : {}),
  };
}

function installGlobals(page: Page): () => void {
  const source = asDouble<Record<string, unknown>>(page.window);
  const target = asDouble<Record<string, unknown>>(globalThis);
  const saved: { key: string; present: boolean; value: unknown }[] = [];

  function define(key: string, value: unknown): void {
    saved.push({ key, present: key in target, value: target[key] });
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  }

  for (const key of WINDOW_GLOBALS) {
    const value = source[key];
    define(
      key,
      typeof value === "function" && /^[a-z]/u.test(key)
        ? asDouble<(...args: unknown[]) => unknown>(value).bind(page.window)
        : value,
    );
  }
  const push = pushGlobals(page);
  for (const [key, value] of Object.entries(push)) {
    define(key, value);
  }
  // `Notification`/`PushManager` must be absent, not undefined, on a device
  // without them: `detectDevicePushState` asks with `typeof`.
  for (const key of ["Notification", "PushManager"]) {
    if (!(key in push)) {
      saved.push({ key, present: key in target, value: target[key] });
      delete target[key];
    }
  }

  return () => {
    for (const entry of saved.toReversed()) {
      if (entry.present) {
        Object.defineProperty(globalThis, entry.key, {
          value: entry.value,
          configurable: true,
          writable: true,
        });
      } else {
        delete target[entry.key];
      }
    }
  };
}

/** Makes `page` the tab the member is looking at. */
export function activate(page: Page): void {
  const current = requireWorld();
  if (page.closed) throw new Error("that page has been closed");
  if (current.active === page) return;
  if (current.active) {
    current.active.restoreGlobals?.();
    current.active.restoreGlobals = null;
  }
  page.restoreGlobals = installGlobals(page);
  current.active = page;
  for (const waiter of page.activationWaiters.splice(0)) waiter();
  for (const task of page.pending.splice(0)) task();
}

function createWindow(clientDevice: Device, pathname: string): Window {
  return new Window({
    url: `${ORIGIN}${pathname}`,
    settings: {
      disableJavaScriptEvaluation: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      navigation: { disableMainFrameNavigation: true },
      device: {
        prefersReducedMotion: clientDevice.reducedMotion
          ? "reduce"
          : "no-preference",
      },
      viewport: {
        width: clientDevice.viewport.width,
        height: clientDevice.viewport.height,
        devicePixelRatio: clientDevice.viewport.deviceScaleFactor,
      },
    },
  });
}

/**
 * Time passes only when a scenario says so, but a zero-delay timer is not
 * "time passing": a browser runs `setTimeout(fn, 0)` on its next task
 * whatever the scenario is doing, so this clock does too.
 */
function runZeroDelayTimers(page: Page): void {
  const schedule = page.clock.setTimer;
  page.clock.setTimer = (fn, delayMs) => {
    const handle = schedule(fn, delayMs);
    if (delayMs <= 0) {
      setTimeout(() => whenActive(page, () => page.clock.advance(0)), 0);
    }
    return handle;
  };
}

/** The pointer media queries the device answers, which the family pointer steps set (ADR 005, decision 1). */
function pointerMediaQueries(): Window["matchMedia"] {
  // The pointer the device reports is the one the family pointer steps set (ADR 005, decision 1): a touch pointer
  // sends on Shift+Enter, a fine pointer on Enter. The room reads it at each key press, never the window size.
  return asDouble<Window["matchMedia"]>((query: string) => {
    // Only the pointer queries are evaluated; any other query throws rather than answering false (round 3).
    if (query === "(display-mode: standalone)")
      return asDouble<MediaQueryList>({
        matches: false,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      });
    if (!/^\(pointer: (coarse|fine)\)$/u.test(query)) {
      throw new Error(`the matchMedia double does not evaluate ${query}`);
    }
    return {
      matches: query === "(pointer: coarse)" && recallOr("familyCoarse", false),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    };
  });
}

/** The style and the diagram-engine address the root layout renders into every page. */
function appendPageHead(document: Document): void {
  const style = document.createElement("style");
  style.textContent = APP_CSS_TEXT;
  document.head.append(style);
  // The root layout renders this address in every page (`root.html.heex`); the room's diagrams read it when they draw.
  const engine = document.createElement("meta");
  engine.setAttribute("name", "bnest-diagram-engine");
  engine.setAttribute(
    "content",
    diagramEngineAvailable ? FAKE_DIAGRAM_ENGINE : MISSING_DIAGRAM_ENGINE,
  );
  document.head.append(engine);
}

/** The browser dialog and visibility state a page reads, bound to the page the member answers for. */
function bindPageState(
  win: ReturnType<typeof createWindow>,
  document: Document,
  page: Page,
): void {
  // The browser's modal dialog, answered by the member: the page sees only
  // the answer, as it would in a browser.
  Object.defineProperty(win, "confirm", {
    configurable: true,
    value: (message: string) => {
      page.dialogs.push(String(message));
      return page.confirmAnswer;
    },
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => page.visibility,
  });
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => page.visibility === "hidden",
  });
}

function newPage(
  kind: Page["kind"],
  member: Member,
  clientDevice: Device,
  pathname: string,
  body: string,
): Page {
  pageSequence += 1;
  const win = createWindow(clientDevice, pathname);
  win.matchMedia = pointerMediaQueries();
  const document = asDouble<Document>(win.document);
  appendPageHead(document);
  document.body.innerHTML = body;
  const page: Page = {
    id: pageSequence,
    kind,
    member,
    device: clientDevice,
    window: win,
    document,
    clock: createFakeClock(pageSequence, clientDevice.now),
    room: null,
    elements: asDouble<FamilyChatElements>(),
    sockets: [],
    scrolledTo: [],
    visibility: "visible",
    inflight: 0,
    bundle: "current",
    sentDocuments: [],
    closed: false,
    navigatedTo: null,
    dialogs: [],
    confirmAnswer: true,
    pending: [],
    activationWaiters: [],
    restoreGlobals: null,
  };
  runZeroDelayTimers(page);
  bindPageState(win, document, page);
  requireWorld().pages.push(page);
  return page;
}

/** The text a previous-bundle page's request reached the double with: the double reports it, the page keeps it. */
type Receipt = (document: string) => void;

/**
 * The document a page puts on the wire: its own, or, for a previous-bundle page, the previous bundle's frozen document
 * for the same operation. A previous-bundle page also gets a receipt, which the double calls with the text it receives;
 * the check reads that text back, so it is what the double got, not what this function chose.
 */
function sentFrames(
  page: Page,
  channel: SentDocument["channel"],
  query: string,
  variables: Record<string, unknown>,
): {
  sent: { query: string; variables: Record<string, unknown> };
  receipt?: Receipt;
} {
  if (page.bundle === "current") return { sent: { query, variables } };
  const operation = parseDocument(query).operation;
  const frozen = PREVIOUS_REVISION.previousClient.documents[operation];
  const sent = frozen
    ? {
        query: frozen.document,
        variables: Object.fromEntries(
          Object.entries(variables).filter(([name]) =>
            frozen.variables.includes(name),
          ),
        ),
      }
    : { query, variables };
  const receipt: Receipt = (received) => {
    page.sentDocuments.push({ channel, operation, wire: received });
  };
  return { sent, receipt };
}

/** The room's way to the server, as this page's network carries it. */
function requestFor(page: Page) {
  const client = requireWorld().server.clientFor(page.member);
  return async (query: string, variables: Record<string, unknown>) => {
    page.inflight += 1;
    try {
      const worker = page.device.serviceWorker;
      if (worker) {
        const answered = await worker.fetch("/api/graphql", { method: "POST" });
        if (answered !== null) {
          throw new Error("the service worker answered a GraphQL request");
        }
      }
      // Offline, nothing the member sends gets anywhere; what the page
      // already loaded (and loads from the same document) still renders.
      if (!page.device.online && query.includes("mutation")) {
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
        throw new TypeError("Failed to fetch");
      }
      const { sent, receipt } = sentFrames(page, "http", query, variables);
      const answer = await client.request(sent.query, sent.variables, receipt);
      await untilActive(page);
      return answer;
    } finally {
      page.inflight -= 1;
    }
  };
}

interface RawChannel {
  join: () => unknown;
  push: (
    event: string,
    payload: Record<string, unknown>,
    receipt?: Receipt,
  ) => unknown;
  on: (
    event: string,
    handler: (payload: Record<string, unknown>) => void,
  ) => void;
  off: (event: string) => void;
}

/**
 * phoenix's `Socket`, as far as the room uses it, over the server's socket:
 * frames for a frozen page wait for it, and a socket the network dropped
 * reconnects when the network returns -- which is what phoenix's own
 * reconnect timer does.
 */
/** Sockets the room still wants connected: phoenix keeps retrying those. */
const wantsConnection = new WeakSet<FakeSocket>();

function socketFor(page: Page) {
  const client = requireWorld().server.clientFor(page.member);
  return async (socketPath: string) => {
    const raw = asDouble<FakeSocket>(await client.connectSocket(socketPath));
    page.sockets.push(raw);
    function connect(): void {
      wantsConnection.add(raw);
      if (page.device.online) raw.connect();
    }
    return {
      onOpen: (callback: () => void) =>
        raw.onOpen(() => whenActive(page, callback)),
      connect,
      disconnect: (callback?: () => void) => {
        wantsConnection.delete(raw);
        raw.disconnect(callback);
      },
      channel: (topic: string, params: unknown) => {
        const channel = asDouble<RawChannel>(raw.channel(topic, params));
        return {
          join: () => channel.join(),
          push: (event: string, payload: Record<string, unknown>) => {
            if (event !== "doc") return channel.push(event, payload);
            const sent = sentSubscription(page, payload);
            return channel.push(event, sent.payload, sent.receipt);
          },
          on: (
            event: string,
            handler: (payload: Record<string, unknown>) => void,
          ) =>
            channel.on(event, (payload) =>
              whenActive(page, () => handler(payload)),
            ),
          off: (event: string) => channel.off(event),
        };
      },
    };
  };
}

/** A subscription document as the page's bundle sends it, and the receipt the double answers to. */
function sentSubscription(
  page: Page,
  payload: Record<string, unknown>,
): { payload: Record<string, unknown>; receipt: Receipt | undefined } {
  const { sent, receipt } = sentFrames(
    page,
    "socket",
    String(payload["query"]),
    asDouble<Record<string, unknown>>(payload["variables"] ?? {}),
  );
  return { payload: { ...payload, ...sent }, receipt };
}

/** Waits until nothing this page asked for is still on the wire. */
export async function settle(page: Page = activePage()): Promise<void> {
  const graphqlServer = requireWorld().server;
  let quietTurns = 0;
  for (let turn = 0; turn < 2000; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
    const busy = page.inflight - graphqlServer.heldFor(page.member.id) > 0;
    quietTurns = busy ? 0 : quietTurns + 1;
    if (quietTurns >= 3) return;
  }
  throw new Error("the page never settled");
}

/**
 * Polls rather than awaiting a fixed number of turns: the paths under proof
 * chain several promises each, and a fixed `await` count is the kind of
 * assertion that passes until one more link is added to the chain.
 */
export async function waitFor(
  predicate: () => boolean,
  describe: string,
  attempts = 500,
): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }
  throw new Error(`timed out waiting for ${describe}`);
}

/**
 * Loads `pathname` for `member` on `device`, the way a browser navigation
 * and `app.js` do. Every room serves replies: the shell always reports them on.
 */
export async function openRoomPage(
  options: {
    member?: Member;
    device?: Device;
    pathname?: string;
    bundle?: Bundle;
  } = {},
): Promise<Page> {
  const current = requireWorld();
  const member = options.member ?? current.visitor;
  const clientDevice = options.device ?? current.device;
  const pathname = options.pathname ?? ROOM_PATH;
  const worker = clientDevice.serviceWorker;
  if (worker) {
    await worker.fetch(pathname, { mode: "navigate" });
    await worker.fetch("/assets/css/app.css");
    await worker.fetch("/assets/js/app.js");
  }
  const page = newPage(
    "room",
    member,
    clientDevice,
    pathname,
    renderRoom(member),
  );
  page.bundle = options.bundle ?? "current";
  activate(page);
  installLayout(page);
  page.elements = findElements();
  vi.resetModules();
  const { initRoomFromDocument } = asDouble<{
    initRoomFromDocument: (
      collaborators: Record<string, unknown>,
    ) => Promise<Record<string, unknown> | null>;
    // oxlint-disable-next-line eslint/no-inline-comments -- the vite magic comment has to sit inside import()
  }>(await import(/* @vite-ignore */ ROOM_MODULE));
  page.room = await initRoomFromDocument({
    clock: page.clock,
    persistence: clientDevice.persistence,
    readStorage: storageOf(clientDevice.readStorage),
    request: requestFor(page),
    connectSocket: socketFor(page),
    ...fakeUploadFor(member),
  });
  if (!page.room)
    throw new Error("the rendered room shell did not boot a room");
  await settle(page);
  return page;
}

/**
 * What already reached the page before the member left it (a socket frame
 * mid-render, say) finishes first, as it would in the browser's event loop
 * before the navigation runs; nothing that arrives later is processed.
 */
async function drainEventLoop(page: Page): Promise<void> {
  if (world?.active !== page) return;
  for (let turn = 0; turn < 3; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }
}

/** Leaves the page: its sockets close and its timers die with it. */
export async function closePage(page: Page): Promise<void> {
  if (page.closed) return;
  const current = requireWorld();
  await drainEventLoop(page);
  page.device.now = Math.max(page.device.now, page.clock.now());
  page.closed = true;
  for (const socket of page.sockets) {
    wantsConnection.delete(socket);
    socket.disconnect();
  }
  if (current.active === page) {
    page.restoreGlobals?.();
    page.restoreGlobals = null;
    current.active = null;
  }
  await page.window.happyDOM.close();
}

/** A reload: the same device and member, and a brand new JS runtime. */
export async function reloadPage(page: Page = activePage()): Promise<Page> {
  await closePage(page);
  return openRoomPage({
    member: page.member,
    device: page.device,
    pathname: new URL(page.window.location.href).pathname,
  });
}

/**
 * The home page's log-out form, wired the way `app.js` wires it, with this
 * device's outbox store. Submitting it ends the session on the server.
 */
export async function openHomePage(
  options: { member?: Member; device?: Device } = {},
): Promise<Page> {
  const current = requireWorld();
  const member = options.member ?? current.visitor;
  const clientDevice = options.device ?? current.device;
  const page = newPage(
    "home",
    member,
    clientDevice,
    "/",
    `<main class="home-shell">${renderLogoutForm(member)}</main>`,
  );
  activate(page);
  const form = page.document.querySelector("form");
  if (!form) throw new Error("the home page rendered no log-out form");
  // A form submission is a navigation: the browser carries it to the
  // server, which is the boundary this harness stands in for.
  Object.defineProperty(form, "submit", {
    configurable: true,
    value: () => {
      current.server.logout(member.id);
      page.navigatedTo = "/login";
    },
  });
  vi.resetModules();
  const { wireLogoutQueueClearing } = asDouble<{
    wireLogoutQueueClearing: (collaborators: Record<string, unknown>) => void;
    // oxlint-disable-next-line eslint/no-inline-comments -- the vite magic comment has to sit inside import()
  }>(await import(/* @vite-ignore */ LOGOUT_MODULE));
  wireLogoutQueueClearing({ persistence: clientDevice.persistence });
  return page;
}

export async function closeWorld(): Promise<void> {
  if (!world) return;
  const current = world;
  if (current.active) await drainEventLoop(current.active);
  for (const page of current.pages) {
    if (!page.closed) {
      page.closed = true;
      page.restoreGlobals?.();
      page.restoreGlobals = null;
      // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
      await page.window.happyDOM.close();
    }
  }
  current.active = null;
  world = null;
}

// --- The network -------------------------------------------------------------

/**
 * The device loses (or regains) its network. The browser says so, every
 * socket on it drops without a close frame, and on the way back phoenix's
 * own reconnect opens each one again.
 */
export function setDeviceOnline(clientDevice: Device, online: boolean): void {
  const current = requireWorld();
  clientDevice.online = online;
  for (const page of current.pages) {
    if (page.closed || page.device !== clientDevice) continue;
    whenActive(page, () =>
      page.window.dispatchEvent(
        new page.window.Event(online ? "online" : "offline"),
      ),
    );
    if (online) whenActive(page, () => reconnectSockets(page));
    else dropSockets(page);
  }
}

/** The server side of every socket on the page goes away, silently. */
export function dropSockets(page: Page): void {
  for (const socket of page.sockets) socket.sever();
}

/** phoenix's reconnect timer firing for every dropped socket on the page. */
export function reconnectSockets(page: Page): void {
  for (const socket of page.sockets) {
    if (wantsConnection.has(socket) && !socket.record.open) socket.connect();
  }
}

/** The tab is backgrounded or foregrounded. */
export function setVisibility(
  page: Page,
  visibility: "visible" | "hidden",
): void {
  page.visibility = visibility;
  whenActive(page, () =>
    page.document.dispatchEvent(
      asDouble<Event>(new page.window.Event("visibilitychange")),
    ),
  );
}

// --- Input ---------------------------------------------------------------------

// `summary` is a tab stop in every browser (the "Diagram source" disclosure), so the simulated order includes it.
const FOCUSABLE =
  "a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]";

function isDisabled(element: Element): boolean {
  return asDom<HTMLButtonElement>(element).disabled === true;
}

/**
 * The element's computed style as of now. happy-dom caches computed styles
 * until the DOM mutates, and a focus change is not a mutation, so a style
 * read before Tab would otherwise be returned after it -- without the
 * `:focus-visible` ring. Touching an attribute nothing in the room reads
 * clears that cache.
 */
export function computedStyleOf(element: Element): CSSStyleDeclaration {
  asDom<HTMLElement>(element).dataset["harnessRestyle"] = "";
  delete asDom<HTMLElement>(element).dataset["harnessRestyle"];
  const win = element.ownerDocument.defaultView;
  if (!win) throw new Error("the element is not in a page");
  return win.getComputedStyle(element);
}

/** Whether a browser would render the element at all. */
export function isRendered(element: Element): boolean {
  const win = element.ownerDocument.defaultView;
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (asDom<HTMLElement>(node).hidden) return false;
    const style = win?.getComputedStyle(node);
    if (style?.display === "none" || style?.visibility === "hidden") {
      return false;
    }
  }
  return true;
}

function focusableAncestor(element: Element | null): HTMLElement | null {
  for (let node = element; node; node = node.parentElement) {
    if (node.matches(FOCUSABLE) && !isDisabled(node))
      return asDom<HTMLElement>(node);
  }
  return null;
}

/** The sequential focus navigation order a browser computes for Tab. */
export function tabOrder(document: Document): HTMLElement[] {
  const candidates = [
    ...document.querySelectorAll<HTMLElement>(FOCUSABLE),
  ].filter(
    (element) =>
      element.tabIndex >= 0 && !isDisabled(element) && isRendered(element),
  );
  const positive = candidates
    .filter((element) => element.tabIndex > 0)
    .toSorted((a, b) => a.tabIndex - b.tabIndex);
  return [
    ...positive,
    ...candidates.filter((element) => element.tabIndex === 0),
  ];
}

function moveFocusByTab(document: Document, backwards: boolean): void {
  const order = tabOrder(document);
  if (order.length === 0) return;
  const active = document.activeElement;
  let index = order.indexOf(asDom<HTMLElement>(active));
  if (index === -1 && active && active !== document.body) {
    // Focus sits on something Tab would skip (a roving item that is not
    // the stop, say): continue from where it is in the document.
    const following = order.findIndex(
      (element) => (active.compareDocumentPosition(element) & 4) !== 0,
    );
    index = backwards
      ? following === -1
        ? order.length
        : following
      : (following === -1 ? order.length : following) - 1;
  }
  const next = backwards
    ? order[(index <= 0 ? order.length : index) - 1]
    : order[(index + 1) % order.length];
  next?.focus();
}

function keyboardEvent(
  page: Page,
  type: string,
  key: string,
  shiftKey: boolean,
  isComposing = false,
  repeat = false,
  keyCode?: number,
): InstanceType<Page["window"]["KeyboardEvent"]> {
  const event = new page.window.KeyboardEvent(type, {
    key,
    shiftKey,
    isComposing,
    repeat,
    bubbles: true,
    cancelable: true,
  });
  // The key rule reads `repeat` and the legacy `keyCode` (229 is Safari's composition Enter). The page's event class
  // may not read them from the init dictionary, so they are set on the event itself.
  Object.defineProperty(event, "repeat", { value: repeat });
  if (keyCode !== undefined)
    Object.defineProperty(event, "keyCode", { value: keyCode });
  return event;
}

/**
 * A key press on whatever holds focus, with the browser's default action
 * for it unless the page cancelled the keydown. `repeat` marks a held key's
 * repeated keydown; `keyCode` is the legacy code (229 for a Safari composition).
 */
/** The browser's default for a key the page did not cancel: focus movement, text entry, a disclosure, or a click. */
function applyKeyDefault(
  page: ReturnType<typeof activePage>,
  target: HTMLElement,
  key: string,
  options: {
    shiftKey: boolean;
    isComposing: boolean;
    keyCode: number | undefined;
  },
): void {
  const disclosure = target.parentElement;
  if (key === "Tab") {
    moveFocusByTab(page.document, options.shiftKey);
  } else if (
    key === "Enter" &&
    target.tagName === "TEXTAREA" &&
    !options.isComposing &&
    options.keyCode !== 229
  ) {
    asDom<HTMLTextAreaElement>(target).value += "\n";
    target.dispatchEvent(
      asDouble<Event>(new page.window.Event("input", { bubbles: true })),
    );
  } else if (
    (key === "Enter" || key === " ") &&
    target.tagName === "SUMMARY" &&
    disclosure?.tagName === "DETAILS"
  ) {
    // A browser's native default for a disclosure summary: it flips the details and reports a `toggle`.
    disclosure.toggleAttribute("open");
    disclosure.dispatchEvent(asDouble<Event>(new page.window.Event("toggle")));
  } else if (
    (key === "Enter" || key === " ") &&
    target.matches("button, a[href]") &&
    !isDisabled(target)
  ) {
    target.click();
  }
}

export async function pressKey(
  key: string,
  options: {
    shiftKey?: boolean;
    isComposing?: boolean;
    repeat?: boolean;
    keyCode?: number;
  } = {},
): Promise<{ defaultPrevented: boolean }> {
  const page = activePage();
  const document = page.document;
  const target = asDom<HTMLElement>(document.activeElement ?? document.body);
  const shiftKey = options.shiftKey ?? false;
  const isComposing = options.isComposing ?? false;
  const down = keyboardEvent(
    page,
    "keydown",
    key,
    shiftKey,
    isComposing,
    options.repeat ?? false,
    options.keyCode,
  );
  target.dispatchEvent(asDouble<Event>(down));
  if (!down.defaultPrevented) {
    applyKeyDefault(page, target, key, {
      shiftKey,
      isComposing,
      keyCode: options.keyCode,
    });
  }
  target.dispatchEvent(
    asDouble<Event>(keyboardEvent(page, "keyup", key, shiftKey)),
  );
  await new Promise((resolve) => {
    setTimeout(resolve, 1);
  });
  return { defaultPrevented: down.defaultPrevented };
}

/** Typing into whatever holds focus. */
export function typeText(text: string): void {
  const page = activePage();
  const target = asDom<HTMLTextAreaElement | null>(page.document.activeElement);
  if (!target || !("value" in target)) {
    throw new Error("nothing that takes text holds focus");
  }
  target.value += text;
  target.dispatchEvent(
    asDouble<Event>(new page.window.Event("input", { bubbles: true })),
  );
}

function pointerEvent(
  page: Page,
  type: string,
  init: { clientX?: number; clientY?: number } = {},
): InstanceType<Page["window"]["PointerEvent"]> {
  return new page.window.PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    isPrimary: true,
    clientX: init.clientX ?? 40,
    clientY: init.clientY ?? 80,
  });
}

/**
 * A primary pointer goes down on `target`. A browser follows an uncancelled
 * `pointerdown` with `mousedown`, and an uncancelled `mousedown` with moving
 * focus to the nearest focusable ancestor of the target.
 */
export function pointerDown(
  target: Element,
  init: { clientX?: number; clientY?: number } = {},
): { focusMoved: boolean } {
  const page = activePage();
  const down = pointerEvent(page, "pointerdown", init);
  target.dispatchEvent(asDouble<Event>(down));
  if (down.defaultPrevented) return { focusMoved: false };
  const mouse = new page.window.MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 40,
    clientY: init.clientY ?? 80,
  });
  target.dispatchEvent(asDouble<Event>(mouse));
  if (mouse.defaultPrevented) return { focusMoved: false };
  const before = page.document.activeElement;
  const focusable = focusableAncestor(target);
  if (focusable) focusable.focus();
  else asDom<HTMLElement | null>(page.document.activeElement)?.blur?.();
  return { focusMoved: page.document.activeElement !== before };
}

export function pointerMove(
  target: Element,
  init: { clientX?: number; clientY?: number },
): void {
  const page = activePage();
  target.dispatchEvent(
    asDouble<Event>(pointerEvent(page, "pointermove", init)),
  );
}

export function pointerUp(target: Element): void {
  const page = activePage();
  target.dispatchEvent(asDouble<Event>(pointerEvent(page, "pointerup")));
  target.dispatchEvent(
    asDouble<Event>(
      new page.window.MouseEvent("mouseup", {
        bubbles: true,
      }),
    ),
  );
}

/** A complete click: press, release, and the activation that follows. */
export async function clickOn(
  target: Element,
): Promise<{ focusMoved: boolean }> {
  const pressed = pointerDown(target);
  pointerUp(target);
  asDom<HTMLElement>(target).click();
  await new Promise((resolve) => {
    setTimeout(resolve, 1);
  });
  return pressed;
}

// --- Reading the page ------------------------------------------------------------

export function messageRows(page: Page = activePage()): HTMLElement[] {
  return [
    ...page.elements.list.querySelectorAll<HTMLElement>(
      '[data-role="family-chat-message"]',
    ),
  ];
}

export function rowFor(
  id: string,
  page: Page = activePage(),
): HTMLElement | null {
  return (
    messageRows(page).find((row) => row.dataset["messageId"] === id) ?? null
  );
}

export function requireRow(id: string, page: Page = activePage()): HTMLElement {
  const row = rowFor(id, page);
  if (!row) throw new Error(`message ${id} is not rendered`);
  return row;
}

/** The delivery status a pending row shows its reader. */
export function shownStatus(row: HTMLElement): string {
  return (
    row.querySelector('[data-role="family-chat-message-status"]')
      ?.textContent ?? ""
  );
}

export function announcement(page: Page = activePage()): string {
  return page.elements.liveRegion.textContent ?? "";
}

export function visibleRemediation(page: Page = activePage()): string {
  const element = page.elements.remediation;
  return element.hidden ? "" : (element.textContent ?? "");
}

export function hidden(element: HTMLElement): boolean {
  return element.hidden !== false;
}

/**
 * Each document a previous-bundle page's request reached the double with that the previous bundle does not send, per
 * page and in order: the text the double received, compared with the frozen document for the operation. An operation
 * with no frozen document is a mismatch too, so a page cannot pass by sending a document the map lacks.
 */
export function previousBundleMismatches(): string[] {
  return requireWorld().pages.flatMap((page) =>
    page.sentDocuments.flatMap(({ channel, operation, wire }) => {
      const frozen = PREVIOUS_REVISION.previousClient.documents[operation];
      if (frozen === undefined)
        return [
          `${operation} went over the ${channel} with no previous-bundle document`,
        ];
      return wire === frozen.document
        ? []
        : [
            `${operation} went over the ${channel} as text the previous bundle does not send`,
          ];
    }),
  );
}

/** The routed slot is the rolled-back one from here on: it answers from the frozen earlier schema. */
export function rollBackServer(): void {
  requireWorld().server.rollBackTo(PREVIOUS_REVISION.rolledBackSlot.schema);
}

export function server(): GraphqlServer {
  return requireWorld().server;
}

export function visitor(): Member {
  return requireWorld().visitor;
}

export function device(): Device {
  return requireWorld().device;
}

export function namespaceOf(member: Member): string {
  return `${member.id}:${ROOM_SLUG}`;
}

/**
 * Records every pending row the room renders from here on, by the client
 * id it carries -- a pending row can be reconciled away before anyone
 * looks for it.
 */
export function watchPendingRows(page: Page = activePage()): string[] {
  const seen: string[] = [];
  const observer = new page.window.MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        const row = asDouble<HTMLElement>(node);
        if (
          row.dataset?.["role"] === "family-chat-message" &&
          row.dataset["deliveryState"] !== "committed"
        ) {
          seen.push(row.dataset["messageId"] ?? "");
        }
      }
    }
  });
  observer.observe(asDouble<never>(page.elements.list), { childList: true });
  return seen;
}

/**
 * Composes and sends a message the way a member does: focus the input,
 * type, press Send. Returns the client id of the row it queued, or `null`
 * when the room refused it.
 */
export async function sendThroughComposer(
  body: string,
  page: Page = activePage(),
): Promise<string | null> {
  const queued = watchPendingRows(page);
  page.elements.input.focus();
  page.elements.input.value = "";
  typeText(body);
  await clickOn(page.elements.send);
  await waitFor(
    () => queued.length > 0 || visibleRemediation(page) !== "",
    "the composed message to be queued or refused",
  );
  return queued[0] ?? null;
}

/** What the visitor's send of `clientMessageId` committed as, if it did. */
export function committedFor(
  clientMessageId: string,
  member: Member = visitor(),
): ServerMessage | undefined {
  return server().committedFor(member.id, clientMessageId);
}

export function post(options: PostOptions): ServerMessage {
  return server().post(options);
}
