import type { APIRequestContext, Page } from "@playwright/test";
import {
  decodedResponse,
  familyChatMessagesResultOf,
  graphQlEnvelope,
  sendFamilyChatMessageResultOf,
} from "./graphql-answers.mts";
import type {
  FamilyChatMessage,
  FamilyChatMessagesResult,
  GraphQlResponse,
  SendFamilyChatMessageResult,
} from "./graphql-answers.mts";

export {
  committedMessageOf,
  dataField,
  decodedResponse,
  familyChatMessagesResultOf,
  graphQlEnvelope,
  isFamilyChatMessage,
  selectedPageNodes,
  sendFamilyChatMessageResultOf,
  type FamilyChatMessage,
  type FamilyChatMessageQuote,
  type FamilyChatMessagesResult,
  type GraphQlError,
  type GraphQlResponse,
  type SendFamilyChatMessageResult,
} from "./graphql-answers.mts";

// Minimal GraphQL HTTP client over Playwright's APIRequestContext, which
// carries the browser context's session cookies (and therefore identity)
// automatically: every family_chat_graphql.feature scenario bound here posts
// through it, and the subscription scenarios then drive the real Absinthe
// socket (subscriptions.ts).
//
// The mutation/query shapes here match the real, implemented
// `BnestAppWeb.Schema` exactly (tech-doc 008): `sendFamilyChatMessage` takes
// four top-level arguments (`roomSlug`, `clientMessageId`, `body`, and the
// nullable `replyToMessageId`), never a wrapped `input` object, and
// `family_chat_message`'s fields are `id`, `roomSlug`, `senderKind`,
// `senderId`, `senderDisplayName`, `body`, `committedAt`, and the nullable
// `replyTo` quote -- the idempotency/client-message key is deliberately never
// exposed over GraphQL (an internal dedup mechanism only), so correlating
// "the message I just sent" against a later query must use the
// server-assigned `id`, not a client-supplied key.
//
// `replyTo` is a distinct object type, not a recursive message, so it can
// never carry a quote of its own -- which is why the shape below bottoms out.

export async function readCsrfToken(page: Page): Promise<string> {
  const token = await page.evaluate(
    () =>
      document.querySelector<HTMLMetaElement>("meta[name='csrf-token']")
        ?.content,
  );
  if (token === undefined || token === "") {
    throw new Error("missing csrf-token meta tag on the page");
  }
  return token;
}

/**
 * The HTTP status and the decoded envelope of one POST to `/api/graphql`.
 *
 * @param {APIRequestContext} request - The request context that sends the POST.
 * @param {Record<string, string>} headers - The headers the POST carries.
 * @param {string} query - The GraphQL document.
 * @param {Record<string, unknown>} variables - The variables of the document.
 * @returns {Promise<{ status: number; body: GraphQlResponse }>} The status and the envelope.
 */
export async function postGraphQlWithStatus(
  request: APIRequestContext,
  headers: Readonly<Record<string, string>>,
  query: string,
  variables: Readonly<Record<string, unknown>> = {},
): Promise<{ status: number; body: GraphQlResponse }> {
  const response = await request.post("/api/graphql", {
    data: { query, variables },
    headers,
  });
  return {
    body: graphQlEnvelope(await response.json()),
    status: response.status(),
  };
}

export async function postGraphQl(
  page: Page,
  request: APIRequestContext,
  query: string,
  variables: Readonly<Record<string, unknown>> = {},
): Promise<GraphQlResponse> {
  // Real GraphQL POSTs require the same `x-csrf-token` header a real browser
  // fetch sends (tech-doc 008); Playwright's APIRequestContext shares the
  // page's cookies automatically but never reads or attaches this header on
  // its own, so it is read from the page's own CSRF meta tag here.
  const csrfToken = await readCsrfToken(page);
  const { body } = await postGraphQlWithStatus(
    request,
    { "x-csrf-token": csrfToken },
    query,
    variables,
  );
  return body;
}

