// Fake Phoenix channel and push-reply helpers for the GraphQL client tests.

import type { FakeSocket } from "./fake_phoenix_socket";

// Fake Phoenix channel and socket for the GraphQL client tests. The client drives these through the same methods the
// phoenix library exposes.
export interface Receiver {
  receive(status: string, callback: (payload?: unknown) => void): Receiver;
}

/** A push or join reply that answers "ok" with `payload` and ignores every other status. */
export function okReply(payload?: unknown): Receiver {
  const reply: Receiver = {
    receive(status, callback) {
      if (status === "ok") callback(payload);
      return reply;
    },
  };
  return reply;
}

export class FakeChannel {
  readonly listeners = new Set<string>();

  readonly topic: string;
  private readonly socket: FakeSocket;
  constructor(topic: string, socket: FakeSocket) {
    this.topic = topic;
    this.socket = socket;
  }

  join(): Receiver {
    this.socket.joins.push(this.topic);
    return okReply();
  }

  /** The control channel answers "doc" with a subscription id, one per call. */
  push(event: string): Receiver {
    if (event !== "doc") return okReply();
    this.socket.subscriptions += 1;
    const subscriptionId = `subscription-${this.socket.subscriptions}`;
    return okReply({ subscriptionId });
  }

  on(event: string): void {
    this.listeners.add(event);
  }

  off(event: string): void {
    this.listeners.delete(event);
  }
}
