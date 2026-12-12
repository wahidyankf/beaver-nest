// Plain Vitest unit coverage for `js/family_chat/outbox.js` (tech-doc 007's
// File Impact list), exercising its public API directly rather than through
// a Gherkin scenario -- edge cases (queue-cap callback wiring, the
// reconnect-driven pause/resume seam, multi-listener `onChange`, auth-expiry
// pausing) that `test/behaviour/family_chat.steps.ts`
// either does not reach at all or reaches only incidentally.

/* oxlint-disable eslint/max-lines -- one suite covers outbox end to end, and its fixtures are shared across the cases; splitting it would scatter them */
import { describe, expect, it } from "vitest";
import {
  createOutbox,
  hydrateNamespace,
  MAX_QUEUED_PER_ROOM,
  namespaceKey,
  QUEUE_SCHEMA_VERSION,
  STATUS,
} from "../../../js/family_chat/outbox.js";
import { createFakeClock, type FakeClock } from "../../support/fake_clock";
import { asDouble } from "../../support/boundary";

type Persistence = import("../../../js/family_chat/outbox_send.js").Persistence;

let namespaceCounter = 0;
// Each outbox namespace is module-scoped and persists across calls (by
// design, so a real reopen resumes draining); a fresh userId per test keeps
// this file's specs from leaking state into each other.
function uniqueIdentity(): { userId: string; roomSlug: string } {
  namespaceCounter += 1;
  return {
    userId: `test-user-${namespaceCounter}`,
    roomSlug: "ruang-keluarga",
  };
}

/**
 * Settles on the given clock's timer (a real macrotask via
 * `createSystemClock`, or an explicit `clock.advance()` here) rather than a
 * bare microtask -- otherwise `attemptSend`'s own internal `await` would
 * always resolve before a caller's `await outbox.send(...)` did, making the
 * intermediate "Sending" status unobservable.
 */
function okTransport(clock: FakeClock) {
  return ({
    clientMessageId,
    body,
  }: {
    clientMessageId: string;
    body: string;
  }): Promise<{ ok: true; message: { id: string; body: string } }> =>
    new Promise((resolve) => {
      clock.setTimer(
        () =>
          resolve({
            ok: true,
            message: { id: `server-${clientMessageId}`, body },
          }),
        0,
      );
    });
}

/**
 * `outbox.send()` returns `string | null` (`null` only when the room's
 * 100-message queue is already full -- see the dedicated queue-full test
 * above, which asserts that case directly instead of using this helper).
 * Every other test here expects a real send to succeed, so this narrows
 * once instead of repeating a null check at every call site.
 */
async function sendId(
  outbox: {
    send: (
      body: string,
      opts?: { replyToMessageId?: string },
    ) => Promise<string | null>;
  },
  body: string,
  opts?: { replyToMessageId?: string },
): Promise<string> {
  const id = await outbox.send(body, opts);
  if (id === null) throw new Error("expected a clientMessageId, got null");
  return id;
}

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
        return attempts === 1
          ? { ok: false, authExpired: true }
          : { ok: true, message: { id: "server-1" } };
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

describe("createOutbox: seams and eligibility", () => {
  it("supports an external pause/resume seam for reconnect.js's ordered promotion", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      transport: okTransport(clock),
    });

    outbox.pauseDrain();

    const id = await sendId(outbox, "queued while paused");
    // Gives every pending microtask a chance to run; nothing should have
    // reached "Sent" while paused.
    await Promise.resolve();
    await Promise.resolve();
    expect(outbox.status(id)).toBe(STATUS.WAITING);

    outbox.resumeDrain();
    clock.advance(0);
    await outbox.waitForStatus(id, STATUS.SENT);
  });
  it("makes a retrying message immediately eligible on an online hint", async () => {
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
        return attempts === 1
          ? { ok: false, retryable: true }
          : { ok: true, message: { id: "server-1" } };
      },
    });

    const id = await sendId(outbox, "flaky");
    await outbox.waitForStatus(id, STATUS.RETRYING);
    expect(outbox.nextRetryEtaMs(id)).toBeGreaterThan(0);

    outbox.reportBrowserEvent("online");
    expect(outbox.nextRetryEtaMs(id)).toBeLessThanOrEqual(0);
    await outbox.waitForStatus(id, STATUS.SENT);
  });
});

describe("createOutbox: the persisted schema", () => {
  it("exports a schema version for the persisted queue format", () => {
    expect(QUEUE_SCHEMA_VERSION).toBe(1);
  });
});

interface FailedMessageFixture {
  outbox: ReturnType<typeof createOutbox>;
  id: string;
  rows: Map<string, Record<string, unknown>>;
  outcome: { ok: boolean };
  sent: string[];
  clock: ReturnType<typeof createFakeClock>;
}

