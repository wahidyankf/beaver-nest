// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/browser_import.js`: the hook reports the
// browser sources on mount and removes only known keys the server accepts.

import { asDouble } from "../support/boundary";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrowserImport } from "../../js/browser_import.js";

import { present } from "../support/guards";

/**
 * The imports-accepted handler the browser import registers; it must be registered.
 *
 * @param {Readonly<Record<string, T | undefined>>} handlers - The handlers the browser import registered, by event name.
 * @returns {T} The imports-accepted handler.
 */
function acceptHandlerOf<T>(
  handlers: Readonly<Record<string, T | undefined>>,
): T {
  return present(handlers["imports-accepted"], "no imports-accepted handler");
}

/**
 * The key stored at `index`, or null when the store holds fewer keys.
 *
 * @param {Iterable<string>} keys - The keys in the store.
 * @param {number} index - The position to read.
 * @returns {string | null} The key, or null.
 */
function keyAt(keys: Iterable<string>, index: number): string | null {
  return [...keys][index] ?? null;
}

interface Hook {
  pushEvent: (event: string, payload: unknown) => void;
  handleEvent: (event: string, cb: (payload: never) => void) => void;
}

function mounted(storage: Readonly<Record<string, string>>): {
  pushed: { event: string; payload: unknown }[];
  handlers: Record<string, (payload: never) => void>;
} {
  const pushed: { event: string; payload: unknown }[] = [];
  const handlers: Record<string, (payload: never) => void> = {};
  const hook: Hook = {
    handleEvent: (event, handler) => {
      handlers[event] = handler;
    },
    pushEvent: (event, payload) => {
      pushed.push({ event, payload });
    },
  };
  globalThis.sessionStorage.clear();
  globalThis.localStorage.clear();
  for (const [key, value] of Object.entries(storage)) {
    if (key.startsWith("session:")) {
      globalThis.sessionStorage.setItem(key.slice("session:".length), value);
    } else {
      globalThis.localStorage.setItem(key, value);
    }
  }
  const onMount = asDouble<((this: Hook) => void) | undefined>(
    BrowserImport.mounted,
  );
  if (!onMount) {
    throw new Error("no mounted hook");
  }
  onMount.call(hook);
  return { handlers, pushed };
}

afterEach(() => {
  globalThis.sessionStorage.clear();
  globalThis.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("BrowserImport: reading stored keys", () => {
  // @scenario specs/apps/bnest/app-fe/behaviours/centralized_data.feature: The migration page lists each recognized browser source
  it("reports every source with its presence on mount", () => {
    const { pushed } = mounted({
      "phx:theme": "dark",
      "session:bnest.chat.v1": "{}",
    });

    expect(pushed).toHaveLength(1);
    expect(pushed[0]?.event).toBe("browser-sources");
    const { sources } = asDouble<{
      sources: { storageKey: string; present: boolean }[];
    }>(pushed[0]?.payload);
    expect(sources.map((s) => [s.storageKey, s.present])).toEqual([
      ["bnest.chat.v1", true],
      ["bnest.sifat-allah.v1", false],
      ["phx:theme", true],
    ]);
  });
  // @scenario specs/apps/bnest/app-fe/behaviours/centralized_data.feature: Accepted browser import clears only the accepted browser key
  it("clears only the accepted browser key and keeps any unrelated key", () => {
    const { handlers } = mounted({
      "session:bnest.chat.v1": "{}",
      "session:unrelated-key": "keep me",
      "unrelated-local": "keep me too",
    });
    const accept = acceptHandlerOf(handlers);

    accept(asDouble<never>({ storageKeys: ["bnest.chat.v1"] }));

    expect(globalThis.sessionStorage.getItem("bnest.chat.v1")).toBeNull();
    expect(globalThis.sessionStorage.getItem("unrelated-key")).toBe("keep me");
    expect(globalThis.localStorage.getItem("unrelated-local")).toBe(
      "keep me too",
    );
  });
});

describe("BrowserImport: removing keys and failing storage", () => {
  it("removes an accepted key and ignores unknown or malformed payloads", () => {
    globalThis.localStorage.setItem("phx:theme", "dark");
    const { handlers } = mounted({});
    const accept = acceptHandlerOf(handlers);

    const malformedKey = 42;
    accept(
      asDouble<never>({
        storageKeys: ["phx:theme", "unknown-key", malformedKey],
      }),
    );
    expect(globalThis.localStorage.getItem("phx:theme")).toBeNull();

    expect(() => {
      accept(asDouble<never>({}));
    }).not.toThrow();
    expect(() => {
      accept(asDouble<never>({ storageKeys: "phx:theme" }));
    }).not.toThrow();
  });
  it("reports a missing source as absent when storage throws", () => {
    const entries = new Map<string, string>();
    const calls: string[] = [];
    vi.stubGlobal("sessionStorage", {
      clear: () => {
        entries.clear();
      },
      getItem: (key: string) => {
        calls.push(key);
        throw new Error("denied");
      },
      key: (index: number) => keyAt(entries.keys(), index),
      get length() {
        return entries.size;
      },
      removeItem: (key: string) => {
        entries.delete(key);
      },
      setItem: (key: string, value: string) => {
        entries.set(key, value);
      },
    });
    try {
      const { pushed } = mounted({});
      const { sources } = asDouble<{ sources: { present: boolean }[] }>(
        pushed[0]?.payload,
      );
      expect(calls).toEqual(["bnest.chat.v1"]);
      expect(sources[0]?.present).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
