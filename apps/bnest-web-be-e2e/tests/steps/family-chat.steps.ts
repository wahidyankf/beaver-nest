// `family_chat_graphql.feature`'s plain subscription and afterId catch-up scenarios: one event per committed message,
// and a message committed before the subscription started caught up through afterId.
//
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A subscriber receives exactly one event per committed message
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A subscriber catches up a missed event through afterId

import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { login } from "../support/authentication";
import {
  requireCatchUp,
  requireIdentity,
  scenario,
} from "../support/family-chat-state";
import { currentIdentities } from "../support/instance-identities";
import {
  committedMessageId,
  committedMessageOf,
  pageNodes,
  postGraphQl,
  queryFamilyChatMessagesAfter,
  selectedPageNodes,
  sendFamilyChatMessage,
} from "../support/graphql";
import { stringAt } from "../../../../libs/ts-test-support/src/e2e/json-object.mts";
import {
  closeFamilyChatSubscription,
  connectFamilyChatSubscription,
  familyChatSubscriptionEvents,
} from "../support/subscriptions.mts";

// The fixed window a second event would have to arrive in.
const SETTLE_WINDOW_MS = 2000;

// The family_chat_graphql.feature scenarios a live Absinthe subscription push
// requires -- the original pair here, and the reply plan's pair proving a
// quote survives both arrival paths (the live push and the afterId catch-up)
// in family-chat-reply.steps.ts. The feature's other scenarios are bound in
// family-chat-queries, -send, -quote, -web-push and -session.steps.ts; the
// few that carry @e2e-exempt name their boundary mismatch in the feature
// file. The one family_chat_operations.feature scenario bound at this layer
// lives in family-chat-operations.steps.ts.

const { After, Given, Then, When } = createBdd();

// Playwright tears the page down after each test regardless, which drops
// the WebSocket too; this just closes it a little earlier and more
// explicitly so a slow close never bleeds into the next test's timing.
After(async ({ page }) => {
  await closeFamilyChatSubscription(page);
});

// `family_chat_message`'s GraphQL type has no client-facing
// idempotency/client-message-id field (tech-doc 008 -- it is an internal
// dedup mechanism only), so every correlation below uses the
// server-assigned `id`, never a client-chosen key.
const SUBSCRIPTION_QUERY = `subscription($roomSlug: String!) {
  familyChatMessageCommitted(roomSlug: $roomSlug) {
    id
    roomSlug
    senderKind
    senderId
    senderDisplayName
    body
    bodyHtml
    committedAt
    replyTo { id senderKind senderDisplayName bodyPreview }
  }
}`;

Given(
  "the user holds an authorized {string} subscription for {string}",
  async (
    { page, browser: _browser },
    _subscriptionName: string,
    roomSlug: string,
  ) => {
    scenario.identity = currentIdentities();
    await page.context().clearCookies();
    await login(page, requireIdentity().admin);
    // Establishing the connection here, before the "another member" step
    // below sends, is what lets the assertion later prove "exactly one".
    await connectFamilyChatSubscription(page, SUBSCRIPTION_QUERY, { roomSlug });
  },
);

When(
  "another member sends the family chat message {string} with a fresh client message ID",
  async ({ browser, request: _request }, body: string) => {
    scenario.clientMessageId = randomUUID();
    const otherContext = await browser.newContext();
    try {
      const otherPage = await otherContext.newPage();
      await login(otherPage, requireIdentity().child);
      const result = await sendFamilyChatMessage(
        otherPage,
        otherContext.request,
        body,
        scenario.clientMessageId,
      );
      expect(result.errors, JSON.stringify(result.errors)).toBeUndefined();
      scenario.serverMessageId = committedMessageId(result);
    } finally {
      await otherContext.close();
    }
  },
);

Then(
  "the subscriber receives exactly one committed-message event matching that message",
  async ({ page }) => {
    await expect
      .poll(
        async () => {
          const events = await familyChatSubscriptionEvents(page);
          return events.length;
        },
        {
          timeout: 10_000,
        },
      )
      .toBe(1);
    const [event] = await familyChatSubscriptionEvents(page);
    expect(event, "expected exactly one subscription event").toBeDefined();
    expect(event === undefined ? undefined : committedMessageOf(event).id).toBe(
      scenario.serverMessageId,
    );
  },
);

Then(
  "a duplicate retry of the same client message ID publishes no second event",
  async ({ browser, page }) => {
    const otherContext = await browser.newContext();
    try {
      const otherPage = await otherContext.newPage();
      await login(otherPage, requireIdentity().child);
      // Re-sends the exact same client message ID captured above: a fresh
      // UUID here would commit a genuinely new message instead of
      // exercising idempotent retry, which is the entire point of this
      // scenario.
      const retry = await sendFamilyChatMessage(
        otherPage,
        otherContext.request,
        "duplicate retry body",
        scenario.clientMessageId,
      );
      expect(retry.errors, JSON.stringify(retry.errors)).toBeUndefined();
      expect(retry.data?.sendFamilyChatMessage?.id).toBe(
        scenario.serverMessageId,
      );
    } finally {
      await otherContext.close();
    }
    // A fixed settle window, not a poll-to-N: the assertion is that the
    // count stays at 1, so polling for "!= 1" would also pass on a event
    // that never arrives, which proves nothing.
    await new Promise((resolve) => {
      setTimeout(resolve, SETTLE_WINDOW_MS);
    });
    const events = await familyChatSubscriptionEvents(page);
    expect(events.map((event) => committedMessageOf(event).id)).toEqual([
      scenario.serverMessageId,
    ]);
  },
);

Given(
  "a message committed before the user's subscription started",
  async ({ page, browser: _browser }) => {
    scenario.identity = currentIdentities();
    await page.context().clearCookies();
    await login(page, requireIdentity().admin);

    // Captures a genuine baseline ID *before* sending the pre-subscription
    // message: the later "queries ... after their last known committed
    // message ID" step must cursor from a point strictly before this
    // message (afterId is exclusive-after), or the very message this
    // scenario expects to "catch up" on would never appear in its own
    // results.
    const before = await postGraphQl(
      page,
      page.context().request,
      `query($roomSlug: String!) { familyChatMessages(roomSlug: $roomSlug) { nodes { id } } }`,
      { roomSlug: "ruang-keluarga" },
    );
    expect(before.errors, JSON.stringify(before.errors)).toBeUndefined();
    const knownIds = selectedPageNodes(before).map((node) =>
      Number(stringAt(node, "id", "a family chat message node")),
    );
    scenario.afterId = String(knownIds.length > 0 ? Math.max(...knownIds) : 0);

    scenario.clientMessageId = randomUUID();
    const result = await sendFamilyChatMessage(
      page,
      page.context().request,
      "committed before subscription",
      scenario.clientMessageId,
    );
    expect(result.errors, JSON.stringify(result.errors)).toBeUndefined();
    scenario.serverMessageId = committedMessageId(result);
  },
);

When(
  "the user establishes the {string} subscription for {string}",
  async ({ page }, _subscriptionName: string, roomSlug: string) => {
    await connectFamilyChatSubscription(page, SUBSCRIPTION_QUERY, { roomSlug });
  },
);

When(
  "the user queries family chat messages after their last known committed message ID",
  async ({ page }) => {
    scenario.catchUp = await queryFamilyChatMessagesAfter(
      page,
      page.context().request,
      scenario.afterId,
    );
  },
);

Then(
  "the response includes the message committed before the subscription started",
  () => {
    const nodes = pageNodes(requireCatchUp());
    expect(nodes.some((node) => node.id === scenario.serverMessageId)).toBe(
      true,
    );
  },
);
