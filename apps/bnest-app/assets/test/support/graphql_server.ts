import {
  type GraphqlServer,
  type ServerState,
  post,
} from "./graphql_server_pages";
import { CURRENT_SCHEMA, type Member } from "./graphql_server_schema";
import { parseDocument, validateDocument } from "./graphql_server_parse";
import {
  page,
  rejectUnknownDocuments,
  send,
  webPushAnswer,
} from "./graphql_server_requests";
import { createSocketServer } from "./graphql_server_socket";

type ClientForResult = {
  request(
    query: string,
    variables: Record<string, unknown>,
    receive?: (document: string) => void,
  ): Promise<unknown>;
  connectSocket: (path: string) => Promise<unknown>;
};

function clientFor(server: ServerState, member: Member): ClientForResult {
  const { sockets } = server;
  return {
    async request(
      query: string,
      variables: Record<string, unknown>,
      receive?: (document: string) => void,
    ) {
      receive?.(query);
      // A real response never arrives within the turn that sent it.
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      const { operation } = parseDocument(query);
      const record = {
        memberId: member.id,
        operation,
        variables,
        document: query,
      };
      server.queries.push(record);
      server.wire.push({ ...record, kind: "request" });
      try {
        return await answer(server, member, query, variables, operation);
      } finally {
        server.wire.push({ ...record, kind: "response" });
      }
    },
    connectSocket: sockets.connectorFor(member),
  };
}

// oxlint-disable-next-line require-await -- the server double answers through a Promise, as the network does
async function answer(
  server: ServerState,
  member: Member,
  query: string,
  variables: Record<string, unknown>,
  operation: string,
): Promise<unknown> {
  const refused = validateDocument(query, variables, server.schema);
  if (refused.length > 0) {
    server.rejectedDocuments.push(...refused);
    return {
      errors: refused.map((message) => ({
        message,
        extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
      })),
    };
  }
  switch (operation) {
    case "FamilyChatMessages":
      return page(server, query, variables);
    case "SendFamilyChatMessage":
      return send(server, member, query, variables);
    default:
      return webPushAnswer(server, member, operation);
  }
}

/** A member signs out: the server records the logout and turns their push binding off. */
function logoutMember(server: ServerState, memberId: string): void {
  server.logouts.push(memberId);
  server.pushBindings.set(memberId, false);
}

export function createGraphqlServer(options: {
  now: () => number;
  roomSlug?: string;
  /**
   * The server's body-to-HTML rendering, as recorded from the production renderer. A body it does not know
   * is answered without `bodyHtml`.
   */
  renderBodyHtml?: (body: string) => string | null;
}): GraphqlServer {
  const server: ServerState = {
    now: options.now,
    roomSlug: options.roomSlug ?? "ruang-keluarga",
    renderBodyHtml: options.renderBodyHtml ?? (() => null),
    messages: [],
    committedByClientId: new Map(),
    outcomes: new Map(),
    held: [],
    schema: CURRENT_SCHEMA,
    nextId: 1000,
    sendAttempts: [],
    queries: [],
    wire: [],
    rejectedDocuments: [],
    logouts: [],
    sockets: createSocketServer((document, variables) =>
      rejectUnknownDocuments(server, document, variables),
    ),
    pushBindings: new Map(),
    setSendOutcome: (memberId, outcome) =>
      void server.outcomes.set(memberId, outcome),
    releaseHeld() {
      for (const entry of server.held.splice(0)) entry.release();
    },
    heldFor: (memberId) =>
      server.held.filter((entry) => entry.memberId === memberId).length,
    logout: (memberId) => logoutMember(server, memberId),
    rollBackTo(next) {
      server.schema = next;
    },
    post: (postOptions) => post(server, postOptions),
    byId: (id) => server.messages.find((message) => message.id === id),
    committedFor: (memberId, clientMessageId) =>
      server.committedByClientId.get(`${memberId}:${clientMessageId}`),
    newest: () => server.messages.at(-1),
    clientFor: (member) => clientFor(server, member),
  };
  return server;
}

export * from "./graphql_server_schema";
export * from "./graphql_server_parse";
export * from "./graphql_server_socket";
export * from "./graphql_server_pages";
export * from "./graphql_server_requests";

export { REVISION_SCHEMA } from "./graphql_server_schema";
export type {
  Quote,
  ServerMessage,
  Member,
  SendOutcome,
  SendAttempt,
  QueryRecord,
  WireEvent,
  PostOptions,
  FieldSet,
  RootField,
  SchemaSnapshot,
} from "./graphql_server_schema";
export { parseDocument, validateDocument } from "./graphql_server_parse";
export { FakeSocket } from "./graphql_server_socket";
export type { SocketRecord } from "./graphql_server_socket";
export type { GraphqlServer } from "./graphql_server_pages";
