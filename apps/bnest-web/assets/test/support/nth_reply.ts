/**
 * The answer a scripted double gives on its nth call (1-based): replies are used in order, and every call after
 * the last one gets the last reply again.
 * @param {number} n - The call number, from 1.
 * @param {readonly [T, ...T[]]} replies - The scripted replies.
 * @returns {T} The reply for that call.
 */
export function nthReply<T>(n: number, ...replies: readonly [T, ...T[]]): T {
  const [first, ...later] = replies;
  let reply = first;
  let answered = 1;
  for (const next of later) {
    if (answered >= n) {
      break;
    }
    reply = next;
    answered += 1;
  }
  return reply;
}

/**
 * A transport double: its nth call answers with the nth reply, and every call after the last reply repeats it.
 * @param {readonly [T, ...T[]]} replies - The scripted replies.
 * @returns {() => Promise<T>} The transport double.
 */
export function scriptedTransport<T>(
  ...replies: readonly [T, ...T[]]
): () => Promise<T> {
  let calls = 0;
  return async () => {
    calls += 1;
    return nthReply(calls, ...replies);
  };
}
