// The outbox around a dropped subscription socket (family_chat.feature, "any queued send drains only after catch-up
// completes"). A send goes over HTTP, which does not wait for the socket, so the room has to hold its queue from the
// moment the socket drops, not from the moment it reopens. The socket and the clock are doubles.

import { describe, expect, it } from "vitest";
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
import { FakeSocket } from "../../support/fake_phoenix_socket";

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
  socket: FakeSocket;
}

let members = 0;

/**
 * A room subscribed on an open socket, with a catch-up that answers only when the test says so.
 * @returns {Promise<SubscribedRoom>} The room's parts, what the outbox sent, and the catch-up's two ends.
 */
async function subscribedRoom(): Promise<SubscribedRoom> {
  const socket = new FakeSocket();
  const client = createSubscriptionClient({
    connectSocket: async () => asDouble<never>(socket),
  });
  await client.subscribe("subscription { x }", {}, () => {
    // No subscription data is read.
  });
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
  const reconnect = createReconnect();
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
  });
  wireSocketRecovery(asDouble<never>({ clock, outbox, reconnect }), client);
  return { answer, asked, client, clock, outbox, resumed, sent, socket };
}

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
});
