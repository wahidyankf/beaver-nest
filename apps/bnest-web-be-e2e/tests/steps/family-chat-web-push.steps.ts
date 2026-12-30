// `family_chat_graphql.feature`'s Web Push scenarios, posted at the exact
// origin by the member the Background logged in. A subscription binds to one
// browser session, so a second browser context -- a second session -- is how
// "this session only" is observed. Endpoints name the synthetic
// `push.allowed.example.com` provider the test configuration allows; the
// server's recording push sender never dials it.

import { randomBytes, randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { login } from "../support/authentication";
import {
  requireResponse,
  scenario,
  scenarioIdentity,
} from "../support/family-chat-state";
import { dataField, postGraphQl } from "../support/graphql";
import type { GraphQlResponse } from "../support/graphql";
import { isRecord } from "../../../../libs/ts-test-support/src/e2e/json-object.mts";
import { introspectedFieldNames } from "../support/public-schema.mts";

// A Web Push subscription's auth secret is 16 random bytes; its p256dh key is an uncompressed P-256 point of 65 bytes.
const AUTH_SECRET_BYTES = 16;
const P256DH_KEY_BYTES = 65;
// The first byte of an uncompressed elliptic-curve point.
const UNCOMPRESSED_POINT_PREFIX = 4;

// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A member reads the Web Push configuration
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A member reads their current Web Push subscription state
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A member enables Web Push for this device only
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: A member disables Web Push on this device
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_graphql.feature: Disabling Web Push again still reports disabled

const { Given, Then, When } = createBdd();

interface SubscriptionState {
  enabled: boolean;
  expirationTime: string | null;
}

const STATE_FIELDS = "enabled expirationTime";

// The answer is kept as sent, so a Then can check it carries no field beyond these two.
function isSubscriptionState(value: unknown): value is SubscriptionState {
  if (!isRecord(value)) {
    return false;
  }
  const { enabled, expirationTime } = value;
  return (
    typeof enabled === "boolean" &&
    (expirationTime === null || typeof expirationTime === "string")
  );
}

// The subscription state a field of the answer holds, or null for none. Any other shape fails.
function subscriptionStateOf(
  response: GraphQlResponse,
  field: string,
): SubscriptionState | null {
  const state = dataField(response, field);
  if (state === undefined || state === null) {
    return null;
  }
  if (!isSubscriptionState(state)) {
    throw new TypeError(
      `${field} answered no Web Push subscription state: ${JSON.stringify(state)}`,
    );
  }
  return state;
}

async function upsert(page: Page): Promise<void> {
  scenario.pushEndpoint = `https://push.allowed.example.com/test-user-${randomUUID()}`;
  scenario.response = await postGraphQl(
    page,
    page.context().request,
    `mutation($endpoint: String!, $p256dh: String!, $auth: String!) {
      upsertWebPushSubscription(endpoint: $endpoint, p256dh: $p256dh, auth: $auth) { ${STATE_FIELDS} }
    }`,
    {
      auth: randomBytes(AUTH_SECRET_BYTES).toString("base64url"),
      endpoint: scenario.pushEndpoint,
      p256dh: randomBytes(P256DH_KEY_BYTES).toString("base64url"),
    },
  );
}

async function disable(page: Page): Promise<void> {
  scenario.response = await postGraphQl(
    page,
    page.context().request,
    `mutation { disableCurrentWebPushSubscription { ${STATE_FIELDS} } }`,
  );
}

/**
 * The session's own subscription state, as a fresh query reports it.
 *
 * @param {Page} page - The page of the session to query.
 * @returns {Promise<SubscriptionState>} The subscription state.
 */
async function currentState(page: Page): Promise<SubscriptionState> {
  const response = await postGraphQl(
    page,
    page.context().request,
    `query { currentWebPushSubscription { ${STATE_FIELDS} } }`,
  );
  expect(response.errors, JSON.stringify(response.errors)).toBeUndefined();
  const state = subscriptionStateOf(response, "currentWebPushSubscription");
  if (state === null) {
    throw new Error("no current Web Push subscription state");
  }
  return state;
}

/**
 * Whether a new browser session, logged in as `identity`, holds a subscription.
 *
 * @param {Browser} browser - The browser to open the new session in.
 * @param {{ username: string; password: string }} identity - The account the new session logs in as.
 * @returns {Promise<boolean>} Whether that session holds an enabled subscription.
 */
async function otherSessionEnabled(
  browser: Browser,
  identity: Readonly<{ username: string; password: string }>,
): Promise<boolean> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await login(page, identity);
    const state = await currentState(page);
    return state.enabled;
  } finally {
    await context.close();
  }
}

