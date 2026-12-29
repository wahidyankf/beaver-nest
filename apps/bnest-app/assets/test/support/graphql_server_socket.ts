import { asDouble } from "./boundary";
import type { Member, ServerMessage } from "./graphql_server_schema";
import { parseDocument, topLevelFields } from "./graphql_server_parse";

// --- Socket ----------------------------------------------------------------
type Handler = (payload: Readonly<Record<string, unknown>>) => void;

interface FakePush {
  receive: (status: string, callback: (reply: never) => void) => FakePush;
}

/** The topic the GraphQL control channel joins on. */
const CONTROL_TOPIC = "__absinthe__:control";
/** Phoenix's default join timeout, in milliseconds. */
export const PHOENIX_JOIN_TIMEOUT_MS = 10_000;
/** The delays phoenix waits before a channel rejoins after a failed or timed-out join, one per attempt. */
const FIRST_REJOIN_MS = 1000;
const SECOND_REJOIN_MS = 2000;
const THIRD_REJOIN_MS = 5000;
const LATER_REJOIN_MS = 10_000;
const PHOENIX_REJOIN_AFTER_MS = [
  FIRST_REJOIN_MS,
  SECOND_REJOIN_MS,
  THIRD_REJOIN_MS,
  LATER_REJOIN_MS,
];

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

/** A join the server answers once: its status reaches the push's callbacks, and the server hears it. */
interface JoinAnswer {
  push: FakePush;
  settle: (status: string, payload: unknown) => boolean;
}

/** Opens one join answer; `onAnswer` hears the status it settles with. */
type AnswerJoin = (onAnswer: (status: string) => void) => JoinAnswer;

export interface SocketRecord {
  member: string;
  connects: number;
  /** The clock time of every control-channel join frame the socket sent. */
  controlJoinAt: number[];
  disconnects: number;
  joins: string[];
  open: boolean;
}

export interface SocketServer {
  records: readonly SocketRecord[];
  /** Holds every channel join until releaseJoins, as a slow network does. */
  holdJoins: () => void;
  releaseJoins: () => void;
  /** How many joins are waiting for releaseJoins. */
  heldJoins: () => number;
  /** Refuses the next `count` joins with an "error" reply; Infinity refuses every join until refuseNextJoins(0). */
  refuseNextJoins: (count: number) => void;
  /** Holds every subscription document's reply until releaseDocReplies; the server still takes the document at once. */
  holdDocReplies: () => void;
  /** Holds the reply to the next `count` subscription documents only. */
  holdNextDocReplies: (count: number) => void;
  releaseDocReplies: () => void;
  /** How many subscriptions the server holds open. */
  subscriptionCount: () => number;
  /** Makes a channel whose join failed or timed out rejoin by itself, as phoenix does, until the channel is left. */
  enablePhoenixRetries: () => void;
  /** How many channels for `topic` the server's sockets hold that were not left. */
  openChannels: (topic: string) => number;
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

interface ChannelEntry {
  handlers: Map<string, Handler>;
  left: boolean;
  topic: string;
}

interface ChannelHandle {
  join: (timeoutMs?: number) => FakePush;
  leave: () => void;
  push: (
    event: string,
    payload: Readonly<Record<string, unknown>>,
    receive?: (document: string) => void,
  ) => FakePush;
  on: (event: string, handler: Handler) => void;
  off: (event: string) => void;
}

interface ServerSide {
  answerDoc: (status: string, payload: unknown) => FakePush;
  answerJoin: AnswerJoin;
  dropSocket: (socket: FakeSocket) => void;
  now: () => number;
  refuse: Refuse;
  retries: Readonly<{ enabled: boolean }>;
  subscribe: (entry: SubscriptionEntry) => string;
  unsubscribe: (id: string) => void;
}

export class FakeSocket {
  public readonly record: SocketRecord;
  public readonly channels: ChannelEntry[] = [];
  private readonly openCallbacks: (() => void)[] = [];
  private readonly closeCallbacks: (() => void)[] = [];
  private readonly joined = new Set<string>();

  private readonly server: ServerSide;

