// Plain Vitest unit coverage for `js/family_chat/history.js`: which page of
// a room gets loaded, around which cursor, and when this member's read
// position moves. The Gherkin scenarios cover the journeys; this file pins
// the exact cursors sent to the server (the part a rendered assertion cannot
// see) and the branches those journeys do not reach -- a stale position, a
// window that stops short of the newest message, and jumping back to it.

import type { LoadResult } from "../../../js/family_chat/history.js";
import type { JumpResult } from "../../../js/family_chat/jump_to_message.js";
import type { HistoryStore } from "../../support/history_store";
import { describe, expect, it } from "vitest";
import { createHistory } from "../../../js/family_chat/history.js";
import {
  CONTEXT_PAGE_SIZE,
  MESSAGE_PAGE_SIZE,
} from "../../../js/family_chat/page_source.js";
import {
  createMemoryReadStorage,
  createReadMarker,
} from "../../../js/family_chat/read_marker.js";
import { createHistoryStore } from "../../support/history_store";
import {
  buildTestMessages,
  createTestPageSource,
} from "../../support/page_source";

interface Cursor {
  beforeId?: string | null;
  afterId?: string | null;
  limit: number;
}

interface RoomWithResult {
  cursors: Cursor[];
  history: {
    jumpToMessage: (messageId: string) => Promise<JumpResult>;
    loadNewer: () => Promise<string | null>;
    loadOlder: () => Promise<void>;
    jumpToLatest: () => Promise<LoadResult>;
    noteArrival: () => void;
    reportScrolledToBottom: () => Promise<string | null>;
    loadInitial: () => Promise<LoadResult>;
  };
  pageSource: ReturnType<typeof createTestPageSource>;
  readMarker: {
    lastReadId: () => string | null;
    remember: (messageId: string | null) => void;
    forget: () => void;
  };
  store: HistoryStore;
}

function roomWith(
  messageCount: number,
  lastReadId: string | null,
): RoomWithResult {
  const pageSource = createTestPageSource(
    buildTestMessages({ body: "Message", count: messageCount, startId: 1 }),
  );
  const readMarker = createReadMarker({
    roomSlug: "ruang-keluarga",
    storage: createMemoryReadStorage(),
    userId: "test-user-family-chat",
  });
  if (lastReadId !== null) {
    readMarker.remember(lastReadId);
  }
  const store = createHistoryStore();
  const cursors: Cursor[] = [];
  const history = createHistory({
    fetchPage: async (cursor: Readonly<Cursor>) => {
      cursors.push(cursor);
      return pageSource.fetchPage(cursor);
    },
    readMarker,
    store,
  });
  return { cursors, history, pageSource, readMarker, store };
}

// Room sizes, in messages: fewer than a page, a page and a bit, and several pages.
const FEW = 30;
const JUST_OVER_A_PAGE = 60;
const OVER_A_PAGE = 80;
const SEVERAL_PAGES = 140;
// Room sizes in whole pages.
const PAGES = { five: 5, six: 6, three: 3, twelve: 12, two: 2 };
const TWO_PAGES = MESSAGE_PAGE_SIZE * PAGES.two;
const THREE_PAGES = MESSAGE_PAGE_SIZE * PAGES.three;
const FIVE_PAGES = MESSAGE_PAGE_SIZE * PAGES.five;
const SIX_PAGES = MESSAGE_PAGE_SIZE * PAGES.six;
const TWELVE_PAGES = MESSAGE_PAGE_SIZE * PAGES.twelve;
// The read position of a member far behind the newest message.
const READ_UP_TO = 10;
// A jump loads at most five pages.
const JUMP_PAGE_BUDGET = 5;

