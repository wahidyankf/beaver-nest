import { randomBytes, randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import { login } from "../support/authentication";
import { requireIdentity, scenario } from "../support/family-chat-state";
import { dataField, postGraphQl, selectedPageNodes } from "../support/graphql";
import type { GraphQlResponse } from "../support/graphql";
import { stringAt } from "../../../../libs/ts-test-support/src/e2e/json-object.mts";
import {
  INTROSPECTION,
  introspectionOf,
  invocation,
  mutationFields,
  namesSystem,
} from "../support/public-schema.mts";
import type { MutationField } from "../support/public-schema.mts";
import { currentIdentities } from "../support/instance-identities";

// A Web Push subscription's auth secret is 16 random bytes; its p256dh key is an uncompressed P-256 point of 65 bytes.
const AUTH_SECRET_BYTES = 16;
const P256DH_KEY_BYTES = 65;

// The one family_chat_operations.feature scenario a client reaches over HTTP: the public
// GraphQL schema's mutation fields, read through introspection and each sent by a
// logged-in member. Every other scenario there carries @e2e-exempt.
//
// @scenario specs/apps/bnest/web-be/behaviours/family_chat_operations.feature: The public GraphQL schema exposes no system-message mutation

const { Then, When } = createBdd();

interface SchemaInspection {
  fields: MutationField[];
  responses: { field: string; response: GraphQlResponse | string }[];
  committedSenderKinds: string[];
}

let inspection: SchemaInspection | null = null;

function base64Url(bytes: number): string {
  return randomBytes(bytes).toString("base64url");
}

// The sender kind of every message after `afterId`, or the newest message ID when
// `afterId` is null.
async function roomMessages(
  page: Page,
  request: APIRequestContext,
  afterId: string | null,
): Promise<{ id: string; senderKind: string }[]> {
  const response = await postGraphQl(
    page,
    request,
    `query($roomSlug: String!, $afterId: ID) {
      familyChatMessages(roomSlug: $roomSlug, afterId: $afterId) { nodes { id senderKind } }
    }`,
    { afterId, roomSlug: "ruang-keluarga" },
  );
  expect(response.errors, JSON.stringify(response.errors)).toBeUndefined();
  return selectedPageNodes(response).map((node) => ({
    id: stringAt(node, "id", "a family chat message node"),
    senderKind: stringAt(node, "senderKind", "a family chat message node"),
  }));
}

// Sends one field with its arguments filled by name, or names the argument it lacks.
async function exercise(
  page: Page,
  request: APIRequestContext,
  field: MutationField,
): Promise<GraphQlResponse | string> {
  const run = invocation(field, {
    auth: base64Url(AUTH_SECRET_BYTES),
    body: "public schema probe",
    clientMessageId: randomUUID(),
    endpoint: `https://push.allowed.example.com/test-user-schema-${randomUUID()}`,
    p256dh: base64Url(P256DH_KEY_BYTES),
    roomSlug: "ruang-keluarga",
  });
  return "unexercisable" in run
    ? Promise.resolve(`unexercisable: ${run.unexercisable}`)
    : postGraphQl(page, request, run.document, run.variables);
}

When("the public GraphQL schema is inspected", async ({ page }) => {
  scenario.identity = currentIdentities();
  await page.context().clearCookies();
  await login(page, requireIdentity().admin);
  const { request } = page.context();

  // The newest message before any field runs, so what the fields commit is read back alone.
  const knownMessages = await roomMessages(page, request, null);
  const knownIds = knownMessages.map((node) => Number(node.id));
  const afterId = String(knownIds.length > 0 ? Math.max(...knownIds) : 0);

  const introspection = await postGraphQl(page, request, INTROSPECTION);
  expect(
    introspection.errors,
    JSON.stringify(introspection.errors),
  ).toBeUndefined();
  const { data } = introspection;
  if (data === undefined || data === null) {
    throw new Error(
      `introspection answered no data: ${JSON.stringify(introspection.errors)}`,
    );
  }
  const fields = mutationFields(introspectionOf(data));
  const answers = await Promise.all(
    fields.map(async (field) => exercise(page, request, field)),
  );

  const committed = await roomMessages(page, request, afterId);
  inspection = {
    committedSenderKinds: committed.map((node) => node.senderKind),
    fields,
    responses: fields.map((field, index) => ({
      field: field.name,
      response: answers[index] ?? "no answer",
    })),
  };
});

Then("it declares no field that posts a system message", () => {
  if (!inspection) {
    throw new Error("no schema inspection: a When must run one");
  }
  const names = inspection.fields.map((field) => field.name);
  expect(names.length, "the schema declares mutation fields").toBeGreaterThan(
    0,
  );
  expect(names.filter((name) => namesSystem(name))).toEqual([]);
  for (const { field, response } of inspection.responses) {
    expect(
      typeof response,
      `${field} could be exercised: ${JSON.stringify(response)}`,
    ).toBe("object");
    if (typeof response !== "string") {
      expect(
        response.errors,
        `${field}: ${JSON.stringify(response.errors)}`,
      ).toBeUndefined();
      expect(dataField(response, field), `${field} answered`).toBeTruthy();
    }
  }
  // Only what these requests committed: the member's own probe message, no system one.
  expect(inspection.committedSenderKinds.length).toBeGreaterThan(0);
  expect(
    inspection.committedSenderKinds.filter((kind) => kind === "system"),
  ).toEqual([]);
  inspection = null;
});
