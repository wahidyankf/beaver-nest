import type { FakeClock } from "../../support/fake_clock";

export type { Persistence } from "../../../js/family_chat/outbox_send.js";

let namespaceCounter = 0;

// Each outbox namespace is module-scoped and persists across calls (by
// design, so a real reopen resumes draining); a fresh userId per test keeps
// this file's specs from leaking state into each other.
export function uniqueIdentity(): { userId: string; roomSlug: string } {
  namespaceCounter += 1;
  return {
    roomSlug: "ruang-keluarga",
    userId: `test-user-${namespaceCounter}`,
  };
}

/**
 * Settles on the given clock's timer (a real macrotask via
 * `createSystemClock`, or an explicit `clock.advance()` here) rather than a
 * bare microtask -- otherwise `attemptSend`'s own internal `await` would
 * always resolve before a caller's `await outbox.send(...)` did, making the
 * intermediate "Sending" status unobservable.
 *
 * @param {FakeClock} clock - The clock whose timer settles each send.
 * @returns {Function} A transport that accepts each send on the clock's next timer.
 */
export function okTransport(clock: Readonly<FakeClock>) {
  return async ({
    clientMessageId,
    body,
  }: Readonly<{
    clientMessageId: string;
    body: string;
  }>): Promise<{ ok: true; message: { id: string; body: string } }> =>
    new Promise((resolve) => {
      clock.setTimer(() => {
        resolve({
          message: { body, id: `server-${clientMessageId}` },
          ok: true,
        });
      }, 0);
    });
}

/**
 * `outbox.send()` returns `string | null` (`null` only when the room's
 * 100-message queue is already full -- see the dedicated queue-full test
 * above, which asserts that case directly instead of using this helper).
 * Every other test here expects a real send to succeed, so this narrows
 * once instead of repeating a null check at every call site.
 *
 * @param {object} outbox - The outbox to queue the message on.
 * @param {string} body - The message body.
 * @param {{ replyToMessageId?: string }} [opts] - The reply target, if any.
 * @returns {Promise<string>} The id of the queued message.
 */
export async function sendId(
  outbox: Readonly<{
    send: (
      body: string,
      opts?: Readonly<{ replyToMessageId?: string }>,
    ) => Promise<string | null>;
  }>,
  body: string,
  opts?: Readonly<{ replyToMessageId?: string }>,
): Promise<string> {
  const id = await outbox.send(body, opts);
  if (id === null) {
    throw new Error("expected a clientMessageId, got null");
  }
  return id;
}
