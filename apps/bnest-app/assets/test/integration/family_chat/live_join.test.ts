// @vitest-environment happy-dom
//
// Integration coverage for the live join: the production subscription client and the browser mount run against the
// server double's socket, so the server itself holds the join reply. Nothing in the room is stubbed except the DOM
// elements and the server.

// @scenario specs/apps/bnest/app-fe/behaviours/family_chat.feature: A message committed while the live join is pending appears once the room is ready

import { describe, expect, it, vi } from "vitest";
import { createHistory } from "../../../js/family_chat/history.js";
import { createSubscriptionClient } from "../../../js/family_chat/graphql.js";
import { mountBrowser } from "../../../js/family_chat/mount_browser.js";
import { familyChatMessagesQuery } from "../../../js/family_chat/operations.js";
import { messagesPageOf } from "../../../js/family_chat/page_source.js";
import { createRealStore } from "../../../js/family_chat/real_store.js";
import { createReconnect } from "../../../js/family_chat/reconnect.js";
import { createGraphqlServer } from "../../support/graphql_server";
import { asDouble, must } from "../../support/boundary";

vi.mock("../../../js/family_chat/push_ux.js", () => ({
  wirePushControls: () => null,
}));
vi.mock("../../../js/family_chat/mount_browser_composer.js", () => ({
  renderResumedPendingMessages: () => null,
  wireComposer: () => null,
}));
vi.mock("../../../js/family_chat/mount_browser_actions.js", () => ({
  wireMessageActions: () => null,
}));
vi.mock("../../../js/family_chat/mount_browser_reply_strip.js", () => ({
  wireReplyStrip: () => null,
}));
vi.mock("../../../js/family_chat/mount_browser_jump.js", () => ({
  wireQuoteJump: () => null,
}));
vi.mock("../../../js/diagrams/mermaid_diagrams.js", () => ({
  observeDiagrams: () => ({ disconnect: () => null }),
}));
vi.mock("../../../js/scroll_follow.js", () => ({
  createBottomFollower: () => ({ dispose: () => null }),
  scrollToNewest: () => null,
}));

const ROOM = "ruang-keluarga";
const visitor = { displayName: "You", id: "test-user-live-join-visitor" };
const ayah = { displayName: "Ayah", id: "test-user-live-join-ayah" };

// A fixed random value, so the backoff is deterministic.
const RANDOM_VALUE = 0.5;

// The room's own timers never need to fire here: the join answers at once, and no test advances time.
function inertClock(): {
  clearTimer: (handle: unknown) => void;
  now: () => number;
  random: () => number;
  setTimer: (fn: () => void, delayMs: number) => unknown;
} {
  return {
    clearTimer: (): void => {
      // Nothing is scheduled, so nothing is cleared.
    },
    now: () => 0,
    random: () => RANDOM_VALUE,
    setTimer: () => 0,
  };
}

function roleElement(role: string): HTMLElement {
  return must(
    document.querySelector<HTMLElement>(`[data-role="${role}"]`),
    role,
  );
}

interface RoomElements {
  empty: HTMLElement;
  history: HTMLElement;
  input: HTMLElement;
  list: HTMLElement;
  liveRegion: HTMLElement;
  loadOlder: HTMLElement;
  newMessages: HTMLElement;
  offlineBanner: HTMLElement;
  room: HTMLElement;
  scrollAnchor: HTMLElement;
  send: HTMLElement;
}

function mountRoomElements(): RoomElements {
  document.body.innerHTML = `
    <main data-role="family-chat-room">
      <p data-role="family-chat-offline-banner" hidden></p>
      <div data-role="family-chat-history">
        <button data-role="family-chat-load-older"></button>
        <p data-role="family-chat-empty"></p>
        <ol data-role="family-chat-message-list"></ol>
        <span data-role="family-chat-scroll-anchor"></span>
      </div>
      <button data-role="family-chat-new-messages"></button>
      <p data-role="family-chat-live-region"></p>
      <textarea data-role="family-chat-input"></textarea>
      <button data-role="family-chat-send"></button>
    </main>`;
  return {
    empty: roleElement("family-chat-empty"),
    history: roleElement("family-chat-history"),
    input: roleElement("family-chat-input"),
    list: roleElement("family-chat-message-list"),
    liveRegion: roleElement("family-chat-live-region"),
    loadOlder: roleElement("family-chat-load-older"),
    newMessages: roleElement("family-chat-new-messages"),
    offlineBanner: roleElement("family-chat-offline-banner"),
    room: roleElement("family-chat-room"),
    scrollAnchor: roleElement("family-chat-scroll-anchor"),
    send: roleElement("family-chat-send"),
  };
}

describe("the live join, through the production client and the server's socket", () => {
  it("is ready only once the join completes, and shows a message committed while it was pending", async () => {
    const elements = mountRoomElements();
    const server = createGraphqlServer({ now: () => Date.now() });
    const { connectSocket, request } = server.clientFor(visitor);
    const client = createSubscriptionClient({
      connectSocket: asDouble<never>(connectSocket),
    });
    const store = createRealStore({
      currentUserId: visitor.id,
      elements:
        asDouble<Parameters<typeof createRealStore>[0]["elements"]>(elements),
      roomSlug: ROOM,
    });
    const history = createHistory({
      fetchPage: async (cursor) => {
        const result = await request(familyChatMessagesQuery(), {
          roomSlug: ROOM,
          ...cursor,
        });
        return asDouble<never>(
          messagesPageOf(asDouble<Record<string, unknown>>(result)["data"]) ?? {
            hasNewer: false,
            hasOlder: false,
            nodes: [],
          },
        );
      },
      readMarker: {
        forget: (): void => {
          // Nothing is forgotten in this case.
        },
        lastReadId: () => null,
        remember: (): void => {
          // Nothing is remembered in this case.
        },
      },
      store: asDouble<Parameters<typeof createHistory>[0]["store"]>(store),
    });
    const room = {
      clock: inertClock(),
      history,
      outbox: {
        pauseDrain: () => null,
        reportBrowserEvent: () => null,
        resumeDrain: () => null,
      },
      push: {},
      reconnect: createReconnect({ socketClient: null }),
      request,
      roomSlug: ROOM,
      store,
      userId: visitor.id,
    };
    const rowIds = (): (string | undefined)[] =>
      [...elements.list.querySelectorAll<HTMLElement>("[data-message-id]")].map(
        (row) => row.dataset["messageId"],
      );

    server.sockets.holdJoins();
    const mounted = mountBrowser(
      asDouble<never>(room),
      asDouble<never>(elements),
      {
        subscriptionClient: asDouble<never>(client),
      },
    );
    await vi.waitFor(() => {
      expect(server.sockets.heldJoins()).toBeGreaterThan(0);
    });
    const posted = server.post({
      body: "Sent while the room was joining",
      sender: ayah,
    });

    expect(elements.room.dataset["connectionState"]).not.toBe("ready");
    server.sockets.releaseJoins();
    await mounted;

    await vi.waitFor(() => {
      expect(elements.room.dataset["connectionState"]).toBe("ready");
    });
    await vi.waitFor(() => {
      expect(rowIds()).toEqual([posted.id]);
    });
  });
});
