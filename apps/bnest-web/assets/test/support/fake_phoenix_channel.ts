// Fake Phoenix channel and push-reply helpers for the GraphQL client tests.

import type { FakeSocket } from "./fake_phoenix_socket";

// Fake Phoenix channel and socket for the GraphQL client tests. The client drives these through the same methods the
// phoenix library exposes.
export interface Receiver {
  receive: (status: string, callback: (payload?: unknown) => void) => Receiver;
}

/**
 * A push or join reply that answers "ok" with `payload` and ignores every other status.
 * @param {unknown} [payload] - The ok payload.
 * @returns {Receiver} The reply double.
 */
export function okReply(payload?: unknown): Receiver {
  const reply: Receiver = {
    receive(status, onReply) {
      if (status === "ok") {
        onReply(payload);
      }
      return reply;
    },
  };
  return reply;
}

export class FakeChannel {
  public readonly listeners = new Set<string>();

  public readonly topic: string;
  private readonly socket: FakeSocket;
  public constructor(topic: string, socket: FakeSocket) {
    this.topic = topic;
    this.socket = socket;
  }

  public join(): Receiver {
    this.socket.joins.push(this.topic);
    return okReply();
  }

  /**
   * The control channel answers "doc" with a subscription id, one per call.
   * @param {string} event - The pushed event.
   * @returns {Receiver} The reply double.
   */
  public push(event: string): Receiver {
    if (event !== "doc") {
      return okReply();
    }
    this.socket.subscriptions += 1;
    const subscriptionId = `subscription-${this.socket.subscriptions}`;
    return okReply({ subscriptionId });
  }

  public on(event: string): void {
    this.listeners.add(event);
  }

  public off(event: string): void {
    this.listeners.delete(event);
  }
}
