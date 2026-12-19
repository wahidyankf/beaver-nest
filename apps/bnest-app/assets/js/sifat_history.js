const sifatHistoryStateKey = "bnestSifatMode";

/**
 * The Sifat mode a history entry's state records, or null when it records none.
 * @param {unknown} state - a history entry's state, which another script may have written
 * @returns {unknown}
 */
const sifatModeOf = (state) =>
  typeof state === "object" && state !== null && sifatHistoryStateKey in state
    ? state[sifatHistoryStateKey]
    : null;

/**
 * @param {"mission" | "active"} mode
 * @returns {Record<string, unknown>}
 */
const sifatHistoryState = (mode) => {
  /** @type {unknown} */
  const current = globalThis.window.history.state;
  return {
    ...(typeof current === "object" && current !== null ? current : {}),
    [sifatHistoryStateKey]: mode,
  };
};

/**
 * @typedef {{
 *   onHistoryEntry: () => void,
 *   onHistoryBack: () => void,
 *   onPopState: (event: PopStateEvent) => void
 * }} SifatHistoryState
 */

/** @type {import("phoenix_live_view").Hook<SifatHistoryState>} */
export const SifatHistory = {
  destroyed() {
    globalThis.window.removeEventListener(
      "phx:sifat-history-entry",
      this.onHistoryEntry,
    );
    globalThis.window.removeEventListener(
      "phx:sifat-history-back",
      this.onHistoryBack,
    );
    globalThis.window.removeEventListener("popstate", this.onPopState);
  },

  mounted() {
    if (!sifatModeOf(globalThis.window.history.state)) {
      globalThis.window.history.replaceState(
        sifatHistoryState("mission"),
        "",
        globalThis.window.location.href,
      );
    }

    this.onHistoryEntry = () => {
      globalThis.window.history.pushState(
        sifatHistoryState("active"),
        "",
        globalThis.window.location.href,
      );
    };

    this.onHistoryBack = () => {
      if (sifatModeOf(globalThis.window.history.state) === "active") {
        globalThis.window.history.back();
      } else {
        void this.pushEvent("dashboard", {});
      }
    };

    /** @param {PopStateEvent} event */
    this.onPopState = (event) => {
      if (sifatModeOf(event.state) === "mission") {
        void this.pushEvent("dashboard", {});
      }
    };

    globalThis.window.addEventListener(
      "phx:sifat-history-entry",
      this.onHistoryEntry,
    );
    globalThis.window.addEventListener(
      "phx:sifat-history-back",
      this.onHistoryBack,
    );
    globalThis.window.addEventListener("popstate", this.onPopState);
  },
};
