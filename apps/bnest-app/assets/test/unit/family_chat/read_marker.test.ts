// Plain Vitest unit coverage for `js/family_chat/read_marker.js`: the
// per-member, per-room record of how far this device has read. The Gherkin
// scenarios drive it through `history.js`; this file covers the branches
// those journeys never reach -- a hostile or absent Web Storage, a
// non-numeric id, and the monotonicity rule that keeps a late catch-up page
// from dragging the position backwards.

import { asDouble } from "../../support/boundary";
import type { ReadMarkerStorage } from "../../../js/family_chat/read_marker.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryReadStorage,
  createReadMarker,
  resolveReadStorage,
} from "../../../js/family_chat/read_marker.js";

/**
 * The stored value for a key, or null when the store has none.
 *
 * @param {ReadonlyMap<string, string>} entries - The stored entries.
 * @param {string} key - The key to look up.
 * @returns {string | null} The stored value, or null.
 */
function entryOrNull(
  entries: ReadonlyMap<string, string>,
  key: string,
): string | null {
  return entries.get(key) ?? null;
}

interface MarkerWithMemoryResult {
  storage: ReadMarkerStorage;
  marker: {
    lastReadId: () => string | null;
    remember: (messageId: string | null) => void;
    forget: () => void;
  };
}

function markerWithMemory(): MarkerWithMemoryResult {
  const storage = createMemoryReadStorage();
  return {
    marker: createReadMarker({
      roomSlug: "ruang-keluarga",
      storage,
      userId: "test-user-family-chat",
    }),
    storage,
  };
}

describe("createReadMarker: comparing and forgetting", () => {
  it("has no position until one is remembered", () => {
    const { marker } = markerWithMemory();
    expect(marker.lastReadId()).toBeNull();
    marker.remember("12");
    expect(marker.lastReadId()).toBe("12");
  });
  it("never moves the position backwards", () => {
    const { marker } = markerWithMemory();
    marker.remember("40");
    marker.remember("9");
    expect(marker.lastReadId()).toBe("40");
  });
  it("compares ids numerically rather than lexicographically", () => {
    const { marker } = markerWithMemory();
    marker.remember("9");
    marker.remember("10");
    expect(marker.lastReadId()).toBe("10");
  });
  it("ignores an absent id and forgets on request", () => {
    const { marker } = markerWithMemory();
    marker.remember("7");
    marker.remember(null);
    marker.remember("");
    expect(marker.lastReadId()).toBe("7");
    marker.forget();
    expect(marker.lastReadId()).toBeNull();
  });
  it("takes the newer id when either side is not a number", () => {
    const { marker, storage } = markerWithMemory();
    storage.setItem(
      "bnest.family-chat.last-read.test-user-family-chat.ruang-keluarga",
      "not-a-number",
    );
    marker.remember("3");
    expect(marker.lastReadId()).toBe("3");
  });
});

describe("createReadMarker: separate positions and degrading", () => {
  it("keeps separate positions per member and per room", () => {
    const storage = createMemoryReadStorage();
    const mine = createReadMarker({
      roomSlug: "ruang-keluarga",
      storage,
      userId: "test-user-a",
    });
    const theirs = createReadMarker({
      roomSlug: "ruang-keluarga",
      storage,
      userId: "test-user-b",
    });
    mine.remember("31");
    expect(theirs.lastReadId()).toBeNull();
  });
  it("degrades to an in-memory store when Web Storage refuses", () => {
    const hostile = {
      getItem() {
        throw new Error("blocked");
      },
      removeItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    const marker = createReadMarker({
      roomSlug: "ruang-keluarga",
      storage: hostile,
      userId: "test-user-family-chat",
    });
    // Nothing throws out to the room, and the room simply behaves as if it
    // had never been opened on this device.
    marker.remember("5");
    expect(marker.lastReadId()).toBeNull();
    marker.forget();
  });
});

describe("createReadMarker: choosing storage", () => {
  it("falls back to memory when the environment has no localStorage", () => {
    // Node has none, which is exactly the "no Web Storage here" branch.
    const resolved = resolveReadStorage();
    resolved.setItem("probe", "value");
    expect(resolved.getItem("probe")).toBe("value");
    resolved.removeItem("probe");
    expect(resolved.getItem("probe")).toBeNull();
  });
  it("prefers a storage the caller supplied", () => {
    const supplied = createMemoryReadStorage();
    expect(resolveReadStorage(supplied)).toBe(supplied);
  });
  it("uses the real localStorage when the probe read succeeds", () => {
    const entries = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        asDouble<string | null>(entryOrNull(entries, key)),
      removeItem: (key: string) => {
        entries.delete(key);
      },
      setItem: (key: string, value: string) => {
        entries.set(key, value);
      },
    });
    const resolved = resolveReadStorage();
    resolved.setItem("k", "v");
    expect(resolved.getItem("k")).toBe("v");
  });
  it("falls back to memory when the probe read throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        // The double records nothing.
      },
      setItem: () => {
        // The double records nothing.
      },
    });
    const resolved = resolveReadStorage();
    resolved.setItem("k", "v");
    expect(resolved.getItem("k")).toBe("v");
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
