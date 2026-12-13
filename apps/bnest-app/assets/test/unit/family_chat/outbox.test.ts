// Plain Vitest unit coverage for `js/family_chat/outbox.js` (tech-doc 007's
// File Impact list), exercising its public API directly rather than through
// a Gherkin scenario -- edge cases (queue-cap callback wiring, the
// reconnect-driven pause/resume seam, multi-listener `onChange`, auth-expiry
// pausing) that `test/behaviour/family_chat.steps.ts`
// either does not reach at all or reaches only incidentally.
import { describe, expect, it } from "vitest";
import {
  createOutbox,
  MAX_QUEUED_PER_ROOM,
  STATUS,
} from "../../../js/family_chat/outbox.js";
import { createFakeClock } from "../../support/fake_clock";
import { nthReply } from "../../support/nth_reply";
import { okTransport, sendId, uniqueIdentity } from "./outbox_support";

describe("createOutbox: the transport and the queue cap", () => {
  it("requires a transport function", () => {
    const { userId, roomSlug } = uniqueIdentity();
    expect(() =>
      // @ts-expect-error -- deliberately omitting the required transport
      createOutbox({ userId, roomSlug }),
    ).toThrow(TypeError);
  });
  it("rejects the next queued message once 100 are already active", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    let queueFullCalls = 0;
    const clock = createFakeClock();
    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      // never resolves: keeps every message "active"
      transport: () => new Promise(() => {}),
      onQueueFull: () => {
        queueFullCalls += 1;
      },
    });

    for (let index = 0; index < MAX_QUEUED_PER_ROOM; index += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- messages are queued in the order they are sent, and the outbox numbering depends on it
      expect(await outbox.send(`waiting ${index + 1}`)).not.toBeNull();
    }
    expect(queueFullCalls).toBe(0);
    const clientMessageId = await outbox.send("one too many");

    expect(clientMessageId).toBeNull();
    expect(queueFullCalls).toBe(1);
  });
});

describe("createOutbox: status transitions", () => {
  it("keeps FIFO status transitions and reconciles the real committed message", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      transport: okTransport(clock),
    });

    const id = await sendId(outbox, "hello family");
    expect(outbox.status(id)).toBe(STATUS.SENDING);

    clock.advance(0);
    const sent = await outbox.waitForStatus(id, STATUS.SENT);
    expect(sent).toBe(STATUS.SENT);
    expect(outbox.committedMessage(id)).toEqual({
      id: `server-${id}`,
      body: "hello family",
    });
  });
  it("stops reporting a message as pending the moment it reaches Sent", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      transport: okTransport(clock),
    });
    const id = await sendId(outbox, "already committed");
    expect(
      outbox.pendingMessages().map((message) => message.clientMessageId),
    ).toEqual([id]);

    clock.advance(0);
    await outbox.waitForStatus(id, STATUS.SENT);

    // Its removal from the queue is still a timer away; a room rendering
    // pending rows in between must not draw one for a committed message.
    expect(clock.nextDueAt()).not.toBeNull();
    expect(outbox.pendingMessages()).toEqual([]);
  });
});

describe("createOutbox: change listeners", () => {
  it("reports every transition to a persistent onChange listener until unsubscribed", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      transport: okTransport(clock),
    });

    const seen: string[] = [];
    const id = await sendId(outbox, "watch me");
    const unsubscribe = outbox.onChange(id, (status) => seen.push(status));
    clock.advance(0);
    await outbox.waitForStatus(id, STATUS.SENT);
    unsubscribe();

    // Sending was already the status before `onChange` attached (it fires on
    // transitions, not on attach), so the first observed transition is Sent.
    expect(seen).toEqual([STATUS.SENT]);

    // Nothing further reaches the listener once unsubscribed.
    await outbox.send("after unsubscribe");
    expect(seen).toEqual([STATUS.SENT]);
  });
});

describe("createOutbox: an auth pause", () => {
  it("pauses the whole outbox (not just one message) on an authExpired transport result", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    let authExpiredCalls = 0;
    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      transport: async () => ({ ok: false, authExpired: true }),
      onAuthExpired: () => {
        authExpiredCalls += 1;
      },
    });

    const id = await sendId(outbox, "will pause");
    await outbox.waitForStatus(id, STATUS.RETRYING);

    expect(authExpiredCalls).toBe(1);

    // A second send is queued but never attempted while paused.
    const secondId = await sendId(outbox, "also queued");
    expect(outbox.status(secondId)).toBe(STATUS.WAITING);
  });
});

describe("createOutbox: an expired session", () => {
  it("keeps an expired session's queue paused when a reconnect resumes the drain", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    let attempts = 0;
    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      transport: async () => {
        attempts += 1;
        return nthReply(
          attempts,
          { ok: false, authExpired: true },
          { ok: true, message: { id: "server-1" } },
        );
      },
    });

    const id = await sendId(outbox, "queued across expiry");
    await outbox.waitForStatus(id, STATUS.RETRYING);
    expect(attempts).toBe(1);

    // A socket reconnect resumes the drain through the promotion seam; the session that expired must not
    // send the queue again, under whichever session is current.
    outbox.resumeDrain();
    clock.advance(0);
    await Promise.resolve();

    expect(attempts).toBe(1);
    expect(outbox.status(id)).toBe(STATUS.RETRYING);
  });
});