describe("createHistory: first load", () => {
  it("opens a room this device has never read at the newest page", async () => {
    const { cursors, history, store, readMarker } = roomWith(OVER_A_PAGE, null);
    const result = await history.loadInitial();

    expect(result.mode).toBe("latest");
    expect(cursors).toEqual([{ limit: MESSAGE_PAGE_SIZE }]);
    expect(store.newestId()).toBe("80");
    expect(store.unreadDividerBeforeId()).toBeNull();
    // Landing on the newest message is itself reading it.
    expect(readMarker.lastReadId()).toBe("80");
  });
  it("asks for earlier context before the first unread message, not before the last read one", async () => {
    const { cursors, history, store } = roomWith(JUST_OVER_A_PAGE, "50");
    const result = await history.loadInitial();

    expect(result.mode).toBe("resumed");
    expect(cursors).toEqual([
      { afterId: "50", limit: MESSAGE_PAGE_SIZE },
      { beforeId: "51", limit: CONTEXT_PAGE_SIZE },
    ]);
    // `beforeId: "51"` is what keeps message 50 -- the one this member
    // stopped on -- on screen above the marker.
    expect(store.unreadDividerBeforeId()).toBe("51");
    expect(store.firstMessageInViewId()).toBe("51");
    expect(store.contextCount()).toBe(CONTEXT_PAGE_SIZE);
  });
  it("does not treat a resumed window as read", async () => {
    const { history, readMarker } = roomWith(JUST_OVER_A_PAGE, "50");
    await history.loadInitial();
    expect(readMarker.lastReadId()).toBe("50");
  });
  it("falls back to the newest page when the stored position is unknown here", async () => {
    const { cursors, history, store, readMarker } = roomWith(FEW, "9999");
    const result = await history.loadInitial();

    expect(result.mode).toBe("latest");
    expect(cursors).toEqual([
      { afterId: "9999", limit: MESSAGE_PAGE_SIZE },
      { limit: MESSAGE_PAGE_SIZE },
    ]);
    expect(store.newestId()).toBe("30");
    expect(readMarker.lastReadId()).toBe("9999");
  });
});

describe("createHistory: paging and the read position", () => {
  it("stops short of the newest message when more is unread than one page holds", async () => {
    const { history, store } = roomWith(SEVERAL_PAGES, String(READ_UP_TO));
    await history.loadInitial();

    expect(store.hasNewer()).toBe(true);
    expect(store.newestId()).toBe(String(READ_UP_TO + MESSAGE_PAGE_SIZE));
  });
  it("loads the next page instead of recording a read position at the end of a partial window", async () => {
    const { history, store, readMarker } = roomWith(
      SEVERAL_PAGES,
      String(READ_UP_TO),
    );
    await history.loadInitial();

    await history.reportScrolledToBottom();

    expect(store.newestId()).toBe(String(READ_UP_TO + TWO_PAGES));
    // Nothing was marked read: the member reached the end of what was
    // loaded, not the end of the conversation.
    expect(readMarker.lastReadId()).toBe("10");
  });
  it("records the read position once the window really does reach the newest message", async () => {
    const { history, readMarker, store } = roomWith(JUST_OVER_A_PAGE, "50");
    await history.loadInitial();

    await history.reportScrolledToBottom();

    expect(store.hasNewer()).toBe(false);
    expect(readMarker.lastReadId()).toBe("60");
  });
  it("jumps back to the newest page from a partial window", async () => {
    const { history, readMarker, store } = roomWith(
      SEVERAL_PAGES,
      String(READ_UP_TO),
    );
    await history.loadInitial();

    await history.jumpToLatest();

    expect(store.hasNewer()).toBe(false);
    expect(store.unreadDividerBeforeId()).toBeNull();
    expect(store.newestId()).toBe("140");
    expect(readMarker.lastReadId()).toBe("140");
  });
});

describe("createHistory: paging back and arrivals", () => {
  it("pages earlier history from the oldest message it has", async () => {
    const { cursors, history, store } = roomWith(SEVERAL_PAGES, null);
    await history.loadInitial();
    const oldest = store.oldestId();

    await history.loadOlder();

    expect(cursors.at(-1)).toEqual({
      beforeId: oldest,
      limit: MESSAGE_PAGE_SIZE,
    });
    expect(store.hasOlder()).toBe(true);
  });
  it("only counts an arrival as read when the member is at the bottom", async () => {
    const { history, readMarker, store } = roomWith(JUST_OVER_A_PAGE, "50");
    await history.loadInitial();

    // Resumed above the newest message: an arrival is not read.
    history.noteArrival();
    expect(readMarker.lastReadId()).toBe("50");

    store.scrolledToBottom();
    history.noteArrival();
    expect(readMarker.lastReadId()).toBe("60");
  });
  it("does nothing when asked for a newer page it knows does not exist", async () => {
    const { cursors, history } = roomWith(FEW, null);
    await history.loadInitial();
    const before = cursors.length;

    await history.loadNewer();

    expect(cursors.length).toBe(before);
  });
});

