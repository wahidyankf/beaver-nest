import assert from "node:assert/strict";
import test from "node:test";
import {
  accountPlan,
  createInstanceLifecycle,
  instanceEnvironment,
} from "./test-instance-lifecycle.mts";
import type {
  InstanceLifecycle,
  LifecycleClient,
} from "./test-instance-lifecycle.mts";
import { settleAll } from "./settle-all.mts";
import type { SpawnedInstance } from "../../../../libs/ts-test-support/src/e2e/testing-control-records.mts";

const instanceId = "a1b2c3d4e5f6g7h8";
const otherInstanceId = "b1b2c3d4e5f6g7h8";
const oneScenario = {
  accounts: () => [],
  label: "one",
  phase: "sqlite_primary" as const,
};

function spawnedFor(id: string): SpawnedInstance {
  return {
    accounts: [],
    environment: {
      BNEST_RUNTIME_ROOT: "/synthetic/runs/run-1",
      BNEST_STORAGE_CONFIG:
        "/synthetic/sqlite/runs/run-1/storage-config/storage.json",
      BNEST_TEST_INSTANCE_ID: id,
    },
    generation: `test-${id}`,
    instanceId: id,
    label: "scenario",
    phase: "sqlite_primary",
  };
}

function lifecycleFor(
  client: LifecycleClient,
  ids: () => string = () => instanceId,
): InstanceLifecycle {
  return createInstanceLifecycle({
    client,
    newInstanceId: ids,
    runId: "run-1",
  });
}

interface Call {
  readonly name: string;
  readonly args: readonly unknown[];
}

// A fake client records every call. Each step can be made to fail once, with the error its factory makes, as a
// rejected request would.
function fakeClient(
  failures: Readonly<Partial<Record<string, () => Error>>> = {},
): {
  calls: Call[];
  client: LifecycleClient;
} {
  const calls: Call[] = [];
  // Each failure is thrown once, so the copy forgets it after throwing.
  const pending = new Map(Object.entries(failures));
  const failOnce = async (name: string): Promise<void> => {
    const failure = pending.get(name);
    if (failure === undefined) {
      return;
    }
    pending.delete(name);
    throw failure();
  };
  const client: LifecycleClient = {
    async deleteInstance(id) {
      calls.push({ args: [id], name: "delete" });
      return failOnce("delete");
    },
    async seedInstance(id, request) {
      calls.push({ args: [id, request], name: "seed" });
      return failOnce("seed").then(() => ({
        applied: true,
        seedKey: request.seedKey,
      }));
    },
    async spawnInstance(request) {
      calls.push({ args: [request], name: "spawn" });
      return failOnce("spawn").then(() =>
        spawnedFor(request.instanceId ?? instanceId),
      );
    },
  };
  return { calls, client };
}

await test("the instance environment is the one the spawn response reports", () => {
  assert.deepEqual(instanceEnvironment(spawnedFor(instanceId)), {
    BNEST_RUNTIME_ROOT: "/synthetic/runs/run-1",
    BNEST_STORAGE_CONFIG:
      "/synthetic/sqlite/runs/run-1/storage-config/storage.json",
    BNEST_TEST_INSTANCE_ID: instanceId,
  });
});

await test("the instance environment refuses a response that disagrees with itself", () => {
  const spawned = spawnedFor(instanceId);
  const mismatched = {
    ...spawned,
    environment: {
      ...spawned.environment,
      BNEST_TEST_INSTANCE_ID: otherInstanceId,
    },
  };
  assert.throws(() => instanceEnvironment(mismatched), /instance/u);

  const relative = {
    ...spawned,
    environment: {
      ...spawned.environment,
      BNEST_STORAGE_CONFIG: "storage-config/storage.json",
    },
  };
  assert.throws(() => instanceEnvironment(relative), /absolute/u);
});

await test("begin spawns one instance with the plan's accounts and remembers it", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = lifecycleFor(client);

  const spawned = await lifecycle.begin({
    accounts: accountPlan,
    label: "a-visitor-opens-a-fresh-chat",
    phase: "sqlite_primary",
  });

  assert.equal(spawned.instanceId, instanceId);
  assert.equal(lifecycle.current()?.instanceId, instanceId);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.args[0], {
    instanceId,
    label: "a-visitor-opens-a-fresh-chat",
    phase: "sqlite_primary",
    runId: "run-1",
    seed: {
      accounts: accountPlan(instanceId).map((account) => ({
        password: account.password,
        roles: account.roles,
        username: account.username,
      })),
    },
  });
});

await test("begin refuses a second instance while one is current and makes no call", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = lifecycleFor(client);
  await lifecycle.begin(oneScenario);

  await assert.rejects(
    lifecycle.begin({ ...oneScenario, label: "two" }),
    /already current/u,
  );
  assert.equal(calls.length, 1);
});

