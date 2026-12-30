import { asDouble } from "./boundary";
import { invalidPageRequest, pageWindow, post } from "./graphql_server_pages";
import type { PageResult, ServerState } from "./graphql_server_pages";
import { DEFAULT_LIMIT, MAX_LIMIT, MIN_LIMIT } from "./graphql_server_schema";
import type {
  Member,
  SendAttempt,
  ServerMessage,
} from "./graphql_server_schema";
import { validateDocument } from "./graphql_server_parse";
import { projectMessage } from "./graphql_server_socket";

/**
 * The web push calls the server double answers from its push bindings.
 * @param {ServerState} server - The server state.
 * @param {Member} member - The calling member.
 * @param {string} operation - The operation name.
 * @returns {unknown} The operation's answer.
 */
export function webPushAnswer(
  server: ServerState,
  member: Member,
  operation: string,
): unknown {
  switch (operation) {
    case "WebPushConfiguration": {
      return {
        data: {
          webPushConfiguration: {
            available: true,
            publicKey: "BPublicKeyForTests",
          },
        },
      };
    }
    case "CurrentWebPushSubscription": {
      return {
        data: {
          currentWebPushSubscription: {
            enabled: server.pushBindings.get(member.id) === true,
            expirationTime: null,
          },
        },
      };
    }
    case "UpsertWebPushSubscription": {
      server.pushBindings.set(member.id, true);
      return {
        data: {
          upsertWebPushSubscription: {
            enabled: true,
            expirationTime: null,
          },
        },
      };
    }
    case "DisableCurrentWebPushSubscription": {
      server.pushBindings.set(member.id, false);
      return {
        data: {
          disableCurrentWebPushSubscription: {
            enabled: false,
            expirationTime: null,
          },
        },
      };
    }
    default: {
      throw new Error(`the server double has no ${operation}`);
    }
  }
}

/**
 * Records a document the server refuses, and gives the refusal to the socket server.
 * @param {ServerState} server - The server state.
 * @param {string} document - The GraphQL document.
 * @param {Readonly<Record<string, unknown>>} variables - The document's variables.
 * @returns {string[]} The refusals, empty when the document is accepted.
 */
export function rejectUnknownDocuments(
  server: ServerState,
  document: string,
  variables: Readonly<Record<string, unknown>>,
): string[] {
  const refused = validateDocument(document, variables, server.schema);
  server.rejectedDocuments.push(...refused);
  return refused;
}

export function page(
  server: ServerState,
  document: string,
  variables: Readonly<Record<string, unknown>>,
): PageResult {
  const { messages } = server;
  const limit = Number(variables["limit"] ?? DEFAULT_LIMIT);
  const { beforeId } = variables;
  const { afterId } = variables;
  const bothCursors =
    beforeId !== undefined &&
    beforeId !== null &&
    afterId !== undefined &&
    afterId !== null;
  if (
    bothCursors ||
    !Number.isInteger(limit) ||
    limit < MIN_LIMIT ||
    limit > MAX_LIMIT
  ) {
    return invalidPageRequest();
  }
  const ordered = [...messages].toSorted((a, b) => Number(a.id) - Number(b.id));
  const { nodes, hasOlder, hasNewer } = pageWindow(
    ordered,
    limit,
    beforeId,
    afterId,
  );
  return {
    data: {
      familyChatMessages: {
        hasNewer,
        hasOlder,
        nodes: nodes.map((message) => projectMessage(message, document)),
      },
    },
  };
}

function commitAttempt(
  server: ServerState,
  member: Member,
  attempt: SendAttempt,
): ServerMessage {
  const { committedByClientId } = server;
  const key = `${member.id}:${attempt.clientMessageId}`;
  const committed =
    committedByClientId.get(key) ??
    post(server, {
      attachmentIds: attempt.attachmentIds,
      body: attempt.body,
      replyToMessageId: attempt.replyToMessageId,
      sender: member,
    });
  committedByClientId.set(key, committed);
  return committed;
}

export async function send(
  server: ServerState,
  member: Member,
  document: string,
  variables: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const { outcomes, held } = server;
  const clientMessageId = String(variables["clientMessageId"]);
  const outcome = outcomes.get(member.id) ?? "commit";
  const attempt: SendAttempt = {
    at: server.now(),
    attachmentIds: Array.isArray(variables["attachmentIds"])
      ? variables["attachmentIds"].map(String)
      : [],
    body: String(variables["body"]),
    clientMessageId,
    memberId: member.id,
    outcome: typeof outcome === "string" ? outcome : outcome.code,
    replyToMessageId:
      variables["replyToMessageId"] === undefined
        ? undefined
        : asDouble<string>(variables["replyToMessageId"]),
  };
  server.sendAttempts.push(attempt);

  if (outcome === "offline") {
    throw new TypeError("Failed to fetch");
  }
  if (typeof outcome === "object") {
    return {
      data: { sendFamilyChatMessage: null },
      errors: [{ extensions: { code: outcome.code }, message: outcome.code }],
    };
  }
  if (outcome === "hold") {
    await new Promise<void>((resolve) => {
      held.push({ memberId: member.id, release: resolve });
    });
  }

  const committed = commitAttempt(server, member, attempt);
  return {
    data: { sendFamilyChatMessage: projectMessage(committed, document) },
  };
}
