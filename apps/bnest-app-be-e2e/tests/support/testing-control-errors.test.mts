import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  TestingControlError,
  backendOrigin,
  createTestingControlClient,
} from "./testing-control.mts";
import type { TestingControlClient } from "./testing-control.mts";
import {
  errorOf,
  instanceId,
  rotated,
  secret,
  withStandIn,
} from "./testing-control-stand-in.mts";
import type { Reply } from "./testing-control-stand-in.mts";

// The HTTP statuses these tests script and then expect back on the error.
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_TEAPOT = 418;
// A port given as a number rather than as text.
const NUMERIC_PORT = 4031;

const typedCases = [
  {
    code: "instance_active",
    detail: "An instance is already current.",
    path: null,
    status: 409,
  },
  {
    code: "seed_invalid",
    detail: "invalid_username",
    path: "accounts.0.username",
    status: 422,
  },
  {
    code: "spawn_failed",
    detail: "migration failed",
    path: null,
    status: 500,
  },
] as const;

// Runs one client call against a stand-in that always answers with `reply`.
async function failureOf(
  reply: Reply,
  action: (client: TestingControlClient) => Promise<unknown>,
): Promise<unknown> {
  let failure: unknown;
  await withStandIn(
    () => reply,
    async (origin) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: secret },
        origin,
      });
      failure = await errorOf(action(client));
    },
  );
  return failure;
}

function assertNoSecret(error: unknown): void {
  assert.ok(error instanceof Error);
  const text = [
    error.message,
    error.stack ?? "",
    JSON.stringify(error),
    error instanceof TestingControlError ? error.detail : "",
  ].join("\n");
  assert.equal(text.includes(secret), false);
  assert.equal(text.includes(rotated), false);
}

await test("maps each testing error body to a typed error", async () => {
  const failures = await Promise.all(
    typedCases.map(async (expected) =>
      failureOf(
        {
          body: {
            error: {
              code: expected.code,
              detail: expected.detail,
              path: expected.path,
            },
          },
          status: expected.status,
        },
        async (client) => client.deleteInstance(instanceId),
      ),
    ),
  );

  for (const [index, failure] of failures.entries()) {
    const expected = typedCases[index];
    assert.ok(failure instanceof TestingControlError);
    assert.equal(failure.code, expected?.code);
    assert.equal(failure.status, expected?.status);
    assert.equal(failure.detail, expected?.detail);
    assert.equal(failure.path, expected?.path);
  }
});

await test("maps an error code the client does not know to unexpected_response", async () => {
  const failure = await failureOf(
    {
      body: {
        error: { code: "teapot", detail: "short and stout", path: null },
      },
      status: HTTP_TEAPOT,
    },
    async (client) => client.state(),
  );

  assert.ok(failure instanceof TestingControlError);
  assert.equal(failure.code, "unexpected_response");
  assert.equal(failure.status, HTTP_TEAPOT);
});

await test("maps the stock not-found body to not_found", async () => {
  const failure = await failureOf(
    { body: { errors: { detail: "Not Found" } }, status: HTTP_NOT_FOUND },
    async (client) => client.state(),
  );

  assert.ok(failure instanceof TestingControlError);
  assert.equal(failure.code, "not_found");
  assert.equal(failure.status, HTTP_NOT_FOUND);
  assert.equal(failure.detail, "Not Found");
  assert.equal(failure.path, null);
});

await test("never puts the secret into a thrown error, even when the server echoes it", async () => {
  const failure = await failureOf(
    {
      body: {
        error: {
          code: "spawn_failed",
          detail: `echoed header ${secret}`,
          path: null,
        },
      },
      status: 500,
    },
    async (client) => client.state(),
  );

  assert.ok(failure instanceof TestingControlError);
  assert.equal(failure.code, "spawn_failed");
  assert.equal(failure.detail, "echoed header [redacted]");
  assertNoSecret(failure);
});

await test("maps a dropped connection to unreachable without the secret", async () => {
  const failure = await failureOf(
    { destroy: true, status: 200 },
    async (client) => client.state(),
  );

  assert.ok(failure instanceof TestingControlError);
  assert.equal(failure.code, "unreachable");
  assertNoSecret(failure);
});

await test("maps a success body that does not match the record to unexpected_response", async () => {
  const failure = await failureOf(
    { body: { schemaVersion: 2 }, status: HTTP_OK },
    async (client) => client.state(),
  );

  assert.ok(failure instanceof TestingControlError);
  assert.equal(failure.code, "unexpected_response");
  assert.equal(failure.status, HTTP_OK);
});

await test("accepts only 204 from the delete route", async () => {
  const failure = await failureOf(
    { body: { deleted: true }, status: 200 },
    async (client) => client.deleteInstance(instanceId),
  );

  assert.ok(failure instanceof TestingControlError);
  assert.equal(failure.code, "unexpected_response");
});

await test("builds only loopback origins", () => {
  assert.equal(backendOrigin("4030"), "http://127.0.0.1:4030");
  assert.equal(backendOrigin(NUMERIC_PORT), `http://127.0.0.1:${NUMERIC_PORT}`);

  for (const port of ["0", "65536", "abc", "4030.5"]) {
    assert.throws(() => backendOrigin(port), TestingControlError);
  }

  assert.throws(
    () =>
      createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: secret },
        origin: "http://192.0.2.5:4030",
      }),
    (error: unknown) =>
      error instanceof TestingControlError && error.code === "invalid_origin",
  );
});

await test("the client module has no Playwright request context and never logs", () => {
  const source = readFileSync(
    new URL("testing-control.mts", import.meta.url),
    "utf8",
  );

  assert.equal(source.includes("@playwright"), false);
  assert.equal(source.includes("console."), false);
  assert.equal(source.includes("process.stdout"), false);
  assert.equal(source.includes("process.stderr"), false);
});
