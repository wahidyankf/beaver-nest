import { asDouble } from "./boundary";
import type { Member, ServerMessage } from "./graphql_server_schema";
import { parseDocument, topLevelFields } from "./graphql_server_parse";

// --- Socket ----------------------------------------------------------------
type Handler = (payload: Readonly<Record<string, unknown>>) => void;

interface FakePush {
  receive: (status: string, callback: (reply: never) => void) => FakePush;
}

/**
 * One `receive` chain, answered on a later microtask as phoenix does.
 * @param {string} status - The status to answer with.
 * @param {unknown} payload - The reply payload.
 * @returns {FakePush} The push double.
 */
function reply(status: string, payload: unknown): FakePush {
  const callbacks = new Map<string, (reply: never) => void>();
  queueMicrotask(() => callbacks.get(status)?.(asDouble<never>(payload)));
  const push: FakePush = {
    receive(expected, onReply) {
      callbacks.set(expected, onReply);
      return push;
    },
  };
  return push;
}

export interface SocketRecord {
  member: string;
  connects: number;
  disconnects: number;
  joins: string[];
  open: boolean;
}

export interface SocketServer {
  records: SocketRecord[];
  /** Holds every channel join until releaseJoins, as a slow network does. */
  holdJoins: () => void;
  releaseJoins: () => void;
  /** How many joins are waiting for releaseJoins. */
  heldJoins: () => number;
  deliver: (roomSlug: string, message: ServerMessage) => void;
  connectorFor: (member: Member) => (path: string) => Promise<unknown>;
  /** Severs every live socket the way a dropped network does: no close. */
  severAll: () => void;
}

interface SubscriptionEntry {
  socket: FakeSocket;
  roomSlug: string;
  document: string;
}

interface ChannelHandle {
  join: () => FakePush;
  push: (
    event: string,
    payload: Readonly<Record<string, unknown>>,
    receive?: (document: string) => void,
  ) => FakePush;
  on: (event: string, handler: Handler) => void;
  off: (event: string) => void;
}

export class FakeSocket {
  public readonly record: SocketRecord;
  public readonly channels: {
    topic: string;
    handlers: Map<string, Handler>;
  }[] = [];
  private readonly openCallbacks: (() => void)[] = [];
  private readonly closeCallbacks: (() => void)[] = [];
  private readonly joined = new Set<string>();

  private readonly server: {
    answerJoin: () => FakePush;
    subscribe: (entry: SubscriptionEntry) => string;
    dropSocket: (socket: FakeSocket) => void;
    refuse: Refuse;
  };
  public constructor(
    member: Member,
    server: Readonly<{
      answerJoin: () => FakePush;
      subscribe: (entry: SubscriptionEntry) => string;
      dropSocket: (socket: FakeSocket) => void;
      refuse: Refuse;
    }>,
  ) {
    this.server = server;
    this.record = {
      connects: 0,
      disconnects: 0,
      joins: [],
      member: member.id,
      open: false,
    };
  }

  public onOpen(listener: () => void): void {
    this.openCallbacks.push(listener);
  }

  public onClose(listener: () => void): void {
    this.closeCallbacks.push(listener);
  }

  public connect(): void {
    if (this.record.open) {
      return;
    }
    this.record.connects += 1;
    queueMicrotask(() => {
      this.record.open = true;
      // Phoenix rejoins every channel it had joined when a socket reopens.
      if (this.record.connects > 1) {
        for (const topic of this.joined) {
          this.record.joins.push(topic);
        }
      }
      for (const listener of this.openCallbacks) {
        listener();
      }
    });
  }

  public disconnect(onDisconnected?: () => void): void {
    this.record.disconnects += 1;
    // Phoenix reports the close of an open connection late, even one the client asked for.
    if (this.record.open) {
      queueMicrotask(() => {
        for (const listener of this.closeCallbacks) {
          listener();
        }
      });
    }
    this.record.open = false;
    this.server.dropSocket(this);
    onDisconnected?.();
  }

  public sever(): void {
    this.record.open = false;
    this.server.dropSocket(this);
  }

