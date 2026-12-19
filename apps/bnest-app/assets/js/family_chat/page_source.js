// How `history.js` asks for a page of a room's conversation: tech-doc 008's
// `familyChatMessages` query.

import { request as graphqlRequest } from "./graphql.js";
import { familyChatMessagesQuery } from "./operations.js";
import { isRenderableMessage } from "./message_render.js";

/** How many already-read messages to keep above the unread marker. */
export const CONTEXT_PAGE_SIZE = 20;

/** The server's own maximum page size (`BnestApp.FamilyChat`'s `@max_limit`). */
export const MESSAGE_PAGE_SIZE = 50;

/** @typedef {import("./history.js").FetchPage} FetchPage */

/**
 * The `familyChatMessages` page in a query's data, or null when the answer has none. Its nodes are not checked here.
 * @param {unknown} data
 * @returns {{nodes: unknown[], hasOlder: boolean, hasNewer: boolean} | null}
 */
export function messagesPageOf(data) {
  if (
    typeof data !== "object" ||
    data === null ||
    !("familyChatMessages" in data)
  ) {
    return null;
  }
  const page = data.familyChatMessages;
  if (typeof page !== "object" || page === null) {
    return null;
  }
  return {
    hasNewer: "hasNewer" in page && page.hasNewer === true,
    hasOlder: "hasOlder" in page && page.hasOlder === true,
    nodes: "nodes" in page && Array.isArray(page.nodes) ? page.nodes : [],
  };
}

/**
 * @param {string} roomSlug
 * @param {{request?: import("./graphql.js").GraphqlRequest}} [options]
 * @returns {{fetchPage: FetchPage}}
 */
export function createRealPageSource(
  roomSlug,
  { request = graphqlRequest } = {},
) {
  const document = familyChatMessagesQuery();

  /** @type {FetchPage} */
  async function fetchPage({ beforeId, afterId, limit }) {
    const result = await request(document, {
      afterId: afterId ?? undefined,
      beforeId: beforeId ?? undefined,
      limit,
      roomSlug,
    });
    const page = messagesPageOf(result.data);
    return {
      hasNewer: page?.hasNewer ?? false,
      hasOlder: page?.hasOlder ?? false,
      nodes: page?.nodes.filter(isRenderableMessage) ?? [],
    };
  }

  return { fetchPage };
}
