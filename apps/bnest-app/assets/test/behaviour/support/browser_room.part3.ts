import { asDouble } from "../../support/boundary";
import path from "node:path";
import { createFakeClock } from "../../support/fake_clock";
import { releaseDiagramEngine } from "../../support/fake_diagram_engine";
import { createGraphqlServer, type Member } from "../../support/graphql_server";
import {
  ASSETS,
  type Device,
  type FamilyChatElements,
  type Page,
  ROOM_SLUG,
  type World,
  declaredRowHeights,
  declaredScrollRegions,
  resetUploadControl,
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

/** Makes the message whose text contains `marker` `heightPx` tall (taller than the window, for a tall message). */
export function declareTallRow(marker: string, heightPx: number): void {
  declaredRowHeights.set(marker, heightPx);
}

export let world: World | null = null;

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

export function whenActive(page: Page, task: () => void): void {
  if (page.closed) return;
  if (world?.active === page) task();
  else page.pending.push(task);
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

/**
 * What already reached the page before the member left it (a socket frame
 * mid-render, say) finishes first, as it would in the browser's event loop
 * before the navigation runs; nothing that arrives later is processed.
 */
export async function drainEventLoop(page: Page): Promise<void> {
  if (world?.active !== page) return;
  for (let turn = 0; turn < 3; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }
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
