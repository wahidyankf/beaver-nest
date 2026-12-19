// If you want to use Phoenix channels, run `mix help phx.gen.channel`
// to get started and then uncomment the line below.
// import "./user_socket.js"

// You can include dependencies in two ways.
//
// The simplest option is to put them in assets/vendor and
// import them using relative paths:
//
//     import "../vendor/some-package.js"
//
// Alternatively, you can `pnpm add some-package --dir assets` and import
// them using a path starting with the package name:
//
//     import "some-package"
//
// If you have dependencies that try to import CSS, esbuild will generate a separate `app.css` file.
// To load it, simply add a second `<link>` to your `root.html.heex` file.

// Include phoenix_html to handle method=PUT/DELETE in forms and buttons.
import "phoenix_html";
// Establish Phoenix Socket and LiveView configuration.
import { Socket } from "phoenix";
import { LiveSocket } from "phoenix_live_view";
import { hooks as colocatedHooks } from "phoenix-colocated/bnest_app";
import topbar from "../vendor/topbar";
import { BrowserImport } from "./browser_import";
import { initializeIdentitySetup } from "./identity_setup";
import { celebrateSifatAnswer } from "./sifat_celebration";
import { SifatHistory } from "./sifat_history";
import { initRoomFromDocument } from "./family_chat.js";
import { wireLogoutQueueClearing } from "./logout.js";
import { ChatDiagrams } from "./diagrams/chat_diagrams_hook.js";
import { SifatSwipe } from "./sifat_swipe.js";
import { installComposerKeys, keepFocusOnSendPress } from "./chat_keys.js";
import { ChatComposer } from "./codex_composer_hook.js";
import { installChatControls, keepOptionsState } from "./chat_controls.js";
import { installChatAttach, keepAttachState } from "./chat_attach.js";
import { keepConversationDrawerState } from "./conversation_drawer.js";
import { installVisualViewportHeight } from "./viewport_height.js";

const csrfToken = document
  .querySelector("meta[name='csrf-token']")
  ?.getAttribute("content");

if (!csrfToken) {
  throw new Error("Missing CSRF token meta tag");
}

const chatStorageKey = "bnest.chat.v1";
const sifatAllahStorageKey = "bnest.sifat-allah.v1";
const browserPersistenceEnabled =
  document.documentElement.dataset["browserPersistence"] === "true";

initializeIdentitySetup();
// Soft keyboard: the room heights follow the visible area through `--vvh` (ADR 005, decision 5).
installVisualViewportHeight();
// Family chat (tech-doc 005/007): runs only when the route's DOM shell is present.
void initRoomFromDocument();
wireLogoutQueueClearing();

const storedChat = () => {
  if (!browserPersistenceEnabled) {
    return "";
  }

  try {
    return globalThis.window.sessionStorage.getItem(chatStorageKey) ?? "";
  } catch {
    return "";
  }
};

/** @param {unknown} snapshot */
const persistChat = (snapshot) => {
  if (!browserPersistenceEnabled) {
    return;
  }

  try {
    globalThis.window.sessionStorage.setItem(
      chatStorageKey,
      JSON.stringify(snapshot),
    );
  } catch {
    // Storage can be unavailable in privacy-restricted browser contexts.
  }
};

const clearStoredChat = () => {
  if (!browserPersistenceEnabled) {
    return;
  }

  try {
    globalThis.window.sessionStorage.removeItem(chatStorageKey);
  } catch {
    // Clearing the server-side view must still succeed when storage is unavailable.
  }
};

const storedSifatAllah = () => {
  if (!browserPersistenceEnabled) {
    return "";
  }

  try {
    return globalThis.window.localStorage.getItem(sifatAllahStorageKey) ?? "";
  } catch {
    return "";
  }
};

/** @param {unknown} snapshot */
const persistSifatAllah = (snapshot) => {
  if (!browserPersistenceEnabled) {
    return;
  }

  try {
    globalThis.window.localStorage.setItem(
      sifatAllahStorageKey,
      JSON.stringify(snapshot),
    );
  } catch {
    // The learning flow still works when browser storage is unavailable.
  }
};

