// The send transport for `outbox.js` -- split out of `family_chat.js` purely
// to stay under this project's max-lines lint budget.

import { request as graphqlRequest } from "./graphql.js";
import {
  sendFamilyChatMessageMutation,
  NON_RETRYABLE_CODES,
} from "./operations.js";

/**
 * @param {string} roomSlug
 * @param {{clientMessageId: string, body: string, replyToMessageId?: string, attachmentIds?: string[]}} message
 * @param {boolean} includeAttachments
 * @returns {Record<string, unknown>}
 */
function transportVariables(roomSlug, message, includeAttachments) {
  const { clientMessageId, body, replyToMessageId, attachmentIds } = message;
  return {
    body,
    clientMessageId,
    roomSlug,
    ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
    ...(includeAttachments && attachmentIds !== undefined
      ? { attachmentIds }
      : {}),
  };
}

/**
 * The errors of a GraphQL answer, as a list: an answer without them has none.
 * @param {unknown} errors
 * @returns {unknown[]}
 */
function errorList(errors) {
  return Array.isArray(errors) ? errors : [];
}

/**
 * @param {unknown[]} errors
 * @returns {boolean}
 */
function mentionsAttachments(errors) {
  return errors.some(
    (error) =>
      typeof error === "object" &&
      error !== null &&
      "message" in error &&
      typeof error.message === "string" &&
      error.message.includes("attachmentIds"),
  );
}

/**
 * The `extensions.code` of one GraphQL error, or null when it has none.
 * @param {unknown} error
 * @returns {unknown}
 */
function errorCode(error) {
  if (typeof error !== "object" || error === null || !("extensions" in error)) {
    return null;
  }
  const { extensions } = error;
  if (
    typeof extensions !== "object" ||
    extensions === null ||
    !("code" in extensions)
  ) {
    return null;
  }
  return extensions.code;
}

/**
 * The committed message in a send's answer, when there is one.
 * @param {unknown} data
 * @returns {object | null}
 */
function committedMessageOf(data) {
  if (
    typeof data !== "object" ||
    data === null ||
    !("sendFamilyChatMessage" in data)
  ) {
    return null;
  }
  const { sendFamilyChatMessage } = data;
  return typeof sendFamilyChatMessage === "object" &&
    sendFamilyChatMessage !== null
    ? sendFamilyChatMessage
    : null;
}

/**
 * The GraphQL-backed transport: the only path a message ever takes to reach
 * the server, and the one place a server answer is classified for the
 * outbox -- a request that never got an answer is retryable, an expired
 * session pauses the queue, and an error code is terminal or retryable by
 * tech-doc 008's matrix.
 *
 * @param {string} roomSlug
 * @param {{request?: import("./graphql.js").GraphqlRequest}} [options]
 * @returns {(message: {clientMessageId: string, body: string, replyToMessageId?: string, attachmentIds?: string[]}) => Promise<import("./outbox.js").TransportResult>}
 */
export function createRealTransport(
  roomSlug,
  { request = graphqlRequest } = {},
) {
  // A slot rolled back to before photos existed refuses any document that
  // names attachmentIds. The first such refusal switches this transport to
  // the attachment-free document for good; a photo message against such a
  // slot then fails terminally rather than going out text-only.
  let includeAttachments = true;
  /**
   * @param {{clientMessageId: string, body: string, replyToMessageId?: string, attachmentIds?: string[]}} message
   * @returns {Promise<import("./outbox.js").TransportResult>}
   */
  return async function realTransport(message) {
    const wantsPhotos = (message.attachmentIds?.length ?? 0) > 0;
    let response;
    try {
      response = await request(
        sendFamilyChatMessageMutation(includeAttachments),
        transportVariables(roomSlug, message, includeAttachments),
      );
    } catch {
      return { ok: false, retryable: true };
    }

    const firstErrors = errorList(response.errors);
    if (firstErrors.length > 0 && mentionsAttachments(firstErrors)) {
      includeAttachments = false;
      if (wantsPhotos) {
        return { ok: false, retryable: false };
      }
      try {
        response = await request(
          sendFamilyChatMessageMutation(false),
          transportVariables(roomSlug, message, false),
        );
      } catch {
        return { ok: false, retryable: true };
      }
    }

    const errors = errorList(response.errors);
    if (errors.length > 0) {
      const code = errorCode(errors[0]);
      if (code === "UNAUTHENTICATED") {
        return { authExpired: true, ok: false };
      }
      return {
        ok: false,
        retryable: !(typeof code === "string" && NON_RETRYABLE_CODES.has(code)),
      };
    }

    const committed = committedMessageOf(response.data);
    return committed
      ? { message: committed, ok: true }
      : { ok: false, retryable: true };
  };
}