export async function sendFamilyChatMessage(
  page: Page,
  request: APIRequestContext,
  body: string,
  clientMessageId: string,
  replyToMessageId: string | null = null,
  attachmentIds: readonly string[] | null = null,
): Promise<GraphQlResponse<SendFamilyChatMessageResult>> {
  const response = await postGraphQl(
    page,
    request,
    `mutation($roomSlug: String!, $clientMessageId: ID!, $body: String!, $replyToMessageId: ID, $attachmentIds: [ID!]) {
      sendFamilyChatMessage(
        roomSlug: $roomSlug
        clientMessageId: $clientMessageId
        body: $body
        replyToMessageId: $replyToMessageId
        attachmentIds: $attachmentIds
      ) {
        id
        roomSlug
        senderKind
        senderId
        senderDisplayName
        body
        bodyHtml
        committedAt
        attachmentIds
        replyTo { id senderKind senderDisplayName bodyPreview }
      }
    }`,
    {
      attachmentIds,
      body,
      clientMessageId,
      replyToMessageId,
      roomSlug: "ruang-keluarga",
    },
  );
  return decodedResponse(response, sendFamilyChatMessageResultOf);
}

/**
 * The server ID of the message a send committed. A send that committed nothing fails here, naming the errors.
 *
 * @param {GraphQlResponse<SendFamilyChatMessageResult>} response - The envelope of the send.
 * @returns {string} The committed message's server ID.
 */
export function committedMessageId(
  response: GraphQlResponse<SendFamilyChatMessageResult>,
): string {
  const id = response.data?.sendFamilyChatMessage?.id;
  if (id === undefined) {
    throw new Error(
      `the send committed no message: ${JSON.stringify(response.errors)}`,
    );
  }
  return id;
}

export interface FamilyChatPageVariables {
  readonly afterId?: string;
  readonly beforeId?: string;
  readonly limit?: number;
}

/**
 * One `familyChatMessages` page of the room, with the cursors given.
 *
 * @param {Page} page - The page whose CSRF token the query carries.
 * @param {APIRequestContext} request - The request context of the page's session.
 * @param {FamilyChatPageVariables} variables - The cursors and the limit of the page.
 * @returns {Promise<GraphQlResponse<FamilyChatMessagesResult>>} The envelope of the page.
 */
export async function queryFamilyChatMessages(
  page: Page,
  request: APIRequestContext,
  variables: FamilyChatPageVariables = {},
): Promise<GraphQlResponse<FamilyChatMessagesResult>> {
  const response = await postGraphQl(
    page,
    request,
    `query($roomSlug: String!, $beforeId: ID, $afterId: ID, $limit: Int) {
      familyChatMessages(roomSlug: $roomSlug, beforeId: $beforeId, afterId: $afterId, limit: $limit) {
        nodes {
          id roomSlug senderKind senderId senderDisplayName body committedAt
          replyTo { id senderKind senderDisplayName bodyPreview }
        }
        hasOlder
        hasNewer
      }
    }`,
    { roomSlug: "ruang-keluarga", ...variables },
  );
  return decodedResponse(response, familyChatMessagesResultOf);
}

export async function queryFamilyChatMessagesAfter(
  page: Page,
  request: APIRequestContext,
  afterId: string,
): Promise<GraphQlResponse<FamilyChatMessagesResult>> {
  return queryFamilyChatMessages(page, request, { afterId });
}

/**
 * The nodes of a page, or a failure naming the errors the server answered
 * instead: a Then that silently read an empty page would pass for the wrong
 * reason.
 *
 * @param {GraphQlResponse<FamilyChatMessagesResult>} response - The envelope of a `familyChatMessages` query.
 * @returns {readonly FamilyChatMessage[]} The page's nodes.
 */
export function pageNodes(
  response: GraphQlResponse<FamilyChatMessagesResult>,
): readonly FamilyChatMessage[] {
  if (response.errors || !response.data?.familyChatMessages) {
    throw new Error(`no message page: ${JSON.stringify(response.errors)}`);
  }
  return response.data.familyChatMessages.nodes;
}

/**
 * The newest message ID the room holds now, or "0" for an empty room.
 *
 * @param {Page} page - The page whose session queries the room.
 * @returns {Promise<string>} The newest message ID, or "0".
 */
export async function newestFamilyChatMessageId(page: Page): Promise<string> {
  const nodes = pageNodes(
    await queryFamilyChatMessages(page, page.context().request),
  );
  return nodes.at(-1)?.id ?? "0";
}
