// The outbox around a dropped subscription socket (family_chat.feature, "any queued send drains only after catch-up
// completes"). A send goes over HTTP, which does not wait for the socket, so the room has to hold its queue from the
// moment the socket drops, not from the moment it reopens. The socket and the clock are doubles.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscriptionClient } from "../../../js/family_chat/graphql.js";
import {
  RECONNECT_HOLD_MS,
  wireSocketRecovery,
} from "../../../js/family_chat/mount_browser_sync.js";
import { createOutbox } from "../../../js/family_chat/outbox.js";
import { createReconnect } from "../../../js/family_chat/reconnect.js";
import { asDouble } from "../../support/boundary";
import { createFakeClock } from "../../support/fake_clock";
import type { FakeClock } from "../../support/fake_clock";
import type { FakeChannel, Receiver } from "../../support/fake_phoenix_channel";
import { FakeSocket } from "../../support/fake_phoenix_socket";
import { present } from "../../support/guards";

interface Gate {
  open: () => void;
  opened: Promise<Event>;
}

/**
 * A point that stays closed until the test opens it.
 * @returns {Gate} The opener and the promise it settles.
 */
function gate(): Gate {
  const events = new EventTarget();
  const opened = new Promise<Event>((resolve) => {
    events.addEventListener("open", resolve, { once: true });
  });
  return {
    open: () => {
      events.dispatchEvent(new Event("open"));
    },
    opened,
  };
}

interface SubscribedRoom {
  answer: Gate;
  asked: Gate;
  client: ReturnType<typeof createSubscriptionClient>;
  clock: FakeClock;
  outbox: ReturnType<typeof createOutbox>;
  resumed: Gate;
  sent: string[];
  /** The first socket the room opened. */
  socket: FakeSocket;
  /** Every socket the room has opened, the first one first. */
  sockets: FakeSocket[];
}

/** A replacement socket whose control-channel join never answers, as a slot that does not come up never does. */
class StalledSocket extends FakeSocket {
  public override channel(topic: string): FakeChannel {
    const pending: Receiver = { receive: () => pending };
    const real = super.channel(topic);
    real.join = () => pending;
    return real;
  }
}

interface RoomOptions {
  /** Whether every replacement socket stalls before it takes over. */
  replacementsStall?: boolean;
}

let members = 0;

/**
 * A room subscribed on an open socket, with a catch-up that answers only when the test says so.
 * @param {RoomOptions} options - Whether the replacement sockets stall.
 * @returns {Promise<SubscribedRoom>} The room's parts, what the outbox sent, and the catch-up's two ends.
 */
async function subscribedRoom({
  replacementsStall = false,
}: Readonly<RoomOptions> = {}): Promise<SubscribedRoom> {
  const sockets: FakeSocket[] = [];
  const client = createSubscriptionClient({
    connectSocket: async () => {
      const next =
        replacementsStall && sockets.length > 0
          ? new StalledSocket()
          : new FakeSocket();
      sockets.push(next);
      return asDouble<never>(next);
    },
  });
  await client.subscribe("subscription { x }", {}, () => {
    // No subscription data is read.
  });
  const socket = present(sockets[0], "no socket was connected");
  socket.open();

  const clock = createFakeClock();
  const sent: string[] = [];
  members += 1;
  const outbox = createOutbox({
    clock,
    roomSlug: "ruang-keluarga",
    transport: async ({ body }) => {
      sent.push(body);
      return { message: { id: "1" }, ok: true };
    },
    userId: `socket-recovery-${members}`,
  });
  const asked = gate();
  const answer = gate();
  const resumed = gate();
  const reconnect = createReconnect({ socketClient: client });
  reconnect.bindBrowserCallbacks({
    fetchMissed: async () => {
      asked.open();
      await answer.opened;
      return [];
    },
    onPause: () => {
      outbox.pauseDrain();
    },
    onResume: () => {
      outbox.resumeDrain();
      resumed.open();
    },
    resubscribe: async () => {
      await client.subscribe("subscription { x }", {}, () => {
        // No subscription data is read.
      });
    },
  });
  wireSocketRecovery(
    asDouble<never>({
      clock,
      outbox,
      reconnect,
      store: { hasNewer: () => false, newestId: () => null },
    }),
    client,
  );
  return {
    answer,
    asked,
    client,
    clock,
    outbox,
    resumed,
    sent,
    socket,
    sockets,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the outbox around a dropped socket", () => {
  it("holds a send from the drop until the catch-up has answered", async () => {
    const room = await subscribedRoom();

    room.socket.drop();
    await room.outbox.send("queued");
    expect(room.sent).toEqual([]);

    room.socket.open();
    await room.asked.opened;
    // A reopened socket ends the time limit: only the catch-up releases the queue now.
    room.clock.advance(RECONNECT_HOLD_MS);
    expect(room.sent).toEqual([]);

    room.answer.open();
    await room.resumed.opened;
    expect(room.sent).toEqual(["queued"]);
  });

  it("releases the queue when the socket does not reopen in time", async () => {
    const room = await subscribedRoom();

    room.socket.drop();
    await room.outbox.send("queued");
    room.clock.advance(RECONNECT_HOLD_MS - 1);
    expect(room.sent).toEqual([]);

    // Each failed attempt closes again; that neither restarts the limit nor holds the queue a second time.
    room.socket.drop();
    room.clock.advance(1);
    expect(room.sent).toEqual(["queued"]);
    room.socket.drop();
    await room.outbox.send("after the limit");
    expect(room.sent).toEqual(["queued", "after the limit"]);
  });

  it("does not hold the queue for a socket the room closed itself", async () => {
    const room = await subscribedRoom();

    room.client.close();
    // The closed socket reports its close late, after the room has let it go.
    room.socket.drop();
    await room.outbox.send("queued");

    expect(room.sent).toEqual(["queued"]);
  });

  it("does not let an older promotion resume the queue over a newer drop", async () => {
    const room = await subscribedRoom();

    room.socket.drop();
    room.socket.open();
    await room.asked.opened;

    // The replacement comes up, then drops again while the first catch-up is still out.
    const replacement = present(room.sockets[1], "no replacement socket");
    replacement.open();
    replacement.drop();
    await room.outbox.send("queued");

    room.answer.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(room.sent).toEqual([]);

    replacement.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(room.sent).toEqual(["queued"]);
  });
});

describe("the limit after a reopen", () => {
  it("does not cap a replacement that has not subscribed, so the queue waits for it", async () => {
    const room = await subscribedRoom({ replacementsStall: true });

    room.socket.drop();
    room.socket.open();
    await vi.advanceTimersByTimeAsync(0);
    await room.outbox.send("queued");

    // A healthy replacement would finish its catch-up here and release the queue; a stalled one never reaches it.
    room.answer.open();
    await vi.advanceTimersByTimeAsync(0);
    room.clock.advance(RECONNECT_HOLD_MS);
    expect(room.sent).toEqual([]);
  });
});