describe("jumping to a quoted message: fetching", () => {
  it("does not fetch when the target is already in the window", async () => {
    const { cursors, history, store } = roomWith(FEW, null);
    await history.loadInitial();
    cursors.length = 0;

    const result = await history.jumpToMessage("12");

    expect(result).toEqual({ found: true, pagesLoaded: 0, remediation: null });
    expect(cursors).toEqual([]);
    expect(store.hasRendered("12")).toBe(true);
  });
  it("loads exactly the pages it needs for a target two pages up", async () => {
    const { cursors, history, store } = roomWith(THREE_PAGES, null);
    await history.loadInitial();
    cursors.length = 0;
    // Two pages above the loaded window: the oldest rendered message is
    // MESSAGE_PAGE_SIZE * 2 + 1, so anything at or below MESSAGE_PAGE_SIZE
    // is two pages back.
    const target = String(MESSAGE_PAGE_SIZE);
    const pagesUp = 2;

    const result = await history.jumpToMessage(target);

    expect(result.found).toBe(true);
    expect(result.pagesLoaded).toBe(pagesUp);
    expect(cursors).toHaveLength(pagesUp);
    expect(store.hasRendered(target)).toBe(true);
  });
  it("requests at most five pages, then says so out loud", async () => {
    const { cursors, history, store } = roomWith(TWELVE_PAGES, null);
    await history.loadInitial();
    cursors.length = 0;

    const result = await history.jumpToMessage("1");

    expect(result.found).toBe(false);
    expect(result.pagesLoaded).toBe(JUMP_PAGE_BUDGET);
    expect(cursors).toHaveLength(JUMP_PAGE_BUDGET);
    expect(result.remediation).toBe("That message is too far back to jump to.");
    expect(store.hasRendered("1")).toBe(false);
  });
});

describe("jumping to a quoted message: keeping the window", () => {
  it("leaves the unread divider and hasNewer alone on every path", async () => {
    for (const [messageCount, target] of [
      [FEW, "12"],
      [THREE_PAGES, String(MESSAGE_PAGE_SIZE)],
      [TWELVE_PAGES, "1"],
    ] as const) {
      const { history, store } = roomWith(messageCount, "5");
      // oxlint-disable-next-line eslint/no-await-in-loop -- each result is recorded in order and feeds the next step
      await history.loadInitial();
      const dividerBefore = store.unreadDividerBeforeId();
      const hasNewerBefore = store.hasNewer();

      // oxlint-disable-next-line eslint/no-await-in-loop -- each result is recorded in order and feeds the next step
      await history.jumpToMessage(target);

      // A jump is navigation, not reading: moving the divider would tell the
      // member they had read messages they only scrolled past.
      expect(store.unreadDividerBeforeId()).toBe(dividerBefore);
      expect(store.hasNewer()).toBe(hasNewerBefore);
    }
  });
  it("does not move the stored read position", async () => {
    const { history, readMarker } = roomWith(THREE_PAGES, "5");
    await history.loadInitial();
    const before = readMarker.lastReadId();

    await history.jumpToMessage(String(MESSAGE_PAGE_SIZE));

    expect(readMarker.lastReadId()).toBe(before);
  });
  it("stops early rather than spending its whole budget once the target arrives", async () => {
    const { cursors, history } = roomWith(SIX_PAGES, null);
    await history.loadInitial();
    cursors.length = 0;

    const result = await history.jumpToMessage(String(FIVE_PAGES));

    expect(result.found).toBe(true);
    expect(cursors).toHaveLength(1);
  });
});
