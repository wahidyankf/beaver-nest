// The send transport for `outbox.js` -- split out of `family_chat.js` purely
// to stay under this project's max-lines lint budget.

import { request as graphqlRequest } from "./graphql.js";
import {
  sendFamilyChatMessageMutation,
  NON_RETRYABLE_CODES,
} from "./operations.js";

/**
 * The GraphQL-backed transport: the only path a message ever takes to reach
 * the server, and the one place a server answer is classified for the
 * outbox -- a request that never got an answer is retryable, an expired
 * session pauses the queue, and an error code is terminal or retryable by
 * tech-doc 008's matrix.
 *
 * @param {string} roomSlug
 * @param {{request?: import("./graphql.js").GraphqlRequest}} [options]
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

    if (response.errors?.length && mentionsAttachments(response.errors)) {
      includeAttachments = false;
      if (wantsPhotos) return { ok: false, retryable: false };
      try {
        response = await request(
          sendFamilyChatMessageMutation(false),
          transportVariables(roomSlug, message, false),
        );
      } catch {
        return { ok: false, retryable: true };
      }
    }

    if (response.errors?.length) {
      const code = response.errors[0]?.extensions?.code;
      if (code === "UNAUTHENTICATED") return { ok: false, authExpired: true };
      return { ok: false, retryable: !NON_RETRYABLE_CODES.has(code) };
    }

    const committed = response.data?.sendFamilyChatMessage;
    return committed
      ? { ok: true, message: committed }
      : { ok: false, retryable: true };
  };
}

/**
 * @param {string} roomSlug
 * @param {{clientMessageId: string, body: string, replyToMessageId?: string, attachmentIds?: string[]}} message
 * @param {boolean} includeAttachments
 */
function transportVariables(roomSlug, message, includeAttachments) {
  const { clientMessageId, body, replyToMessageId, attachmentIds } = message;
  return {
    roomSlug,
    clientMessageId,
    body,
    ...(replyToMessageId === undefined ? {} : { replyToMessageId }),
    ...(includeAttachments && attachmentIds !== undefined
      ? { attachmentIds }
      : {}),
  };
}

/** @param {{message?: string}[]} errors */
function mentionsAttachments(errors) {
  return errors.some((error) =>
    (error.message ?? "").includes("attachmentIds"),
  );
}
