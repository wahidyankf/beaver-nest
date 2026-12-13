/**
 * The answer a scripted double gives on its nth call (1-based): replies are used in order, and every call after
 * the last one gets the last reply again.
 */
export function nthReply<T>(n: number, ...replies: [T, ...T[]]): T {
  const [first, ...later] = replies;
  let reply = first;
  let answered = 1;
  for (const next of later) {
    if (answered >= n) break;
    reply = next;
    answered += 1;
  }
  return reply;
}

/**
 * A transport double: its nth call answers with the nth reply, and every call after the last reply repeats it.
 */
export function scriptedTransport<T>(
  ...replies: [T, ...T[]]
): () => Promise<T> {
  let calls = 0;
  return () => {
    calls += 1;
    return Promise.resolve(nthReply(calls, ...replies));
  };
}