function mutationState(field: string): SubscriptionState | null {
  const response = requireResponse();
  expect(response.errors, JSON.stringify(response.errors)).toBeUndefined();
  return subscriptionStateOf(response, field);
}

When("the user queries the Web Push configuration", async ({ page }) => {
  scenario.response = await postGraphQl(
    page,
    page.context().request,
    "query { webPushConfiguration { available publicKey } }",
  );
});

function configuration(): { available: unknown; publicKey: unknown } {
  const response = requireResponse();
  expect(response.errors, JSON.stringify(response.errors)).toBeUndefined();
  const configured = dataField(response, "webPushConfiguration");
  if (!isRecord(configured)) {
    throw new Error("no Web Push configuration in the response");
  }
  return {
    available: configured["available"],
    publicKey: configured["publicKey"],
  };
}

Then("the response reports whether Web Push is available", () => {
  expect(typeof configuration().available).toBe("boolean");
});

// Available exactly when a key is returned, and the key is a public one: an
// uncompressed P-256 point (65 bytes, leading 0x04), never the 32-byte
// private scalar. The test server is configured with a VAPID key pair.
Then(
  "the response includes the public application server key only when configured and safe",
  () => {
    const { available, publicKey } = configuration();
    expect(available).toBe(true);
    expect(typeof publicKey).toBe("string");
    const key = Buffer.from(String(publicKey), "base64url");
    expect(key.length).toBe(P256DH_KEY_BYTES);
    expect(key[0]).toBe(UNCOMPRESSED_POINT_PREFIX);
  },
);

When(
  "the user queries their current Web Push subscription",
  async ({ page }) => {
    scenario.response = await postGraphQl(
      page,
      page.context().request,
      `query { currentWebPushSubscription { ${STATE_FIELDS} } }`,
    );
  },
);

// The answer, and the type the schema declares for it, carry these two fields.
Then(
  "the response reports enabled state and expiration only",
  async ({ page }) => {
    const state = mutationState("currentWebPushSubscription");
    expect(typeof state?.enabled).toBe("boolean");
    expect(Object.keys(state ?? {}).toSorted()).toEqual([
      "enabled",
      "expirationTime",
    ]);
    const declared = await postGraphQl(
      page,
      page.context().request,
      '{ subscriptionType: __type(name: "WebPushSubscription") { fields { name } } }',
    );
    expect(
      introspectedFieldNames(
        dataField(declared, "subscriptionType"),
      ).toSorted(),
    ).toEqual(["enabled", "expirationTime"]);
  },
);

When(
  "the user upserts a valid Web Push subscription for this session",
  async ({ page }) => upsert(page),
);

Then("the response reports the subscription enabled", async ({ page }) => {
  expect(mutationState("upsertWebPushSubscription")?.enabled).toBe(true);
  const state = await currentState(page);
  expect(state.enabled).toBe(true);
});

// This session holds it; a second session of the same member does not, nor
// does another member's session.
Then(
  "no other session of that user and no other user reads that subscription as enabled",
  async ({ page, browser }) => {
    const identity = scenarioIdentity();
    const state = await currentState(page);
    expect(state.enabled).toBe(true);
    expect(await otherSessionEnabled(browser, identity.admin)).toBe(false);
    expect(await otherSessionEnabled(browser, identity.child)).toBe(false);
  },
);

Given(
  "the user has an enabled Web Push subscription for this session",
  async ({ page }) => {
    await upsert(page);
    expect(mutationState("upsertWebPushSubscription")?.enabled).toBe(true);
  },
);

Given(
  "the user has disabled their Web Push subscription for this session",
  async ({ page }) => {
    await upsert(page);
    expect(mutationState("upsertWebPushSubscription")?.enabled).toBe(true);
    await disable(page);
  },
);

When(
  "the user disables their current Web Push subscription",
  async ({ page }) => disable(page),
);

When(
  "the user disables their current Web Push subscription again",
  async ({ page }) => disable(page),
);

async function reportsDisabled(page: Page): Promise<void> {
  expect(mutationState("disableCurrentWebPushSubscription")?.enabled).toBe(
    false,
  );
  const state = await currentState(page);
  expect(state.enabled).toBe(false);
}

Then("the response reports the subscription disabled", async ({ page }) =>
  reportsDisabled(page),
);

Then("the response still reports the subscription disabled", async ({ page }) =>
  reportsDisabled(page),
);
