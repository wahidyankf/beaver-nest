import assert from "node:assert/strict";
import test from "node:test";
import {
  accountPlan,
  createInstanceLifecycle,
} from "./test-instance-lifecycle.mts";
import type { LifecycleClient } from "./test-instance-lifecycle.mts";
import { createTestingControlClient } from "../../../../libs/ts-test-support/src/e2e/testing-control.mts";
import { TestingControlError } from "../../../../libs/ts-test-support/src/e2e/testing-control-error.mts";
import {
  errorOf,
  withStandIn,
} from "../../../../libs/ts-test-support/src/e2e/testing-control-stand-in.mts";
import {
  beginWith,
  fakeClient,
  instanceId,
  otherId,
  spawnedFor,
} from "./test-instance-lifecycle-fakes.mts";
import type { EchoedSpawn } from "./test-instance-lifecycle-fakes.mts";
import { isRecord } from "../../../../libs/ts-test-support/src/e2e/json-object.mts";

// A 64-character test-control secret, the length a run's secret has.
const SECRET_SEGMENTS = 4;
const CONTROL_SECRET = "0123456789abcdef".repeat(SECRET_SEGMENTS);

await test("spawns one instance with the chosen id, phase, and the plan's accounts", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });

  const spawned = await lifecycle.begin({
    accounts: accountPlan,
    label: "login",
    phase: "sqlite_primary",
  });

  assert.equal(spawned.instanceId, instanceId);
  assert.equal(lifecycle.current()?.instanceId, instanceId);
  assert.equal(calls.spawns.length, 1);
  const [request] = calls.spawns;
  assert.equal(request?.runId, "run-1");
  assert.equal(request.label, "login");
  assert.equal(request.instanceId, instanceId);
  assert.equal(request.phase, "sqlite_primary");
  assert.deepEqual(
    request.seed?.accounts?.map((account) => account.username),
    accountPlan(instanceId).map((account) => account.username),
  );
});

await test("sends no seed for an empty account plan", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });

  await lifecycle.begin({
    accounts: () => [],
    label: "setup",
    phase: "flat_primary",
  });

  assert.equal(calls.spawns[0]?.seed, undefined);
  assert.equal(calls.spawns[0]?.phase, "flat_primary");
});

await test("sends the unconfigured storage choice to the server, and nothing when it is not chosen", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });

  await lifecycle.begin({
    accounts: accountPlan,
    label: "choose",
    phase: "flat_primary",
    storage: "unconfigured",
  });
  await lifecycle.end();
  await lifecycle.begin({
    accounts: accountPlan,
    label: "plain",
    phase: "flat_primary",
  });

  assert.equal(calls.spawns[0]?.storage, "unconfigured");
  assert.equal(calls.spawns[1]?.storage, undefined);
});

await test("refuses a second begin while an instance is current, without a second spawn", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });
  await lifecycle.begin(beginWith(() => []));

  await assert.rejects(
    lifecycle.begin(beginWith(() => [])),
    /already current/u,
  );
  assert.equal(calls.spawns.length, 1);
});

await test("keeps no instance current when the spawn is refused", async () => {
  const { client, calls } = fakeClient({ spawnFails: true });
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });

  await assert.rejects(lifecycle.begin(beginWith(() => [])), /spawn refused/u);
  assert.equal(lifecycle.current(), undefined);
  assert.deepEqual(calls.deletes, []);
});

await test("deletes a spawned instance that answers a different id, then fails", async () => {
  const { client, calls } = fakeClient({ returnId: otherId });
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });

  await assert.rejects(
    lifecycle.begin(beginWith(() => [])),
    /different instance/u,
  );
  assert.equal(lifecycle.current(), undefined);
  assert.deepEqual(calls.deletes, [otherId]);
});

await test("ends the current instance once, and ending with none is a no-op", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });
  await lifecycle.begin(beginWith(() => []));

  await lifecycle.end();
  await lifecycle.end();

  assert.equal(lifecycle.current(), undefined);
  assert.deepEqual(calls.deletes, [instanceId]);
});

await test("keeps the instance current when its delete fails, so the reaper can retry it", async () => {
  const { client, calls } = fakeClient({ deleteFails: true });
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });
  await lifecycle.begin(beginWith(() => []));

  await assert.rejects(lifecycle.end(), /delete refused/u);
  assert.equal(lifecycle.current()?.instanceId, instanceId);
  await assert.rejects(lifecycle.reap(), /delete refused/u);
  assert.deepEqual(calls.deletes, [instanceId, instanceId]);
});

