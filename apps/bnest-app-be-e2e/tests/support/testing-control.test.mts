import assert from "node:assert/strict";
import test from "node:test";
import {
  TestingControlError,
  createTestingControlClient,
} from "./testing-control.mts";
import {
  errorOf,
  instanceId,
  rotated,
  secret,
  stateBody,
  withStandIn,
} from "./testing-control-stand-in.mts";

const spawned = {
  accounts: [
    { roles: ["admin"], userId: "u-1", username: "test-user-a1b2c3d4" },
  ],
  environment: {
    BNEST_RUNTIME_ROOT: "/synthetic/runtime",
    BNEST_STORAGE_CONFIG: "/synthetic/runtime/storage.json",
    BNEST_TEST_INSTANCE_ID: instanceId,
  },
  generation: `test-${instanceId}`,
  instanceId,
  label: "smoke",
  phase: "sqlite_primary",
};

await test("sends the secret header read from the environment at call time", async () => {
  const environment: Record<string, string | undefined> = {
    BNEST_TEST_CONTROL_SECRET: secret,
  };

  await withStandIn(
    () => ({ body: stateBody, status: 200 }),
    async (origin, requests) => {
      const client = createTestingControlClient({ env: environment, origin });
      await client.state();
      environment["BNEST_TEST_CONTROL_SECRET"] = rotated;
      await client.state();

      assert.deepEqual(
        requests.map((request) => request.secretHeader),
        [secret, rotated],
      );
      assert.equal(requests[0]?.method, "GET");
      assert.equal(requests[0].url, "/__bnest_testing/v1/state");
    },
  );
});

await test("refuses to send when the secret is unset or shorter than 32 bytes", async () => {
  await withStandIn(
    () => ({ body: stateBody, status: 200 }),
    async (origin, requests) => {
      const environments: readonly Readonly<Record<string, string>>[] = [
        {},
        { BNEST_TEST_CONTROL_SECRET: "short-secret" },
      ];
      const failures = await Promise.all(
        environments.map(async (env) =>
          errorOf(createTestingControlClient({ env, origin }).state()),
        ),
      );

      for (const failure of failures) {
        assert.ok(failure instanceof TestingControlError);
        assert.equal(failure.code, "missing_secret");
        assert.equal(failure.message.includes("short-secret"), false);
      }
      assert.equal(requests.length, 0);
    },
  );
});

await test("GET state sends no body and parses the state record", async () => {
  await withStandIn(
    () => ({ body: stateBody, status: 200 }),
    async (origin, requests) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: secret },
        origin,
      });

      assert.deepEqual(await client.state(), stateBody);
      assert.equal(requests[0]?.contentType, undefined);
      assert.equal(requests[0]?.body, "");
    },
  );
});

await test("POST instances sends the spawn body as JSON and parses the created record", async () => {
  await withStandIn(
    () => ({ body: spawned, status: 201 }),
    async (origin, requests) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: secret },
        origin,
      });
      const request = {
        label: "smoke",
        phase: "sqlite_primary" as const,
        runId: "unit-run-1",
        seed: {
          accounts: [
            {
              password: "synthetic-password-1",
              roles: ["admin"],
              username: "test-user-a1b2c3d4",
            },
          ],
        },
      };

      assert.deepEqual(await client.spawnInstance(request), spawned);

      const [call] = requests;
      assert.equal(call?.method, "POST");
      assert.equal(call.url, "/__bnest_testing/v1/instances");
      assert.equal(call.contentType, "application/json");
      assert.deepEqual(JSON.parse(call.body), request);
    },
  );
});

await test("POST instances sends the storage choice when one is given", async () => {
  await withStandIn(
    () => ({ body: spawned, status: 201 }),
    async (origin, requests) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: secret },
        origin,
      });

      await client.spawnInstance({
        label: "choose",
        phase: "flat_primary",
        runId: "unit-run-1",
        storage: "unconfigured",
      });

      const [call] = requests;
      const sent: unknown = JSON.parse(call?.body ?? "null");
      assert.equal(
        typeof sent === "object" && sent !== null
          ? Reflect.get(sent, "storage")
          : undefined,
        "unconfigured",
      );
    },
  );
});

await test("POST instances sends a client-chosen instanceId when one is given", async () => {
  await withStandIn(
    () => ({ body: spawned, status: 201 }),
    async (origin, requests) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: secret },
        origin,
      });
      const request = {
        instanceId,
        label: "smoke",
        runId: "unit-run-1",
      };

      await client.spawnInstance(request);

      assert.deepEqual(JSON.parse(requests[0]?.body ?? "null"), request);
    },
  );
});

await test("refuses a malformed instanceId before any request is sent", async () => {
  await withStandIn(
    () => ({ body: spawned, status: 201 }),
    async (origin, requests) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: secret },
        origin,
      });
      const malformed = ["A1B2C3D4E5F6G7H8", "a1b2c3d4", "a1b2c3d4e5f6g7h8-"];

      const failures = await Promise.all(
        malformed.map(async (candidate) =>
          errorOf(
            client.spawnInstance({
              instanceId: candidate,
              label: "smoke",
              runId: "unit-run-1",
            }),
          ),
        ),
      );

      for (const failure of failures) {
        assert.ok(failure instanceof TestingControlError);
        assert.equal(failure.code, "invalid_request");
        assert.equal(failure.status, null);
      }
      assert.equal(requests.length, 0);
    },
  );
});

await test("POST seed sends seedKey and seed to the instance seed route", async () => {
  const seeded = { applied: true, seedKey: "messages-1" };

  await withStandIn(
    () => ({ body: seeded, status: 200 }),
    async (origin, requests) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: secret },
        origin,
      });
      const seed = {
        familyChat: {
          messages: [{ body: "hello", idempotencyKey: "k1", sender: "system" }],
        },
      };

      assert.deepEqual(
        await client.seedInstance(instanceId, { seed, seedKey: "messages-1" }),
        seeded,
      );

      const [call] = requests;
      assert.equal(
        call?.url,
        `/__bnest_testing/v1/instances/${instanceId}/seed`,
      );
      assert.deepEqual(JSON.parse(call.body), {
        seed,
        seedKey: "messages-1",
      });
    },
  );
});

await test("DELETE instance sends no body and accepts 204", async () => {
  await withStandIn(
    () => ({ status: 204 }),
    async (origin, requests) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: secret },
        origin,
      });

      await assert.doesNotReject(client.deleteInstance(instanceId));

      const [call] = requests;
      assert.equal(call?.method, "DELETE");
      assert.equal(call.url, `/__bnest_testing/v1/instances/${instanceId}`);
      assert.equal(call.body, "");
      assert.equal(call.secretHeader, secret);
    },
  );
});