  public channel(topic: string, _params: unknown): ChannelHandle {
    const entry = { handlers: new Map<string, Handler>(), topic };
    this.channels.push(entry);
    return {
      join: () => {
        this.record.joins.push(topic);
        this.joined.add(topic);
        return this.server.answerJoin();
      },
      off: (event: string) => {
        entry.handlers.delete(event);
      },
      on: (event: string, handler: Handler) => {
        entry.handlers.set(event, handler);
      },
      push: (
        event: string,
        payload: Readonly<Record<string, unknown>>,
        receive?: (document: string) => void,
      ) => {
        if (event === "doc") {
          receive?.(String(payload["query"]));
          const refused = this.server.refuse(
            String(payload["query"]),
            asDouble<Record<string, unknown>>(payload["variables"] ?? {}),
          );
          if (refused.length > 0) {
            return reply("error", { errors: refused });
          }
          const subscriptionId = this.server.subscribe({
            document: String(payload["query"]),
            roomSlug: String(
              asDouble<Record<string, unknown>>(payload["variables"])[
                "roomSlug"
              ],
            ),
            socket: this,
          });
          return reply("ok", { subscriptionId });
        }
        return reply("ok", {});
      },
    };
  }
}

type Refuse = (
  document: string,
  variables: Readonly<Record<string, unknown>>,
) => string[];

/**
 * Only the fields the document selected, as a GraphQL server answers.
 * @param {ServerMessage} message - The stored message.
 * @param {string} document - The subscription document.
 * @returns {Record<string, unknown>} The projected fields.
 */
export function projectMessage(
  message: ServerMessage,
  document: string,
): Record<string, unknown> {
  const parsed = parseDocument(document);
  const selection =
    parsed.root === "familyChatMessages"
      ? (topLevelFields(parsed.selection).find((f) => f.name === "nodes")
          ?.inner ?? "")
      : parsed.selection;
  const record = asDouble<Record<string, unknown>>(message);
  return Object.fromEntries(
    topLevelFields(selection).map(({ name }) => [name, record[name] ?? null]),
  );
}

/** The joins the server holds back while `holding` is set; each answers "ok" once released. */
interface JoinGate {
  holding: boolean;
  held: (() => void)[];
}

export function createSocketServer(refuse: Refuse): SocketServer {
  const records: SocketRecord[] = [];
  const gate: JoinGate = { held: [], holding: false };
  const subscriptions = new Map<string, SubscriptionEntry>();
  const sockets = new Set<FakeSocket>();
  let nextSubscription = 0;

  const server = {
    answerJoin(): FakePush {
      if (!gate.holding) {
        return reply("ok", {});
      }
      const callbacks = new Map<string, (answer: never) => void>();
      gate.held.push(() => {
        callbacks.get("ok")?.(asDouble<never>({}));
      });
      const push: FakePush = {
        receive(expected, onReply) {
          callbacks.set(expected, onReply);
          return push;
        },
      };
      return push;
    },
    dropSocket(socket: FakeSocket): void {
      for (const [id, entry] of subscriptions) {
        if (entry.socket === socket) {
          subscriptions.delete(id);
        }
      }
    },
    refuse,
    subscribe(entry: SubscriptionEntry): string {
      nextSubscription += 1;
      const id = `__absinthe__:doc:${nextSubscription}`;
      subscriptions.set(id, entry);
      return id;
    },
  };

  return {
    connectorFor(member) {
      return async () => {
        const socket = new FakeSocket(member, server);
        sockets.add(socket);
        records.push(socket.record);
        return socket;
      };
    },
    deliver(roomSlug, message) {
      for (const [id, entry] of subscriptions) {
        if (entry.roomSlug !== roomSlug || !entry.socket.record.open) {
          continue;
        }
        const data = projectMessage(message, entry.document);
        for (const channel of entry.socket.channels) {
          if (channel.topic === id) {
            channel.handlers.get("subscription:data")?.({
              result: { data: { familyChatMessageCommitted: data } },
            });
          }
        }
      }
    },
    heldJoins() {
      return gate.held.length;
    },
    holdJoins() {
      gate.holding = true;
    },
    records,
    releaseJoins() {
      gate.holding = false;
      for (const answer of gate.held.splice(0)) {
        queueMicrotask(answer);
      }
    },
    severAll() {
      for (const socket of sockets) {
        socket.sever();
      }
    },
  };
}