const liveSocket = new LiveSocket("/live", Socket, {
  // A patch rebuilds server-rendered attributes; the keepers carry the open Options panel and the open
  // conversation drawer across it (ADR 005).
  dom: {
    onBeforeElUpdated: (from, to) => {
      keepOptionsState(from, to);
      keepAttachState(from, to);
      keepConversationDrawerState(from, to);
    },
  },
  hooks: {
    ...colocatedHooks,
    BrowserImport,
    ChatComposer,
    ChatDiagrams,
    SifatHistory,
    SifatSwipe,
  },
  longPollFallbackMs: 2500,
  params: () => ({
    _csrf_token: csrfToken,
    chat: storedChat(),
    sifat_allah: storedSifatAllah(),
  }),
});

globalThis.window.addEventListener("phx:persist-chat", (event) => {
  if (event instanceof CustomEvent) {
    persistChat(event.detail);
  }
});

globalThis.window.addEventListener("phx:clear-chat-storage", () => {
  clearStoredChat();
});

globalThis.window.addEventListener("phx:persist-sifat-allah", (event) => {
  if (event instanceof CustomEvent) {
    persistSifatAllah(event.detail);
  }
});

globalThis.window.addEventListener("phx:sifat-celebrate", celebrateSifatAnswer);

// The Codex message box's Enter and Shift+Enter follow the visitor's primary pointer, never the screen width (chat_keys.js, ADR 005).
installComposerKeys(globalThis.window, globalThis.window);
keepFocusOnSendPress(globalThis.window);
installChatControls(document);
installChatAttach(document);

/** @returns {Promise<void>} */
const registerServiceWorker = async () => {
  try {
    await navigator.serviceWorker.register("/service-worker.js");
  } catch {
    // Installation remains available when a browser disables service workers.
  }
};

if ("serviceWorker" in navigator) {
  globalThis.window.addEventListener(
    "load",
    () => {
      void registerServiceWorker();
    },
    { once: true },
  );
}

// Show progress bar on live navigation and form submits, after this many milliseconds.
const TOPBAR_DELAY_MS = 300;
topbar.config({ barColors: { 0: "#29d" }, shadowColor: "rgba(0, 0, 0, .3)" });
globalThis.window.addEventListener("phx:page-loading-start", (_info) =>
  topbar.show(TOPBAR_DELAY_MS),
);
globalThis.window.addEventListener("phx:page-loading-stop", (_info) =>
  topbar.hide(),
);

// Connect if there are any LiveViews on the page
liveSocket.connect();

// Expose liveSocket on window for web console debug logs and latency simulation:
// >> liveSocket.enableDebug()
// >> liveSocket.enableLatencySim(1000)  // enabled for duration of browser session
// >> liveSocket.disableLatencySim()
globalThis.window.liveSocket = liveSocket;

if (process.env["NODE_ENV"] === "development") {
  globalThis.window.addEventListener(
    "phx:live_reload:attached",
    ({ detail: reloader }) => {
      // Enable server log streaming to client.
      // Disable with reloader.disableServerLogs()
      reloader.enableServerLogs();

      // Open configured PLUG_EDITOR at file:line of the clicked element's HEEx component
      //
      //   * click with "c" key pressed to open at caller location
      //   * click with "d" key pressed to open at function component definition location
      /** @type {string | null} */
      let keyDown = null;
      globalThis.window.addEventListener("keydown", (e) => (keyDown = e.key));
      globalThis.window.addEventListener("keyup", (_e) => (keyDown = null));
      globalThis.window.addEventListener(
        "click",
        (e) => {
          if (keyDown === "c") {
            e.preventDefault();
            e.stopImmediatePropagation();
            reloader.openEditorAtCaller(e.target);
          } else if (keyDown === "d") {
            e.preventDefault();
            e.stopImmediatePropagation();
            reloader.openEditorAtDef(e.target);
          }
        },
        true,
      );

      globalThis.window.liveReloader = reloader;
    },
  );
}