  public constructor(member: Member, server: Readonly<ServerSide>) {
    this.server = server;
    this.record = {
      connects: 0,
      controlJoinAt: [],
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
    const entry: ChannelEntry = {
      handlers: new Map<string, Handler>(),
      left: false,
      topic,
    };
    this.channels.push(entry);
    let tries = 0;
    let rejoinTimer: ReturnType<typeof setTimeout> | null = null;

    // One join frame: the server answers it, or the join times out when phoenix's retries are on. A failed or timed-out
    // join rejoins by itself, on a growing delay, until the channel is left.
    const joinFrame = (timeoutMs: number): FakePush => {
      if (topic === CONTROL_TOPIC) {
        this.record.controlJoinAt.push(this.server.now());
      }
      this.record.joins.push(topic);
      this.joined.add(topic);
      let timeout: ReturnType<typeof setTimeout> | null = null;
      const answer = this.server.answerJoin((status) => {
        if (timeout !== null) {
          clearTimeout(timeout);
        }
        if (entry.left) {
          return;
        }
        if (status === "ok") {
          tries = 0;
          return;
        }
        if (!this.server.retries.enabled) {
          return;
        }
        const delay =
          PHOENIX_REJOIN_AFTER_MS[
            Math.min(tries, PHOENIX_REJOIN_AFTER_MS.length - 1)
          ] ?? LATER_REJOIN_MS;
        tries += 1;
        rejoinTimer = setTimeout(() => {
          rejoinTimer = null;
          if (!entry.left && this.record.open) {
            joinFrame(timeoutMs);
          }
        }, delay);
      });
      if (this.server.retries.enabled) {
        timeout = setTimeout(() => {
          answer.settle("timeout", {});
        }, timeoutMs);
      }
      return answer.push;
    };

    return {
      join: (timeoutMs = PHOENIX_JOIN_TIMEOUT_MS) => {
        entry.left = false;
        return joinFrame(timeoutMs);
      },
      leave: () => {
        entry.left = true;
        if (rejoinTimer !== null) {
          clearTimeout(rejoinTimer);
          rejoinTimer = null;
        }
        this.joined.delete(topic);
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
            return this.server.answerDoc("error", { errors: refused });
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
          return this.server.answerDoc("ok", { subscriptionId });
        }
        if (event === "unsubscribe") {
          this.server.unsubscribe(String(payload["subscriptionId"]));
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
  refusals: number;
}

export function createSocketServer(
  refuse: Refuse,
  now: () => number = () => 0,
): SocketServer {
  const records: SocketRecord[] = [];
  const gate: JoinGate = { held: [], holding: false, refusals: 0 };
  const docGate: { held: (() => void)[]; holdNext: number; holding: boolean } =
    {
      held: [],
      holdNext: 0,
      holding: false,
    };
  const subscriptions = new Map<string, SubscriptionEntry>();
  const sockets = new Set<FakeSocket>();
  const retries = { enabled: false };
  let nextSubscription = 0;

  const server: ServerSide = {
    answerDoc(status, payload) {
      // The timeout is told to the client, but the reply is still delivered when it comes: the client cancels a
      // subscription that answers after it gave up on it.
      const callbacks = new Map<string, (answer: never) => void>();
      const push: FakePush = {
        receive(expected, onReply) {
          callbacks.set(expected, onReply);
          return push;
        },
      };
      let answered = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const deliver = (answeredWith: string, answer: unknown): void => {
        if (answeredWith !== "timeout") {
          answered = true;
          if (timer !== null) {
            clearTimeout(timer);
          }
        } else if (answered) {
          return;
        }
        queueMicrotask(() =>
          callbacks.get(answeredWith)?.(asDouble<never>(answer)),
        );
      };
      if (retries.enabled) {
        timer = setTimeout(() => {
          deliver("timeout", {});
        }, PHOENIX_JOIN_TIMEOUT_MS);
      }
      const held = docGate.holding || docGate.holdNext > 0;
      if (docGate.holdNext > 0) {
        docGate.holdNext -= 1;
      }
      if (held) {
        docGate.held.push(() => {
          deliver(status, payload);
        });
      } else {
        queueMicrotask(() => {
          deliver(status, payload);
        });
      }
      return push;
    },
    answerJoin(onAnswer) {
      let settled = false;
      const callbacks = new Map<string, (answer: never) => void>();
      const push: FakePush = {
        receive(expected, onReply) {
          callbacks.set(expected, onReply);
          return push;
        },
      };
      const settle = (status: string, payload: unknown): boolean => {
        if (settled) {
          return false;
        }
        settled = true;
        queueMicrotask(() => callbacks.get(status)?.(asDouble<never>(payload)));
        onAnswer(status);
        return true;
      };
      if (gate.refusals > 0) {
        gate.refusals -= 1;
        queueMicrotask(() => {
          settle("error", { reason: "refused" });
        });
      } else if (gate.holding) {
        gate.held.push(() => {
          settle("ok", {});
        });
      } else {
        queueMicrotask(() => {
          settle("ok", {});
        });
      }
      return { push, settle };
    },
    dropSocket(socket: FakeSocket): void {
      for (const [id, entry] of subscriptions) {
        if (entry.socket === socket) {
          subscriptions.delete(id);
        }
      }
    },
    now,
    refuse,
    retries,
    subscribe(entry: SubscriptionEntry): string {
      nextSubscription += 1;
      const id = `__absinthe__:doc:${nextSubscription}`;
      subscriptions.set(id, entry);
      return id;
    },
    unsubscribe(id: string): void {
      subscriptions.delete(id);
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
    enablePhoenixRetries() {
      retries.enabled = true;
    },
    heldJoins() {
      return gate.held.length;
    },
    holdDocReplies() {
      docGate.holding = true;
    },
    holdJoins() {
      gate.holding = true;
    },
    holdNextDocReplies(count) {
      docGate.holdNext = count;
    },
    openChannels(topic) {
      let open = 0;
      for (const socket of sockets) {
        for (const channel of socket.channels) {
          if (channel.topic === topic && !channel.left) {
            open += 1;
          }
        }
      }
      return open;
    },
    records,
    refuseNextJoins(count) {
      gate.refusals = count;
    },
    releaseDocReplies() {
      docGate.holding = false;
      for (const answer of docGate.held.splice(0)) {
        queueMicrotask(answer);
      }
    },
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
    subscriptionCount() {
      return subscriptions.size;
    },
  };
}
