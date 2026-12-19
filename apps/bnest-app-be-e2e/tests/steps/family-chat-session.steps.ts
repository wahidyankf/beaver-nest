// `family_chat_graphql.feature`'s cookie/CSRF and socket-session scenarios at
// the exact origin: a mutation posted with the member's session cookies but
// without the CSRF token, and the GraphQL socket opened by a browser holding
// no identity.

import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { requireResponse, scenario } from "../support/family-chat-state";
import { postGraphQlWithStatus } from "../support/graphql";
import { openFamilyChatSocket } from "../support/subscriptions.mts";

const HTTP_FORBIDDEN = 403;

// @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: A mutation without a valid CSRF token is rejected
// @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: The socket rejects a connection with no valid session

const { Then, When } = createBdd();

When(
  "the user sends a family chat message mutation with a missing CSRF token",
  async ({ page }) => {
    const { status, body } = await postGraphQlWithStatus(
      page.context().request,
      {},
      `mutation($roomSlug: String!, $clientMessageId: ID!, $body: String!) {
        sendFamilyChatMessage(roomSlug: $roomSlug, clientMessageId: $clientMessageId, body: $body) { id }
      }`,
      {
        body: "no csrf",
        clientMessageId: randomUUID(),
        roomSlug: "ruang-keluarga",
      },
    );
    scenario.httpStatus = status;
    scenario.response = body;
  },
);

Then(
  "the response is a 403 envelope with a safe {string} error",
  ({ page: _page }, code: string) => {
    expect(scenario.httpStatus).toBe(HTTP_FORBIDDEN);
    const response = requireResponse();
    expect(response.data ?? null).toBeNull();
    expect(response.errors?.map((error) => error.extensions?.["code"])).toEqual(
      [code],
    );
  },
);

When(
  "the visitor's browser opens the family chat GraphQL socket",
  async ({ page }) => {
    scenario.socketOutcome = await openFamilyChatSocket(page);
  },
);

Then("the socket handshake is rejected", () => {
  expect(scenario.socketOutcome).toBe("rejected");
});
