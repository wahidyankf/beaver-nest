// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the browser mount's guards (`js/family_chat/mount_browser*.js`): a page with no room,
// a quote whose message is not on the page, a room without a reply target, subscription pushes that carry no new
// message, and a discard the outbox refuses. The room parts are doubles that record what was asked of them.

import { afterEach, describe, expect, it, vi } from "vitest";
import { mountBrowser } from "../../../js/family_chat/mount_browser.js";
import { discardFailedMessage } from "../../../js/family_chat/mount_browser_composer.js";
import { wireQuoteJump } from "../../../js/family_chat/mount_browser_jump.js";
import { wireReplyStrip } from "../../../js/family_chat/mount_browser_reply_strip.js";
import { subscribeToRoom } from "../../../js/family_chat/mount_browser_sync.js";
import { asDouble, must } from "../../support/boundary";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("the browser mount: guards", () => {
  it("mounts nothing on a page without a family chat room", async () => {
    const onReconnect = vi.fn();
    const onDocument = vi.spyOn(document, "addEventListener");
    const onWindow = vi.spyOn(globalThis.window, "addEventListener");

    await expect(
      mountBrowser(asDouble<never>({}), asDouble<never>({ room: null }), {
        subscriptionClient: asDouble<never>({ onReconnect }),
      }),
    ).resolves.toBeUndefined();

    expect(onReconnect).not.toHaveBeenCalled();
    expect(onDocument).not.toHaveBeenCalled();
    expect(onWindow).not.toHaveBeenCalled();
  });
  it("wires no reply strip for a room without a reply target", () => {
    const onCancel = vi.fn();
    const onKeydown = vi.fn();

    wireReplyStrip(
      asDouble<never>({ replyTarget: null }),
      asDouble<never>({
        input: { addEventListener: onKeydown },
        replyStripCancel: { addEventListener: onCancel },
      }),
    );

    expect(onCancel).not.toHaveBeenCalled();
    expect(onKeydown).not.toHaveBeenCalled();
  });
});

describe("the quote jump: guards", () => {
  it("ignores a click whose target is not an element, and lands nowhere when the message is not on the page", async () => {
    document.body.innerHTML =
      '<ol><li><button type="button" data-role="family-chat-message-quote" data-target-message-id="42">Quote</button></li></ol><p></p><p hidden></p>';
    const list = must(document.querySelector("ol"), "the list");
    const [liveRegion, remediation] = [...document.querySelectorAll("p")];
    const jumps: string[] = [];
    const moves: string[] = [];
    const room = {
      history: {
        jumpToMessage: async (id: string) => {
          jumps.push(id);
          return { found: true };
        },
      },
      store: {
        rovingMoveTo: (id: string) => {
          moves.push(id);
        },
      },
    };
    wireQuoteJump(
      asDouble<never>(room),
      asDouble<never>({ list, liveRegion, remediation }),
    );
    const text = document.createTextNode("text");
    list.append(text);

    text.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    must(list.querySelector("button"), "the quote").click();
    await vi.waitFor(() => {
      expect(jumps).toEqual(["42"]);
    });

    expect(moves).toEqual([]);
  });
});

describe("the room subscription: pushes with no new message", () => {
  it("renders nothing for a push without a committed message or one already on screen", async () => {
    const highest: unknown[] = [];
    const received: unknown[] = [];
    const room = {
      reconnect: {
        setHighestCommittedId: (id: unknown) => {
          highest.push(id);
        },
      },
      roomSlug: "ruang-keluarga",
      store: {
        hasRendered: () => true,
        newestId: () => null,
        receiveRemoteMessage: async (message: unknown) => {
          received.push(message);
        },
      },
    };
    const client = {
      subscribe: async (
        _query: string,
        _variables: unknown,
        onData: (result: unknown) => void,
      ) => {
        onData(null);
        onData({ data: {} });
        onData({ data: { familyChatMessageCommitted: { id: "1" } } });
        onData({
          data: { familyChatMessageCommitted: { body: "hi", id: "2" } },
        });
        return {
          unsubscribe: () => {
            // Nothing to stop: the double holds no subscription.
          },
        };
      },
    };

    await subscribeToRoom(asDouble<never>(room), asDouble<never>(client));

    // A live push never moves the reconnect cursor: only a fetch that covers the gap does, so a message that arrives
    // ahead of a missed one cannot make the reconnect skip the missed one.
    expect(highest).toEqual([]);
    expect(received).toEqual([]);
  });
});

describe("discarding a failed message", () => {
  it("keeps the row when the outbox no longer holds the message", () => {
    vi.stubGlobal("confirm", () => true);
    const removed: string[] = [];
    const room = {
      outbox: { discard: () => false },
      store: {
        removePending: (id: string) => {
          removed.push(id);
        },
      },
    };

    expect(
      discardFailedMessage(
        asDouble<never>(room),
        asDouble<never>({}),
        "client-1",
      ),
    ).toBe(false);
    expect(removed).toEqual([]);
  });
});