await test("end deletes the current instance and forgets it", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = lifecycleFor(client);
  await lifecycle.begin(oneScenario);

  await lifecycle.end();

  assert.equal(lifecycle.current(), undefined);
  assert.deepEqual(calls.at(-1), { args: [instanceId], name: "delete" });
});

await test("end with no current instance makes no call", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = lifecycleFor(client);

  await lifecycle.end();

  assert.equal(calls.length, 0);
});

await test("a failed spawn leaves no instance current and deletes nothing", async () => {
  const { client, calls } = fakeClient({
    spawn: () => new Error("spawn refused"),
  });
  const lifecycle = lifecycleFor(client);

  await assert.rejects(lifecycle.begin(oneScenario), /spawn refused/u);

  assert.equal(lifecycle.current(), undefined);
  assert.deepEqual(
    calls.map((call) => call.name),
    ["spawn"],
  );
});

await test("a seed goes to the current instance under its seed key", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = lifecycleFor(client);
  await lifecycle.begin(oneScenario);

  const result = await lifecycle.seed("load-accounts-1", {
    accounts: [
      {
        password: "p",
        roles: ["children"],
        username: "test-user-load-1-a1b2c3d4",
      },
    ],
  });

  assert.deepEqual(result, { applied: true, seedKey: "load-accounts-1" });
  assert.equal(calls.at(-1)?.name, "seed");
  assert.equal(calls.at(-1)?.args[0], instanceId);
});

await test("a seed with no current instance is refused", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = lifecycleFor(client);

  await assert.rejects(lifecycle.seed("late", {}), /no test instance/u);
  assert.equal(calls.length, 0);
});

await test("a failed delete keeps the instance current so the reaper can retry", async () => {
  const { client, calls } = fakeClient({
    delete: () => new Error("delete failed"),
  });
  const lifecycle = lifecycleFor(client);
  await lifecycle.begin(oneScenario);

  await assert.rejects(lifecycle.end(), /delete failed/u);
  assert.equal(lifecycle.current()?.instanceId, instanceId);

  await lifecycle.reap();

  assert.equal(lifecycle.current(), undefined);
  assert.deepEqual(
    calls.map((call) => call.name),
    ["spawn", "delete", "delete"],
  );
});

await test("reap deletes a leftover instance and does nothing when none remains", async () => {
  const { client, calls } = fakeClient();
  const lifecycle = lifecycleFor(client);
  await lifecycle.begin(oneScenario);

  await lifecycle.reap();
  await lifecycle.reap();

  assert.equal(lifecycle.current(), undefined);
  assert.deepEqual(
    calls.map((call) => call.name),
    ["spawn", "delete"],
  );
});

await test("replace deletes the current instance before it spawns the next", async () => {
  const { client, calls } = fakeClient();
  const ids = [instanceId, otherInstanceId];
  const lifecycle = lifecycleFor(client, () => ids.shift() ?? instanceId);
  await lifecycle.begin(oneScenario);

  const next = await lifecycle.replace({ ...oneScenario, label: "two" });

  assert.equal(next.instanceId, otherInstanceId);
  assert.deepEqual(
    calls.map((call) => call.name),
    ["spawn", "delete", "spawn"],
  );
});

// A cleanup step that records its name, then fails with the error `failure` returns when one is given.
function recordingStep(
  record: (name: string) => void,
  name: string,
  failure?: () => Error,
): () => Promise<void> {
  return async () => {
    record(name);
    if (failure !== undefined) {
      throw failure();
    }
  };
}

await test("cleanup runs every step even after one fails, then reports the failure", async () => {
  const ran: string[] = [];
  const record = (name: string): void => {
    ran.push(name);
  };
  const failure = new Error("page close failed");

  await assert.rejects(
    settleAll([
      recordingStep(record, "route"),
      recordingStep(record, "contexts", () => failure),
      recordingStep(record, "delete"),
    ]),
    failure,
  );
  assert.deepEqual(ran, ["route", "contexts", "delete"]);
});

await test("cleanup reports every failure when several steps fail", async () => {
  const steps = [
    async () => {
      throw new Error("first");
    },
    async () => {
      throw new Error("second");
    },
  ];
  await assert.rejects(
    settleAll(steps),
    (error: unknown) =>
      error instanceof AggregateError && error.errors.length === steps.length,
  );
});

// A cleanup step that has nothing to do.
async function nothingToClean(): Promise<void> {
  // Nothing to clean up.
}

await test("cleanup with no failure resolves", async () => {
  await assert.doesNotReject(settleAll([nothingToClean]));
});
