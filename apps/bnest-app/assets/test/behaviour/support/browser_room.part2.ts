import { asDouble } from "../../support/boundary";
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
import { recallOr } from "./scenario_memory";
import {
  ASSETS,
  RENDERED_BODY_HTML,
  createDevicePersistence,
  here,
} from "./browser_room.part1";
import type { Device, Page } from "./browser_room.part1";

const APP_CSS = path.resolve(ASSETS, "css/app.css");

// The Bnest tokens and the shared Markdown rules are imported by app.css, so the page carries them too.
const CHAT_SHARED_CSS = path.resolve(ASSETS, "css/chat_shared.css");

// The address the root layout gives the diagram engine (`bnest-diagram-engine`). A test page loads a stand-in for
// the bundled engine; a scenario where the engine cannot load points the page at a module that does not exist.
export const FAKE_DIAGRAM_ENGINE = path.resolve(
  here,
  "../../support/fake_diagram_engine.ts",
);

export const MISSING_DIAGRAM_ENGINE = path.resolve(
  here,
  "../../support/missing_diagram_engine.ts",
);

export const ORIGIN = "https://bnest.test";

export const APP_CSS_TEXT = [CHAT_SHARED_CSS, APP_CSS]
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");

export function renderedBodyHtml(body: string): string | null {
  return Object.hasOwn(RENDERED_BODY_HTML, body)
    ? (RENDERED_BODY_HTML[body] ?? null)
    : null;
}

export function createDevice(): Device {
  return {
    clipboard: { refuse: false, writes: [] },
    now: 1_767_225_600_000,
    online: true,
    persistence: createDevicePersistence(),
    push: "unsupported",
    pushUnsubscribes: 0,
    readStorage: new Map(),
    reducedMotion: false,
    serviceWorker: null,
    viewport: { deviceScaleFactor: 1, height: 800, width: 1280 },
  };
}

export function createWindow(clientDevice: Device, pathname: string): Window {
  return new Window({
    settings: {
      device: {
        prefersReducedMotion: clientDevice.reducedMotion
          ? "reduce"
          : "no-preference",
      },
      disableJavaScriptFileLoading: true,
      navigation: { disableMainFrameNavigation: true },
      viewport: {
        devicePixelRatio: clientDevice.viewport.deviceScaleFactor,
        height: clientDevice.viewport.height,
        width: clientDevice.viewport.width,
      },
    },
    url: `${ORIGIN}${pathname}`,
  });
}

/**
 * The pointer media queries the device answers, which the family pointer steps set (ADR 005, decision 1).
 * @returns {Window["matchMedia"]} The matchMedia double.
 */
export function pointerMediaQueries(): Window["matchMedia"] {
  // The pointer the device reports is the one the family pointer steps set (ADR 005, decision 1): a touch pointer
  // sends on Shift+Enter, a fine pointer on Enter. The room reads it at each key press, never the window size.
  return asDouble<Window["matchMedia"]>((query: string) => {
    // Only the pointer queries are evaluated; any other query throws rather than answering false (round 3).
    if (query === "(display-mode: standalone)") {
      return asDouble<MediaQueryList>({
        addEventListener() {
          // The double's media query never changes, so no listener is ever called.
        },
        matches: false,
        media: query,
        removeEventListener() {
          // The double's media query never changes, so no listener is ever called.
        },
      });
    }
    if (!/^\(pointer: (?:coarse|fine)\)$/u.test(query)) {
      throw new Error(`the matchMedia double does not evaluate ${query}`);
    }
    return {
      addEventListener() {
        // The double's media query never changes, so no listener is ever called.
      },
      matches: query === "(pointer: coarse)" && recallOr("familyCoarse", false),
      media: query,
      removeEventListener() {
        // The double's media query never changes, so no listener is ever called.
      },
    };
  });
}

/**
 * The browser dialog and visibility state a page reads, bound to the page the member answers for.
 * @param {ReturnType<typeof createWindow>} win - The page's window.
 * @param {Document} document - The page's document.
 * @param {Page} page - The page the state belongs to.
 */
export function bindPageState(
  win: ReturnType<typeof createWindow>,
  document: Document,
  page: Page,
): void {
  // The browser's modal dialog, answered by the member: the page sees only
  // the answer, as it would in a browser.
  Object.defineProperty(win, "confirm", {
    configurable: true,
    value: (message: string) => {
      page.dialogs.push(message);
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
