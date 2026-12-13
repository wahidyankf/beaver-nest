import { type FakeClock } from "../../support/fake_clock";

export type Persistence =
  import("../../../js/family_chat/outbox_send.js").Persistence;

let namespaceCounter = 0;

// Each outbox namespace is module-scoped and persists across calls (by
// design, so a real reopen resumes draining); a fresh userId per test keeps
// this file's specs from leaking state into each other.
export function uniqueIdentity(): { userId: string; roomSlug: string } {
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
export function okTransport(clock: FakeClock) {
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
export async function sendId(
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
