// `family_chat_graphql.feature`'s refused-request outline: a request the transport refuses is answered with its
// status and its safe code, and carries no GraphQL data. Each request is sent by the browser context, so its session
// cookies travel with it, and a POST carries the CSRF token a browser sends.
//
// @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: The GraphQL endpoint refuses a malformed request before executing it

import { expect } from "@playwright/test";
import type { APIResponse, Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { graphQlEnvelope, readCsrfToken } from "../support/graphql";
import type { GraphQlResponse } from "../support/graphql";

const BYTES_PER_KIB = 1024;

const { Then, When } = createBdd();

const endpoint = "/api/graphql";

// The status and decoded envelope of the last refused request. A When sets it afresh.
let refused: { status: number; body: GraphQlResponse } | undefined;

function refusedAnswer(): { status: number; body: GraphQlResponse } {
  if (!refused) {
    throw new Error("no refused request was sent");
  }
  return refused;
}

async function answerOf(
  response: APIResponse,
): Promise<{ status: number; body: GraphQlResponse }> {
  return {
    body: graphQlEnvelope(await response.json()),
    status: response.status(),
  };
}

// A POST of a raw body under one content type, with the CSRF token a browser fetch sends.
// Playwright JSON-encodes a string body when the content type is application/json, so raw bodies are sent as Buffers.
async function postRaw(
  page: Page,
  contentType: string,
  data: string,
): Promise<{ status: number; body: GraphQlResponse }> {
  const token = await readCsrfToken(page);
  return answerOf(
    await page.context().request.post(endpoint, {
      data: Buffer.from(data, "utf8"),
      headers: { "content-type": contentType, "x-csrf-token": token },
    }),
  );
}

When("the user sends a GraphQL request that is a GET", async ({ page }) => {
  refused = await answerOf(await page.context().request.get(endpoint));
});

When(
  "the user sends a GraphQL request that is a body typed as plain text",
  async ({ page }) => {
    refused = await postRaw(
      page,
      "text/plain",
      '{"query": "{ webPushConfiguration { available } }"}',
    );
  },
);

When(
  "the user sends a GraphQL request that is a body over {int} KiB",
  async ({ page }, kib: number) => {
    const padding = "x".repeat(kib * BYTES_PER_KIB);
    refused = await postRaw(
      page,
      "application/json",
      JSON.stringify({
        padding,
        query: "{ webPushConfiguration { available } }",
      }),
    );
  },
);

When(
  "the user sends a GraphQL request that is malformed JSON",
  async ({ page }) => {
    refused = await postRaw(page, "application/json", '{"query": ');
  },
);

Then(
  "the response has HTTP status {int} and a safe {string} error",
  // oxlint-disable-next-line eslint/no-empty-pattern -- playwright-bdd needs a destructured fixtures parameter
  ({}, status: number, code: string) => {
    const answer = refusedAnswer();
    expect(answer.status).toBe(status);
    expect(
      answer.body.errors?.map((error) => error.extensions?.["code"]),
    ).toEqual([code]);
    expect(Object.keys(answer.body.errors?.[0]?.extensions ?? {})).toEqual([
      "code",
    ]);
  },
);

Then("the response carries no GraphQL data", () => {
  expect(refusedAnswer().body.data ?? null).toBeNull();
});
