// A deterministic in-memory room for `history.js`'s plain unit tests: it
// reproduces the server's own cursor contract exactly -- ascending nodes,
// `beforeId`/`afterId` exclusive, `hasOlder`/`hasNewer` computed from what
// the cursor actually excluded -- so the paging decisions are proven against
// the real contract rather than a convenient approximation of it. The
// Gherkin harness uses `graphql_server.ts`, which answers the same contract
// over GraphQL.

import type { RenderableMessage } from "../../js/family_chat/real_store.js";
import type { FetchPage } from "../../js/family_chat/history.js";

/** The year every fake message is committed in. */
const FIXTURE_YEAR = 2026;

function numericId(message: Readonly<Pick<RenderableMessage, "id">>): number {
  return Number(message.id ?? 0);
}

interface TestPageSource {
  fetchPage: FetchPage;
  append: (arrivals: readonly RenderableMessage[]) => void;
  all: () => RenderableMessage[];
}

/**
 * A growable in-memory room. `append` exists so a test can say "messages
 * arrived while the visitor was away" between two opens of the same room.
 * @param {readonly RenderableMessage[]} [seed] - The messages the room starts with.
 * @returns {TestPageSource} The page source.
 */
export function createTestPageSource(
  seed: readonly RenderableMessage[] = [],
): TestPageSource {
  const messages: RenderableMessage[] = [...seed];

  const fetchPage: FetchPage = async ({ beforeId, afterId, limit }) => {
    await Promise.resolve();
    const ordered = messages.toSorted((a, b) => numericId(a) - numericId(b));

    if (afterId !== undefined && afterId !== null) {
      const cursor = Number(afterId);
      const newer = ordered.filter((message) => numericId(message) > cursor);
      return {
        hasNewer: newer.length > limit,
        hasOlder: ordered.some((message) => numericId(message) < cursor),
        nodes: newer.slice(0, limit),
      };
    }

    const upTo =
      beforeId === undefined || beforeId === null
        ? ordered
        : ordered.filter((message) => numericId(message) < Number(beforeId));
    return {
      hasNewer: beforeId !== undefined && beforeId !== null,
      hasOlder: upTo.length > limit,
      nodes: upTo.slice(Math.max(0, upTo.length - limit)),
    };
  };

  return {
    all(): RenderableMessage[] {
      return messages.toSorted((a, b) => numericId(a) - numericId(b));
    },
    append(arrivals: readonly RenderableMessage[]): void {
      messages.push(...arrivals);
    },
    fetchPage,
  };
}

/**
 * Builds `count` committed messages whose ids continue from `startId`,
 * matching the shape `real_store.js` renders.
 * @param {Readonly<{ startId: number; count: number; body: string; senderId?: string; senderDisplayName?: string }>} options - Where the ids start, how many messages, their body text, and their sender.
 * @returns {RenderableMessage[]} The messages.
 */
export function buildTestMessages(
  options: Readonly<{
    startId: number;
    count: number;
    body: string;
    senderId?: string;
    senderDisplayName?: string;
  }>,
): RenderableMessage[] {
  const {
    startId,
    count,
    body,
    senderId = "test-user-family-chat-other",
    senderDisplayName = "Other member",
  } = options;
  return Array.from({ length: count }, (_unused, index) => ({
    body: `${body} ${index + 1}`,
    committedAt: new Date(
      Date.UTC(FIXTURE_YEAR, 0, 1, 0, 0, startId + index),
    ).toISOString(),
    id: String(startId + index),
    senderDisplayName,
    senderId,
    senderKind: "user",
  }));
}
