import { post } from "./graphql_server_pages";
import type { GraphqlServer, ServerState } from "./graphql_server_pages";
import { CURRENT_SCHEMA } from "./graphql_server_schema";
import type { Member } from "./graphql_server_schema";
import { parseDocument, validateDocument } from "./graphql_server_parse";
import {
  page,
  rejectUnknownDocuments,
  send,
  webPushAnswer,
} from "./graphql_server_requests";
import { createSocketServer } from "./graphql_server_socket";

interface ClientForResult {
  request: (
    query: string,
    variables: Readonly<Record<string, unknown>>,
    receive?: (document: string) => void,
  ) => Promise<unknown>;
  connectSocket: (path: string) => Promise<unknown>;
}

async function answer(
  server: ServerState,
  member: Member,
  query: string,
  variables: Readonly<Record<string, unknown>>,
  operation: string,
): Promise<unknown> {
  const refused = validateDocument(query, variables, server.schema);
  if (refused.length > 0) {
    server.rejectedDocuments.push(...refused);
    return {
      errors: refused.map((message) => ({
        extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
        message,
      })),
    };
  }
  switch (operation) {
    case "FamilyChatMessages": {
      return page(server, query, variables);
    }
    case "SendFamilyChatMessage": {
      return send(server, member, query, variables);
    }
    default: {
      return webPushAnswer(server, member, operation);
    }
  }
}

function clientFor(server: ServerState, member: Member): ClientForResult {
  const { sockets } = server;
  return {
    connectSocket: sockets.connectorFor(member),
    async request(
      query: string,
      variables: Readonly<Record<string, unknown>>,
      receive?: (document: string) => void,
    ) {
      receive?.(query);
      // A real response never arrives within the turn that sent it.
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      if (
        server.queryFailures > 0 &&
        parseDocument(query).root === "familyChatMessages"
      ) {
        server.queryFailures -= 1;
        throw new TypeError("Failed to fetch");
      }
      if (server.queryHold.holding) {
        server.queryHold.held += 1;
        await new Promise<void>((resolve) => {
          server.queryHold.release.push(resolve);
        });
        server.queryHold.held -= 1;
      }
      const { operation } = parseDocument(query);
      const record = {
        document: query,
        memberId: member.id,
        operation,
        variables,
      };
      server.queries.push(record);
      server.wire.push({ ...record, kind: "request" });
      try {
        return await answer(server, member, query, variables, operation);
      } finally {
        server.wire.push({ ...record, kind: "response" });
      }
    },
  };
}

/**
 * A member signs out: the server records the logout and turns their push binding off.
 * @param {ServerState} server - The server state.
 * @param {string} memberId - The member who signs out.
 */
function logoutMember(server: ServerState, memberId: string): void {
  server.logouts.push(memberId);
  server.pushBindings.set(memberId, false);
}

export function createGraphqlServer(
  options: Readonly<{
    now: () => number;
    roomSlug?: string;
    /**
     * The server's body-to-HTML rendering, as recorded from the production renderer. A body it does not know
     * is answered without `bodyHtml`.
     */
    renderBodyHtml?: (body: string) => string | null;
  }>,
): GraphqlServer {
  const server: ServerState = {
    byId: (id) => server.messages.find((message) => message.id === id),
    clientFor: (member) => clientFor(server, member),
    committedByClientId: new Map(),
    committedFor: (memberId, clientMessageId) =>
      server.committedByClientId.get(`${memberId}:${clientMessageId}`),
    failQueries(count) {
      server.queryFailures = count;
    },
    held: [],
    heldFor: (memberId) =>
      server.held.filter((entry) => entry.memberId === memberId).length +
      server.queryHold.held,
    holdQueries() {
      server.queryHold.holding = true;
    },
    logout: (memberId): void => {
      logoutMember(server, memberId);
    },
    logouts: [],
    messages: [],
    newest: () => server.messages.at(-1),
    nextId: 1000,
    now: options.now,
    outcomes: new Map(),
    post: (postOptions) => post(server, postOptions),
    pushBindings: new Map(),
    queries: [],
    queryFailures: 0,
    queryHold: { held: 0, holding: false, release: [] },
    rejectedDocuments: [],
    releaseHeld() {
      for (const entry of server.held.splice(0)) {
        entry.release();
      }
    },
    releaseQueries() {
      server.queryHold.holding = false;
      for (const release of server.queryHold.release.splice(0)) {
        release();
      }
    },
    renderBodyHtml: options.renderBodyHtml ?? (() => null),
    rollBackTo(next) {
      server.schema = next;
    },
    roomSlug: options.roomSlug ?? "ruang-keluarga",
    schema: CURRENT_SCHEMA,
    sendAttempts: [],
    setSendOutcome: (memberId, outcome): void => {
      server.outcomes.set(memberId, outcome);
    },
    sockets: createSocketServer(
      (document, variables) =>
        rejectUnknownDocuments(server, document, variables),
      options.now,
    ),
    wire: [],
  };
  return server;
}

export {
  MIN_LIMIT,
  MAX_LIMIT,
  DEFAULT_LIMIT,
  serverPreview,
  REVISION_SCHEMA,
  CURRENT_SCHEMA,
} from "./graphql_server_schema";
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
export {
  topLevelFields,
  parseDocument,
  validateDocument,
} from "./graphql_server_parse";
export {
  FakeSocket,
  createSocketServer,
  projectMessage,
} from "./graphql_server_socket";
export type { SocketRecord, SocketServer } from "./graphql_server_socket";
export { post, invalidPageRequest, pageWindow } from "./graphql_server_pages";
export type {
  GraphqlServer,
  ServerState,
  PageResult,
} from "./graphql_server_pages";
export {
  webPushAnswer,
  rejectUnknownDocuments,
  page,
  send,
} from "./graphql_server_requests";
