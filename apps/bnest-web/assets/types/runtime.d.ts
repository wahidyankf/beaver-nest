import type { LiveSocket } from "phoenix_live_view";

interface LiveReloader {
  enableServerLogs: () => void;
  openEditorAtCaller: (target: Readonly<EventTarget> | null) => void;
  openEditorAtDef: (target: Readonly<EventTarget> | null) => void;
}

declare global {
  interface Window {
    liveReloader: LiveReloader;
    liveSocket: LiveSocket;
  }

  interface WindowEventMap {
    "phx:live_reload:attached": CustomEvent<LiveReloader>;
  }
}
