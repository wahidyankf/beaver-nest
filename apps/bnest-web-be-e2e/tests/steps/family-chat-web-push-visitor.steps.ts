// `family_chat_graphql.feature`'s Web Push visitor scenarios: a caller with no
// session runs each subscription operation. Split from family-chat-web-push.steps.ts
// (max-lines); the visitor answers live only in this file.
//
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A visitor with no session is refused every Web Push subscription operation

import { randomBytes, randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { dataField, postGraphQl } from "../support/graphql";
import type { GraphQlResponse } from "../support/graphql";
import { isRecord } from "../../../../libs/ts-test-support/src/e2e/json-object.mts";
import { instanceRowCounts } from "../support/instance-records";

// A Web Push subscription's auth secret is 16 random bytes; its p256dh key is an uncompressed P-256 point of 65 bytes.
const AUTH_SECRET_BYTES = 16;
const P256DH_KEY_BYTES = 65;
// The upsert, the disable, and the state query.
const SUBSCRIPTION_OPERATIONS = 3;

const { When, Then } = createBdd();

const STATE_FIELDS = "enabled expirationTime";

// --- A visitor with no session (family_chat_graphql.feature) -------------------

// The visitor's three subscription answers and configuration answer. The When that asks them sets both afresh.
let visitorAnswers: GraphQlResponse[] = [];
let visitorConfiguration: GraphQlResponse | undefined;

When(
  "the caller runs each Web Push subscription operation",
  async ({ page }) => {
    const { request } = page.context();
    visitorAnswers = [
      await postGraphQl(
        page,
        request,
        `mutation($endpoint: String!, $p256dh: String!, $auth: String!) {
        upsertWebPushSubscription(endpoint: $endpoint, p256dh: $p256dh, auth: $auth) { ${STATE_FIELDS} }
      }`,
        {
          auth: randomBytes(AUTH_SECRET_BYTES).toString("base64url"),
          endpoint: `https://push.allowed.example.com/test-user-${randomUUID()}`,
          p256dh: randomBytes(P256DH_KEY_BYTES).toString("base64url"),
        },
      ),
      await postGraphQl(
        page,
        request,
        `mutation { disableCurrentWebPushSubscription { ${STATE_FIELDS} } }`,
      ),
      await postGraphQl(
        page,
        request,
        `query { currentWebPushSubscription { ${STATE_FIELDS} } }`,
      ),
    ];
    visitorConfiguration = await postGraphQl(
      page,
      request,
      "query { webPushConfiguration { available publicKey } }",
    );
  },
);

Then(
  "each Web Push subscription operation answers a safe {string} error reading {string}",
  // oxlint-disable-next-line eslint/no-empty-pattern -- playwright-bdd needs a destructured fixtures parameter
  ({}, code: string, message: string) => {
    expect(visitorAnswers).toHaveLength(SUBSCRIPTION_OPERATIONS);
    for (const answer of visitorAnswers) {
      expect(answer.errors?.map((error) => error.extensions?.["code"])).toEqual(
        [code],
      );
      expect(answer.errors?.map((error) => error.message)).toEqual([message]);
      for (const value of Object.values(
        isRecord(answer.data) ? answer.data : {},
      )) {
        expect(value).toBeNull();
      }
    }
  },
);

Then("the Web Push configuration query still answers the caller", () => {
  const response = visitorConfiguration;
  expect(response?.errors, JSON.stringify(response?.errors)).toBeUndefined();
  const configured =
    response === undefined
      ? undefined
      : dataField(response, "webPushConfiguration");
  expect(
    typeof (isRecord(configured) ? configured["available"] : undefined),
  ).toBe("boolean");
});

// The instance's own rows, read through SQLite: the refused upserts stored nothing.
Then("no Web Push subscription is stored", () => {
  expect(instanceRowCounts().web_push_subscriptions).toBe(0);
});
