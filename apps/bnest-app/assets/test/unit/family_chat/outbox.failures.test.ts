// Plain Vitest unit coverage for `js/family_chat/outbox.js` (tech-doc 007's
// File Impact list), exercising its public API directly rather than through
// a Gherkin scenario -- edge cases (queue-cap callback wiring, the
// reconnect-driven pause/resume seam, multi-listener `onChange`, auth-expiry
// pausing) that `test/behaviour/family_chat.steps.ts`
// either does not reach at all or reaches only incidentally.
import { describe, expect, it } from "vitest";
import { createOutbox, STATUS } from "../../../js/family_chat/outbox.js";
import { createFakeClock } from "../../support/fake_clock";
import { asDouble } from "../../support/boundary";
import { sendId, uniqueIdentity } from "./outbox_support";

interface FailedMessageFixture {
  outbox: ReturnType<typeof createOutbox>;
  id: string;
  rows: Map<string, Record<string, unknown>>;
  outcome: { ok: boolean };
  sent: string[];
  clock: ReturnType<typeof createFakeClock>;
}

/**
 * A queue whose transport refuses every send terminally until told not to.
 *
 * @param {{ online?: boolean }} [options] - Whether the browser reports itself online when the send fails.
 * @returns {Promise<FailedMessageFixture>} The fixture holding the failed message and its outbox.
 */
async function failedMessage(
  options: Readonly<{ online?: boolean }> = {},
): Promise<FailedMessageFixture> {
  const { userId, roomSlug } = uniqueIdentity();
  const clock = createFakeClock();
  const rows = new Map<string, Record<string, unknown>>();
  const outcome = { ok: asDouble<boolean>(false) };
  const sent: string[] = [];
  const outbox = createOutbox({
    clock,
    persistence: {
      clear: () => {
        rows.clear();
      },
      loadAll: async () => [],
      remove: (_ns, clientMessageId) => {
        rows.delete(clientMessageId);
      },
      save: (_ns, message) => {
        rows.set(message.clientMessageId, { ...message });
      },
    },
    roomSlug,
    transport: async ({ clientMessageId }) => {
      sent.push(clientMessageId);
      return outcome.ok
        ? { message: { id: `server-${clientMessageId}` }, ok: true }
        : { ok: false, retryable: false };
    },
    userId,
  });
  const id = await sendId(outbox, "Ditolak");
  await outbox.waitForStatus(id, STATUS.FAILED);
  if (options.online === false) {
    outbox.reportBrowserEvent("offline");
  }
  return { clock, id, outbox, outcome, rows, sent };
}

describe("a message that couldn't send: retrying", () => {
  it("sends again when the member retries it", async () => {
    const { outbox, id, outcome, sent } = await failedMessage();
    outcome.ok = true;

    expect(outbox.retry(id)).toBe(true);
    await outbox.waitForStatus(id, STATUS.SENT);

    expect(sent).toEqual([id, id]);
    expect(outbox.committedMessage(id)).toEqual({ id: `server-${id}` });
  });
  it("restarts the seven-day window from the retry", async () => {
    const { outbox, id, rows, clock } = await failedMessage({ online: false });
    // Eight days, one past the seven-day window.
    const eightDaysMs = 691_200_000;
    clock.advance(eightDaysMs);

    outbox.retry(id);

    expect(rows.get(id)?.["createdAt"]).toBe(clock.now());
  });
  it("waits for the connection when retried offline", async () => {
    const { outbox, id, sent } = await failedMessage({ online: false });

    outbox.retry(id);

    expect(outbox.status(id)).toBe(STATUS.WAITING);
    expect(sent).toEqual([id]);
  });
});

describe("a message that couldn't send: a transport that throws", () => {
  it("schedules a retry when the transport itself throws", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const outbox = createOutbox({
      clock,
      roomSlug,
      transport: async () => {
        throw new Error("network down");
      },
      userId,
    });

    const id = await sendId(outbox, "Coba lagi");
    await outbox.waitForStatus(id, STATUS.RETRYING);
    expect(outbox.status(id)).toBe(STATUS.RETRYING);
    expect(outbox.retryCount("missing")).toBe(0);

    outbox.reportBrowserEvent("offline");
    outbox.reportBrowserEvent("online");
    await outbox.waitForStatus(id, STATUS.RETRYING);
    expect(outbox.status(id)).toBe(STATUS.RETRYING);

    outbox.reportAuthExpired();
    expect(outbox.status(id)).toBe(STATUS.RETRYING);
  });
});

describe("a message that couldn't send: refusing and discarding", () => {
  it("refuses to retry a message that has not failed", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const outbox = createOutbox({
      clock: createFakeClock(),
      roomSlug,
      transport: async () =>
        new Promise(() => {
          // Never settles, so the call stays pending.
        }),
      userId,
    });
    const id = await sendId(outbox, "Still sending");

    expect(outbox.retry(id)).toBe(false);
    expect(outbox.retry("not-queued")).toBe(false);
    expect(outbox.status(id)).toBe(STATUS.SENDING);
  });
  it("drops a discarded message from the queue and the device without sending it", async () => {
    const { outbox, id, rows, sent } = await failedMessage();
    const seen: string[] = [];
    outbox.onChange(id, (status) => {
      seen.push(status);
    });

    expect(outbox.discard(id)).toBe(true);

    expect(outbox.status(id)).toBe("not-found");
    expect(outbox.pendingMessages()).toEqual([]);
    expect(rows.has(id)).toBe(false);
    expect(outbox.retry(id)).toBe(false);
    expect(sent).toEqual([id]);
    expect(seen).toEqual([]);
  });
  it("refuses to discard a message that has not failed", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const outbox = createOutbox({
      clock: createFakeClock(),
      roomSlug,
      transport: async () =>
        new Promise(() => {
          // Never settles, so the call stays pending.
        }),
      userId,
    });
    const id = await sendId(outbox, "Still sending");

    expect(outbox.discard(id)).toBe(false);
    expect(outbox.discard("not-queued")).toBe(false);
    expect(outbox.status(id)).toBe(STATUS.SENDING);
  });
});
