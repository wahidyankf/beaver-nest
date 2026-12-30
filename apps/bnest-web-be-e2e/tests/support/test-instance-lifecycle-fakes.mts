// Shared fakes for the lifecycle unit tests. They stand in for the testing control client, so the state machine runs
// without a server. Not a test file itself: the two `*.test.mts` files import it.

import type {
  BeginOptions,
  LifecycleClient,
} from "./test-instance-lifecycle.mts";
import type { AccountPlan } from "./test-instance-accounts.mts";
import type {
  SpawnedInstance,
  SpawnRequest,
  TestingPhase,
} from "../../../../libs/ts-test-support/src/e2e/testing-control-records.mts";

export const instanceId = "a1b2c3d4e5f6g7h8";
export const otherId = "zz99yy88xx77ww66";

// The parts of a spawn request that a stand-in answer echoes.
export interface EchoedSpawn {
  readonly label: string;
  readonly phase?: TestingPhase;
  readonly seed?: {
    readonly accounts?: readonly {
      readonly username: string;
      readonly roles: readonly string[];
    }[];
  };
}

export function spawnedFor(
  id: string,
  request: EchoedSpawn | SpawnRequest,
): SpawnedInstance {
  return {
    accounts: (request.seed?.accounts ?? []).map((account) => ({
      roles: [...account.roles],
      userId: `user-${account.username}`,
      username: account.username,
    })),
    environment: {
      BNEST_RUNTIME_ROOT: "/data/test/runs/run-1",
      BNEST_STORAGE_CONFIG:
        "/synthetic/x/bnest/data/test/runs/run-1/storage-config/storage.json",
      BNEST_TEST_INSTANCE_ID: id,
    },
    generation: `test-${id}`,
    instanceId: id,
    label: request.label,
    phase: request.phase ?? "sqlite_primary",
  };
}

export interface FakeCalls {
  spawns: SpawnRequest[];
  seeds: { id: string; seedKey: string }[];
  deletes: string[];
}

// Each failure is a rejected promise, so the fake never needs an `async` body without an `await`.
export function fakeClient(
  options: Readonly<{
    nextId?: string;
    spawnFails?: boolean;
    deleteFails?: boolean;
    returnId?: string;
  }> = {},
): { client: LifecycleClient; calls: FakeCalls } {
  const calls: FakeCalls = { deletes: [], seeds: [], spawns: [] };
  const client: LifecycleClient = {
    deleteInstance: async (id) => {
      calls.deletes.push(id);
      if (options.deleteFails === true) {
        throw new Error("delete refused");
      }
    },
    seedInstance: async (id, request) => {
      calls.seeds.push({ id, seedKey: request.seedKey });
      return { applied: true, seedKey: request.seedKey };
    },
    spawnInstance: async (request) => {
      calls.spawns.push(request);
      if (options.spawnFails === true) {
        throw new Error("spawn refused");
      }
      const id =
        options.returnId ?? request.instanceId ?? options.nextId ?? instanceId;
      return spawnedFor(id, request);
    },
  };
  return { calls, client };
}

export function beginWith(
  accounts: (id: string) => readonly AccountPlan[],
): BeginOptions {
  return { accounts, label: "scenario", phase: "sqlite_primary" };
}
