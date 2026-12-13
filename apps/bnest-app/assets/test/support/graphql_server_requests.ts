import { asDouble } from "./boundary";
import {
  type PageResult,
  type ServerState,
  invalidPageRequest,
  pageWindow,
  post,
} from "./graphql_server_pages";
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  MIN_LIMIT,
  type Member,
  type SendAttempt,
  type ServerMessage,
} from "./graphql_server_schema";
import { validateDocument } from "./graphql_server_parse";
import { projectMessage } from "./graphql_server_socket";

/** The web push calls the server double answers from its push bindings. */
export function webPushAnswer(
  server: ServerState,
  member: Member,
  operation: string,
): unknown {
  switch (operation) {
    case "WebPushConfiguration":
      return {
        data: {
          webPushConfiguration: {
            available: true,
            publicKey: "BPublicKeyForTests",
          },
        },
      };
    case "CurrentWebPushSubscription":
      return {
        data: {
          currentWebPushSubscription: {
            enabled: server.pushBindings.get(member.id) === true,
            expirationTime: null,
          },
        },
      };
    case "UpsertWebPushSubscription":
      server.pushBindings.set(member.id, true);
      return {
        data: {
          upsertWebPushSubscription: {
            enabled: true,
            expirationTime: null,
          },
        },
      };
    case "DisableCurrentWebPushSubscription":
      server.pushBindings.set(member.id, false);
      return {
        data: {
          disableCurrentWebPushSubscription: {
            enabled: false,
            expirationTime: null,
          },
        },
      };
    default:
      throw new Error(`the server double has no ${operation}`);
  }
}

/** Records a document the server refuses, and gives the refusal to the socket server. */
export function rejectUnknownDocuments(
  server: ServerState,
  document: string,
  variables: Record<string, unknown>,
): string[] {
  const refused = validateDocument(document, variables, server.schema);
  server.rejectedDocuments.push(...refused);
  return refused;
}

export function page(
  server: ServerState,
  document: string,
  variables: Record<string, unknown>,
): PageResult {
  const { messages } = server;
  const limit = Number(variables["limit"] ?? DEFAULT_LIMIT);
  const beforeId = variables["beforeId"];
  const afterId = variables["afterId"];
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
        nodes: nodes.map((message) => projectMessage(message, document)),
        hasOlder,
        hasNewer,
      },
    },
  };
}

export async function send(
  server: ServerState,
  member: Member,
  document: string,
  variables: Record<string, unknown>,
): Promise<unknown> {
  const { outcomes, held } = server;
  const clientMessageId = String(variables["clientMessageId"]);
  const outcome = outcomes.get(member.id) ?? "commit";
  const attempt: SendAttempt = {
    at: server.now(),
    memberId: member.id,
    clientMessageId,
    body: String(variables["body"]),
    attachmentIds: Array.isArray(variables["attachmentIds"])
      ? variables["attachmentIds"].map(String)
      : [],
    replyToMessageId:
      variables["replyToMessageId"] === undefined
        ? undefined
        : String(asDouble<string>(variables["replyToMessageId"])),
    outcome: typeof outcome === "string" ? outcome : outcome.code,
  };
  server.sendAttempts.push(attempt);

  if (outcome === "offline") throw new TypeError("Failed to fetch");
  if (typeof outcome === "object") {
    return {
      data: { sendFamilyChatMessage: null },
      errors: [{ message: outcome.code, extensions: { code: outcome.code } }],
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
      body: attempt.body,
      sender: member,
      attachmentIds: attempt.attachmentIds,
      replyToMessageId: attempt.replyToMessageId,
    });
  committedByClientId.set(key, committed);
  return committed;
}