/** A queue whose transport refuses every send terminally until told not to. */
async function failedMessage(
  options: { online?: boolean } = {},
): Promise<FailedMessageFixture> {
  const { userId, roomSlug } = uniqueIdentity();
  const clock = createFakeClock();
  const rows = new Map<string, Record<string, unknown>>();
  const outcome = { ok: asDouble<boolean>(false) };
  const sent: string[] = [];
  const outbox = createOutbox({
    userId,
    roomSlug,
    clock,
    persistence: {
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      loadAll: async () => [],
      save: (_ns, message) => {
        rows.set(message.clientMessageId, { ...message });
      },
      remove: (_ns, clientMessageId) => {
        rows.delete(clientMessageId);
      },
      clear: () => rows.clear(),
    },
    // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
    transport: async ({ clientMessageId }) => {
      sent.push(clientMessageId);
      return outcome.ok
        ? { ok: true, message: { id: `server-${clientMessageId}` } }
        : { ok: false, retryable: false };
    },
  });
  const id = await sendId(outbox, "Ditolak");
  await outbox.waitForStatus(id, STATUS.FAILED);
  if (options.online === false) outbox.reportBrowserEvent("offline");
  return { outbox, id, rows, outcome, sent, clock };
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
    clock.advance(8 * 24 * 60 * 60 * 1000);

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
      userId,
      roomSlug,
      clock,
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      transport: async () => {
        throw new Error("network down");
      },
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
      userId,
      roomSlug,
      clock: createFakeClock(),
      transport: () => new Promise(() => {}),
    });
    const id = await sendId(outbox, "Still sending");

    expect(outbox.retry(id)).toBe(false);
    expect(outbox.retry("not-queued")).toBe(false);
    expect(outbox.status(id)).toBe(STATUS.SENDING);
  });
  it("drops a discarded message from the queue and the device without sending it", async () => {
    const { outbox, id, rows, sent } = await failedMessage();
    const seen: string[] = [];
    outbox.onChange(id, (status) => seen.push(status));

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
      userId,
      roomSlug,
      clock: createFakeClock(),
      transport: () => new Promise(() => {}),
    });
    const id = await sendId(outbox, "Still sending");

    expect(outbox.discard(id)).toBe(false);
    expect(outbox.discard("not-queued")).toBe(false);
    expect(outbox.status(id)).toBe(STATUS.SENDING);
  });
});

/** A row written before replies existed, as it sits in storage. */
function legacyRow(createdAt: number): {
  clientMessageId: string;
  body: string;
  status: string;
  attempt: number;
  retryCount: number;
  createdAt: number;
  nextRetryAt: number;
  timerHandle: undefined;
} {
  return {
    clientMessageId: "legacy-1",
    body: "queued before replies existed",
    status: STATUS.WAITING,
    attempt: 0,
    retryCount: 0,
    createdAt,
    nextRetryAt: 0,
    timerHandle: undefined,
  };
}

describe("queuing a reply: carrying the target", () => {
  it("carries the reply target through to the transport", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const seen: unknown[] = [];
    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      transport: async (message) => {
        seen.push(message.replyToMessageId);
        return { ok: true, message: { id: "server-1" } };
      },
    });

    await outbox.send("Oke, aku siapin", { replyToMessageId: "41" });
    await outbox.send("Dinner is ready");

    expect(seen).toEqual(["41", undefined]);
  });
});

describe("queuing a reply: surviving a round trip", () => {
  it("survives a persistence round trip with its target", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const rows = new Map<string, Record<string, unknown>>();
    const persistence: Persistence = {
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      loadAll: async () => asDouble<never>(Array.from(rows.values())),
      save: (_ns, message) => {
        rows.set(message.clientMessageId, { ...message });
      },
      remove: (_ns: string, clientMessageId: string) => {
        rows.delete(clientMessageId);
      },
      clear: () => rows.clear(),
    };

    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      persistence,
      transport: () => new Promise(() => {}),
    });

    const id = await sendId(outbox, "Oke, aku siapin", {
      replyToMessageId: "41",
    });

    expect(rows.get(id)?.["replyToMessageId"]).toBe("41");
  });
});

describe("queuing a reply: a legacy row", () => {
  it("drains a legacy record with no target as an ordinary message", async () => {
    const { userId, roomSlug } = uniqueIdentity();
    const clock = createFakeClock();
    const seen: { body: string; replyToMessageId?: string }[] = [];

    // A row written before this feature existed: no `replyToMessageId` key
    // at all, which is exactly how a non-reply is stored today. The two are
    // indistinguishable by design, so a legacy row needs no upgrade path.
    const legacy = legacyRow(clock.now());

    const persistence = {
      // eslint-disable-next-line @typescript-eslint/require-await -- the persistence contract returns a Promise
      loadAll: async () => [legacy],
      save: () => {},
      remove: () => {},
      clear: () => {},
    };

    // Hydration happens before construction, exactly as `family_chat.js`
    // sequences it, so `resumeOnOpen` sees the restored row immediately.
    await hydrateNamespace(namespaceKey(userId, roomSlug), persistence);

    const outbox = createOutbox({
      userId,
      roomSlug,
      clock,
      persistence,
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      transport: async (message: {
        body: string;
        replyToMessageId?: string;
      }) => {
        seen.push(message);
        return { ok: true, message: { id: "server-legacy" } };
      },
    });

    await outbox.waitForStatus("legacy-1", STATUS.SENT);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.body).toBe("queued before replies existed");
    expect("replyToMessageId" in asDouble<object>(seen[0])).toBe(false);
  });
});
