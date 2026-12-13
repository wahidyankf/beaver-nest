import { asDouble } from "./boundary";
import { type Member, type ServerMessage } from "./graphql_server_schema";
import { parseDocument, topLevelFields } from "./graphql_server_parse";

// --- Socket ----------------------------------------------------------------
type Handler = (payload: Record<string, unknown>) => void;

interface FakePush {
  receive: (status: string, callback: (reply: never) => void) => FakePush;
}

/** One `receive` chain, answered on a later microtask as phoenix does. */
function reply(status: string, payload: unknown): FakePush {
  const callbacks = new Map<string, (reply: never) => void>();
  queueMicrotask(() => callbacks.get(status)?.(asDouble<never>(payload)));
  const push: FakePush = {
    receive(expected, callback) {
      callbacks.set(expected, callback);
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

type ChannelHandle = {
  join: () => FakePush;
  push: (
    event: string,
    payload: Record<string, unknown>,
    receive?: (document: string) => void,
  ) => FakePush;
  on: (event: string, handler: Handler) => void;
  off: (event: string) => void;
};

export class FakeSocket {
  readonly record: SocketRecord;
  readonly channels: { topic: string; handlers: Map<string, Handler> }[] = [];
  private readonly openCallbacks: (() => void)[] = [];
  private readonly joined = new Set<string>();

  private readonly server: {
    subscribe: (entry: SubscriptionEntry) => string;
    dropSocket: (socket: FakeSocket) => void;
    refuse: Refuse;
  };
  constructor(
    member: Member,
    server: {
      subscribe: (entry: SubscriptionEntry) => string;
      dropSocket: (socket: FakeSocket) => void;
      refuse: Refuse;
    },
  ) {
    this.server = server;
    this.record = {
      member: member.id,
      connects: 0,
      disconnects: 0,
      joins: [],
      open: false,
    };
  }

  onOpen(callback: () => void): void {
    this.openCallbacks.push(callback);
  }

  connect(): void {
    if (this.record.open) return;
    this.record.connects += 1;
    queueMicrotask(() => {
      this.record.open = true;
      // phoenix rejoins every channel it had joined when a socket reopens.
      if (this.record.connects > 1) {
        for (const topic of this.joined) this.record.joins.push(topic);
      }
      for (const callback of this.openCallbacks) callback();
    });
  }

  disconnect(callback?: () => void): void {
    this.record.disconnects += 1;
    this.record.open = false;
    this.server.dropSocket(this);
    callback?.();
  }

  sever(): void {
    this.record.open = false;
    this.server.dropSocket(this);
  }

  channel(topic: string, _params: unknown): ChannelHandle {
    const entry = { topic, handlers: new Map<string, Handler>() };
    this.channels.push(entry);
    return {
      join: () => {
        this.record.joins.push(topic);
        this.joined.add(topic);
        return reply("ok", {});
      },
      push: (
        event: string,
        payload: Record<string, unknown>,
        receive?: (document: string) => void,
      ) => {
        if (event === "doc") {
          receive?.(String(payload["query"]));
          const refused = this.server.refuse(
            String(payload["query"]),
            asDouble<Record<string, unknown>>(payload["variables"] ?? {}),
          );
          if (refused.length > 0) return reply("error", { errors: refused });
          const subscriptionId = this.server.subscribe({
            socket: this,
            roomSlug: String(
              asDouble<Record<string, unknown>>(payload["variables"])[
                "roomSlug"
              ],
            ),
            document: String(payload["query"]),
          });
          return reply("ok", { subscriptionId });
        }
        return reply("ok", {});
      },
      on: (event: string, handler: Handler) => {
        entry.handlers.set(event, handler);
      },
      off: (event: string) => {
        entry.handlers.delete(event);
      },
    };
  }
}

type Refuse = (
  document: string,
  variables: Record<string, unknown>,
) => string[];

export function createSocketServer(refuse: Refuse): SocketServer {
  const records: SocketRecord[] = [];
  const subscriptions = new Map<string, SubscriptionEntry>();
  const sockets = new Set<FakeSocket>();
  let nextSubscription = 0;

  const server = {
    refuse,
    subscribe(entry: SubscriptionEntry): string {
      nextSubscription += 1;
      const id = `__absinthe__:doc:${nextSubscription}`;
      subscriptions.set(id, entry);
      return id;
    },
    dropSocket(socket: FakeSocket): void {
      for (const [id, entry] of subscriptions) {
        if (entry.socket === socket) subscriptions.delete(id);
      }
    },
  };

  return {
    records,
    deliver(roomSlug, message) {
      for (const [id, entry] of subscriptions) {
        if (entry.roomSlug !== roomSlug || !entry.socket.record.open) continue;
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
    connectorFor(member) {
      // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
      return async () => {
        const socket = new FakeSocket(member, server);
        sockets.add(socket);
        records.push(socket.record);
        return socket;
      };
    },
    severAll() {
      for (const socket of sockets) socket.sever();
    },
  };
}

/** Only the fields the document selected, as a GraphQL server answers. */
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