await test("seeds the current instance under a seed key and refuses a seed with none current", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });

  await assert.rejects(
    lifecycle.seed("early", { accounts: [] }),
    /no test instance is current/u,
  );
  await lifecycle.begin(beginWith(() => []));
  const result = await lifecycle.seed("load-accounts-1", { accounts: [] });

  assert.deepEqual(result, { applied: true, seedKey: "load-accounts-1" });
  assert.deepEqual(calls.seeds, [
    { id: instanceId, seedKey: "load-accounts-1" },
  ]);
});

await test("replaces the current instance by ending it before the new spawn", async () => {
  const { client, calls } = fakeClient();
  const ids = [instanceId, otherId];
  const lifecycle = createInstanceLifecycle({
    client,
    newInstanceId: () => ids.shift() ?? otherId,
    runId: "run-1",
  });
  await lifecycle.begin(beginWith(() => []));

  const replacement = await lifecycle.replace(beginWith(() => []));

  assert.equal(replacement.instanceId, otherId);
  assert.deepEqual(calls.deletes, [instanceId]);
  assert.equal(lifecycle.current()?.instanceId, otherId);
});

await test("refuses an operation that starts while another one is still running", async () => {
  const gate: { release?: () => void } = {};
  const { client } = fakeClient();
  const slow: LifecycleClient = {
    ...client,
    spawnInstance: async (request) =>
      new Promise((resolve) => {
        gate.release = () => {
          resolve(spawnedFor(instanceId, request));
        };
      }),
  };
  const lifecycle = createInstanceLifecycle({
    client: slow,
    newInstanceId: () => instanceId,
    runId: "run-1",
  });

  const first = lifecycle.begin(beginWith(() => []));
  await assert.rejects(
    lifecycle.end(),
    /another test instance operation is running/u,
  );
  gate.release?.();
  await first;
  assert.equal(lifecycle.current()?.instanceId, instanceId);
});

// One seeded account of a spawn request the stand-in received.
function echoedAccount(value: unknown): { username: string; roles: string[] } {
  assert.ok(isRecord(value), "a seeded account is a JSON object");
  const { roles, username } = value;
  assert.ok(typeof username === "string", "a seeded account has a username");
  assert.ok(Array.isArray(roles), "a seeded account has a role list");
  const names = roles.filter((role: unknown) => typeof role === "string");
  assert.equal(names.length, roles.length, "every seeded role is a string");
  return { roles: names, username };
}

// The spawn request the stand-in received, read back with the fields its answer echoes.
function echoedSpawn(text: string): EchoedSpawn & { instanceId?: string } {
  const body: unknown = JSON.parse(text);
  assert.ok(isRecord(body), "the spawn request is a JSON object");
  const { instanceId: requested, label, phase, seed } = body;
  assert.ok(typeof label === "string", "the spawn request has a label");
  assert.ok(
    phase === undefined ||
      phase === "sqlite_primary" ||
      phase === "flat_primary",
    "the spawn request names a known phase",
  );
  const accounts: unknown =
    isRecord(seed) && Array.isArray(seed["accounts"]) ? seed["accounts"] : [];
  return {
    label,
    seed: {
      accounts: (Array.isArray(accounts) ? accounts : []).map(
        (account: unknown) => echoedAccount(account),
      ),
    },
    ...(typeof requested === "string" ? { instanceId: requested } : {}),
    ...(phase === undefined ? {} : { phase }),
  };
}

await test("runs the lifecycle through the real client against a stand-in server", async () => {
  await withStandIn(
    (request) => {
      if (request.method === "POST" && request.url.endsWith("/instances")) {
        const body = echoedSpawn(request.body);
        return {
          body: spawnedFor(body.instanceId ?? instanceId, body),
          status: 201,
        };
      }
      return { status: 204 };
    },
    async (origin, requests) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: CONTROL_SECRET },
        origin,
      });
      const lifecycle = createInstanceLifecycle({
        client,
        newInstanceId: () => instanceId,
        runId: "run-1",
      });

      await lifecycle.begin(beginWith(accountPlan));
      await lifecycle.end();

      assert.deepEqual(
        requests.map((request) => `${request.method} ${request.url}`),
        [
          "POST /__bnest_testing/v1/instances",
          `DELETE /__bnest_testing/v1/instances/${instanceId}`,
        ],
      );
      assert.equal(requests[0]?.secretHeader, CONTROL_SECRET);
    },
  );
});

await test("reports a refused delete from the stand-in as its typed code", async () => {
  await withStandIn(
    () => ({
      body: {
        error: { code: "not_current", detail: "not current", path: null },
      },
      status: 409,
    }),
    async (origin) => {
      const client = createTestingControlClient({
        env: { BNEST_TEST_CONTROL_SECRET: CONTROL_SECRET },
        origin,
      });
      const error = await errorOf(client.deleteInstance(instanceId));
      assert.ok(error instanceof TestingControlError);
      assert.equal(error.code, "not_current");
    },
  );
});
