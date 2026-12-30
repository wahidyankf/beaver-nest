import { asDouble } from "../../support/boundary";
import path from "node:path";
import { createFakeClock } from "../../support/fake_clock";
import { releaseDiagramEngine } from "../../support/fake_diagram_engine";
import { createGraphqlServer } from "../../support/graphql_server";
import type { Member } from "../../support/graphql_server";
import {
  ASSETS,
  ROOM_SLUG,
  declaredRowHeights,
  declaredScrollRegions,
  resetUploadControl,
} from "./browser_room.part1";
import type {
  Device,
  FamilyChatElements,
  Page,
  World,
} from "./browser_room.part1";
import {
  APP_CSS_TEXT,
  FAKE_DIAGRAM_ENGINE,
  MISSING_DIAGRAM_ENGINE,
  bindPageState,
  createDevice,
  createWindow,
  pointerMediaQueries,
  renderedBodyHtml,
} from "./browser_room.part2";

/** The macrotask turns a page's queued work takes to drain. */
const DRAIN_TURNS = 3;

export const ROOM_TEMPLATE = path.resolve(
  ASSETS,
  "../lib/bnest_app_web/controllers/family_chat_html/room.html.heex",
);

export const HOME_TEMPLATE = path.resolve(
  ASSETS,
  "../lib/bnest_app_web/controllers/page_html/home.html.heex",
);

export const ROOM_MODULE = new URL(
  "../../../js/family_chat.js",
  import.meta.url,
).href;

export const LOGOUT_MODULE = new URL("../../../js/logout.js", import.meta.url)
  .href;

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

export const LOAD_OLDER_HEIGHT_PX = 40;

/**
 * Makes the message whose text contains `marker` `heightPx` tall (taller than the window, for a tall message).
 * @param {string} marker - Text the message contains.
 * @param {number} heightPx - The row height in pixels.
 */
export function declareTallRow(marker: string, heightPx: number): void {
  declaredRowHeights.set(marker, heightPx);
}

let world: World | null = null;

/**
 * The open scenario world, or `null` between scenarios.
 * @returns {World | null} The current world, or null.
 */
export function currentWorld(): World | null {
  return world;
}

let pageSequence = 0;

let worldSequence = 0;

let diagramEngineAvailable = true;

/**
 * Whether the pages a scenario opens can load the diagram engine. Set before the page opens: the engine address is
 * part of the document the room boots from.
 * @param {boolean} available - Whether the engine loads.
 */
export function setDiagramEngineAvailable(available: boolean): void {
  diagramEngineAvailable = available;
}

export function startWorld(): World {
  if (world) {
    throw new Error("a previous scenario's world is still open");
  }
  resetUploadControl();
  worldSequence += 1;
  diagramEngineAvailable = true;
  // A hold an earlier scenario left open would keep this scenario's engine waiting: the new world starts with it released.
  releaseDiagramEngine();
  declaredScrollRegions.clear();
  declaredRowHeights.clear();
  const created: World = {
    active: null,
    device: createDevice(),
    pages: [],
    sequence: worldSequence,
    server: createGraphqlServer({
      now: () => world?.active?.clock.now() ?? 0,
      renderBodyHtml: renderedBodyHtml,
      roomSlug: ROOM_SLUG,
    }),
    // Synthetic, per scenario (test-identities.md): never a real account,
    // and never the same one twice, so no scenario inherits another's queue.
    visitor: {
      displayName: "You",
      id: `test-user-family-chat-${worldSequence}`,
    },
  };
  world = created;
  return created;
}

export function requireWorld(): World {
  if (!world) {
    throw new Error("no scenario world: the Background did not run");
  }
  return world;
}

export function whenActive(page: Page, task: () => void): void {
  if (page.closed) {
    return;
  }
  if (world?.active === page) {
    task();
  } else {
    page.pending.push(task);
  }
}

/**
 * Time passes only when a scenario says so, but a zero-delay timer is not
 * "time passing": a browser runs `setTimeout(fn, 0)` on its next task
 * whatever the scenario is doing, so this clock does too.
 * @param {Page} page - The page whose zero-delay timers run.
 */
function runZeroDelayTimers(page: Page): void {
  const schedule = page.clock.setTimer;
  page.clock.setTimer = (fn, delayMs) => {
    const handle = schedule(fn, delayMs);
    if (delayMs <= 0) {
      setTimeout(() => {
        whenActive(page, () => {
          page.clock.advance(0);
        });
      }, 0);
    }
    return handle;
  };
}

/**
 * The style and the diagram-engine address the root layout renders into every page.
 * @param {Document} document - The page's document.
 */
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

export function newPage(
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
    activationWaiters: [],
    bundle: "current",
    clock: createFakeClock(pageSequence, clientDevice.now),
    closed: false,
    confirmAnswer: true,
    device: clientDevice,
    dialogs: [],
    document,
    elements: asDouble<FamilyChatElements>(),
    id: pageSequence,
    inflight: 0,
    kind,
    member,
    navigatedTo: null,
    pending: [],
    restoreGlobals: null,
    room: null,
    scrolledTo: [],
    sentDocuments: [],
    sockets: [],
    visibility: "visible",
    window: win,
  };
  runZeroDelayTimers(page);
  bindPageState(win, document, page);
  requireWorld().pages.push(page);
  return page;
}

/**
 * What already reached the page before the member left it (a socket frame
 * mid-render, say) finishes first, as it would in the browser's event loop
 * before the navigation runs; nothing that arrives later is processed.
 * @param {Page} page - The page being left.
 */
export async function drainEventLoop(page: Page): Promise<void> {
  if (world?.active !== page) {
    return;
  }
  for (let turn = 0; turn < DRAIN_TURNS; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }
}

export async function closeWorld(): Promise<void> {
  if (!world) {
    return;
  }
  const current = world;
  if (current.active) {
    await drainEventLoop(current.active);
  }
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
