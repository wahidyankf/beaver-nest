// A server on phoenix's JSON wire protocol, for the subscription client tests that run the real phoenix client over a
// fake transport. A subscription document is taken when it arrives, and its reply comes after the delay the test gives
// that document, as a slow network does. A message the test publishes reaches every subscription the server holds open.

import { Socket } from "phoenix";
import { asDouble } from "./boundary";

/** One frame of phoenix's JSON protocol: [join_ref, ref, topic, event, payload]. */
interface Frame {
  readonly event: string;
  readonly joinRef: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly ref: string | null;
  readonly topic: string;
}

export interface FakeWire {
  /** Subscriptions the server holds open. */
  readonly open: () => number;
  /** Sends a committed message to every subscription the server holds open. */
  readonly publish: (message: Readonly<Record<string, unknown>>) => void;
  /** A phoenix socket that opens through the fake transport. */
  readonly socket: () => Socket;
}

/**
 * Builds a fake server. Each subscription document is answered after `replyDelayMs` of its number: 1 for the first.
 * @param {(documentNumber: number) => number} replyDelayMs
 * @returns {FakeWire} The server, its open subscriptions, and the sockets it opens.
 */
export function fakeWire(
  replyDelayMs: (documentNumber: number) => number,
): FakeWire {
  const subscriptions = new Set<string>();
  const transports: FakeTransport[] = [];
  let documents = 0;

  class FakeTransport {
    public readyState = 0;
    public binaryType = "arraybuffer";
    public onopen: (() => void) | null = null;
    public onmessage: ((event: Readonly<{ data: string }>) => void) | null =
      null;
    public onclose:
      | ((
          event: Readonly<{ code: number; reason: string; wasClean: boolean }>,
        ) => void)
      | null = null;
    public onerror: ((error: unknown) => void) | null = null;

    public constructor(_endpoint: string) {
      transports.push(this);
      setTimeout(() => {
        this.readyState = 1;
        this.onopen?.();
      }, 0);
    }

    public send(raw: string): void {
      if (this.readyState !== 1) {
        return;
      }
      const [joinRef, ref, topic, event, payload] = asDouble<
        [string | null, string | null, string, string, Record<string, unknown>]
      >(JSON.parse(raw));
      const answer = (
        response: Readonly<Record<string, unknown>>,
        delayMs: number,
      ): void => {
        setTimeout(() => {
          this.frame({
            event: "phx_reply",
            joinRef,
            payload: { response, status: "ok" },
            ref,
            topic,
          });
        }, delayMs);
      };
      if (event === "doc") {
        documents += 1;
        const subscriptionId = `__absinthe__:doc:${documents}`;
        subscriptions.add(subscriptionId);
        answer({ subscriptionId }, replyDelayMs(documents));
        return;
      }
      if (event === "unsubscribe") {
        subscriptions.delete(String(payload["subscriptionId"]));
      }
      answer({}, 0);
    }

    public close(): void {
      this.readyState = 3;
      setTimeout(() => {
        this.onclose?.({ code: 1000, reason: "", wasClean: true });
      }, 0);
    }

    public frame(message: Frame): void {
      if (this.readyState !== 1) {
        return;
      }
      this.onmessage?.({
        data: JSON.stringify([
          message.joinRef,
          message.ref,
          message.topic,
          message.event,
          message.payload,
        ]),
      });
    }
  }

  return {
    open: (): number => subscriptions.size,
    publish: (message): void => {
      for (const transport of transports) {
        for (const subscriptionId of subscriptions) {
          transport.frame({
            event: "subscription:data",
            joinRef: null,
            payload: {
              result: { data: { familyChatMessageCommitted: message } },
            },
            ref: null,
            topic: subscriptionId,
          });
        }
      }
    },
    socket: (): Socket =>
      new Socket("ws://fake.test/socket", {
        transport: asDouble<new (endpoint: string) => WebSocket>(FakeTransport),
      }),
  };
}
