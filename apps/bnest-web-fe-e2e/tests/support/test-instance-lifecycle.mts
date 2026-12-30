// Pure helpers and the per-scenario lifecycle of one test instance (ADR 001, sections 1 and 6 step 6).
//
// The lifecycle holds at most one current instance, because the server serves one at a time. It
// talks to the server only through an injected client, so the state machine is unit-tested without a
// server. The hook in `tests/steps/lifecycle.steps.ts` and the helpers here never write SQL or files.

import { randomInt } from "node:crypto";
import path from "node:path";
import type {
  SeedAccount,
  SeedResult,
  SpawnedInstance,
  SpawnRequest,
  TestingPhase,
  TestingSeed,
} from "../../../../libs/ts-test-support/src/e2e/testing-control-records.mts";
import {
  defaultBusyWait,
  deleteWhenIdle,
} from "../../../../libs/ts-test-support/src/e2e/delete-when-idle.mts";
import type { BusyWait } from "../../../../libs/ts-test-support/src/e2e/delete-when-idle.mts";
import type { TestingControlClient } from "../../../../libs/ts-test-support/src/e2e/testing-control.mts";

export type TestRole = "admin" | "child" | "child-admin" | "parent";

export interface AccountPlan {
  readonly role: string;
  readonly username: string;
  readonly password: string;
  readonly roles: readonly string[];
}

// The accounts depend on the instance id, which only `begin` chooses, so the plan is built from it.
export interface BeginOptions {
  readonly label: string;
  readonly phase: TestingPhase;
  readonly accounts: (instanceId: string) => readonly AccountPlan[];
}

export type LifecycleClient = Pick<
  TestingControlClient,
  "spawnInstance" | "seedInstance" | "deleteInstance"
>;

export interface InstanceLifecycle {
  readonly current: () => SpawnedInstance | undefined;
  readonly begin: (options: BeginOptions) => Promise<SpawnedInstance>;
  readonly seed: (seedKey: string, seed: TestingSeed) => Promise<SeedResult>;
  readonly end: () => Promise<void>;
  readonly replace: (options: BeginOptions) => Promise<SpawnedInstance>;
  readonly reap: () => Promise<void>;
}

const instanceIdAlphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
const instanceIdPattern = /^[a-z0-9]{16}$/u;
const roleSegmentPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const instanceIdLength = 16;
const shortIdLength = 8;
const maxUsernameLength = 32;
const maxLabelLength = 60;
const flatPrimaryTag = "@flat-primary";

// Synthetic passwords for the seeded test accounts. They identify no person and no production user.
const roleSettings: Readonly<
  Record<TestRole, Readonly<{ roles: readonly string[]; password: string }>>
> = {
  admin: { password: "Synthetic E2E Admin!", roles: ["admin", "parents"] },
  child: { password: "Synthetic E2E Child!", roles: ["children"] },
  "child-admin": {
    password: "Synthetic E2E Child Admin!",
    roles: ["children", "admin"],
  },
  parent: { password: "Synthetic E2E Parent!", roles: ["parents"] },
};

// A lowercase slug of at most 60 characters, the server's `label` rule. A title with no letters or digits
// becomes `scenario`.
export function scenarioLabel(title: string): string {
  const slug = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, maxLabelLength)
    .replace(/-+$/u, "");
  return slug === "" ? "scenario" : slug;
}

// Only a scenario tagged `@flat-primary` runs against a flat-primary instance. Every other scenario
// runs against the production phase.
export function phaseForTags(tags: readonly string[]): TestingPhase {
  return tags.includes(flatPrimaryTag) ? "flat_primary" : "sqlite_primary";
}

// A client-chosen instance id of 16 characters from [a-z0-9]. `randomIndex` is injectable for tests.
export function newInstanceId(
  randomIndex: (exclusiveMax: number) => number = (max) => randomInt(max),
): string {
  let id = "";
  for (let index = 0; index < instanceIdLength; index += 1) {
    id += instanceIdAlphabet.charAt(randomIndex(instanceIdAlphabet.length));
  }
  if (!instanceIdPattern.test(id)) {
    throw new Error(
      "the generated instance id is not 16 lowercase letters or digits",
    );
  }
  return id;
}

export function shortIdOf(instanceId: string): string {
  if (!instanceIdPattern.test(instanceId)) {
    throw new Error("the instance id must be 16 lowercase letters or digits");
  }
  return instanceId.slice(0, shortIdLength);
}

// `test-user-<role>-<first eight characters of the instance id>`, within the 32-character username rule.
export function testUsername(role: string, instanceId: string): string {
  if (!roleSegmentPattern.test(role)) {
    throw new Error(`the role ${role} is not a lowercase username segment`);
  }
  const username = `test-user-${role}-${shortIdOf(instanceId)}`;
  if (username.length > maxUsernameLength) {
    throw new Error(
      `the username is longer than ${maxUsernameLength} characters`,
    );
  }
  return username;
}

// The roles in the role table's order.
const testRoles: readonly TestRole[] = [
  "admin",
  "child",
  "child-admin",
  "parent",
];

// The four accounts every scenario starts with, in the same order as the role table.
export function accountPlan(instanceId: string): AccountPlan[] {
  return testRoles.map((role) => ({
    password: roleSettings[role].password,
    role,
    roles: [...roleSettings[role].roles],
    username: testUsername(role, instanceId),
  }));
}

// The environment a secondary process needs to read this instance, taken from the spawn response.
export function instanceEnvironment(
  instance: SpawnedInstance,
): Record<string, string> {
  const { environment } = instance;
  if (environment.BNEST_TEST_INSTANCE_ID !== instance.instanceId) {
    throw new Error(
      "the spawn response names a different instance than it reports",
    );
  }
  for (const name of ["BNEST_RUNTIME_ROOT", "BNEST_STORAGE_CONFIG"] as const) {
    if (!path.isAbsolute(environment[name])) {
      throw new Error(`${name} must be an absolute path`);
    }
  }
  return {
    BNEST_RUNTIME_ROOT: environment.BNEST_RUNTIME_ROOT,
    BNEST_STORAGE_CONFIG: environment.BNEST_STORAGE_CONFIG,
    BNEST_TEST_INSTANCE_ID: environment.BNEST_TEST_INSTANCE_ID,
  };
}

// The fixed inputs every lifecycle operation reads.
interface LifecycleContext {
  readonly client: LifecycleClient;
  readonly runId: string;
  readonly nextInstanceId: () => string;
  readonly busyWait: BusyWait;
}

// An empty account list sends no seed at all, so the server keeps its no-account defaults.
function seedOf(accounts: readonly AccountPlan[]): { seed?: TestingSeed } {
  if (accounts.length === 0) {
    return {};
  }
  return {
    seed: {
      accounts: accounts.map(
        ({ username, password, roles }: AccountPlan): SeedAccount => ({
          password,
          roles,
          username,
        }),
      ),
    },
  };
}

// Spawns the instance `begin` asks for. The caller makes it current only when this resolves.
async function spawnCurrent(
  context: LifecycleContext,
  current: SpawnedInstance | undefined,
  beginOptions: BeginOptions,
): Promise<SpawnedInstance> {
  const { client, runId, nextInstanceId } = context;
  if (current !== undefined) {
    throw new Error(
      "a test instance is already current; end it before beginning another",
    );
  }
  const instanceId = nextInstanceId();
  const request: SpawnRequest = {
    instanceId,
    label: beginOptions.label,
    phase: beginOptions.phase,
    runId,
    ...seedOf(beginOptions.accounts(instanceId)),
  };
  const spawned = await client.spawnInstance(request);
  if (spawned.instanceId !== instanceId) {
    // Remove what the server built, because this lifecycle cannot track it.
    await client.deleteInstance(spawned.instanceId);
    throw new Error(
      "the spawn answered a different instance than it was asked for",
    );
  }
  return spawned;
}

// Holds at most one current instance. A spawn that fails leaves none, and a delete that fails keeps the
// instance current, so the reaper can retry it.
export function createInstanceLifecycle(
  options: Readonly<{
    client: LifecycleClient;
    runId: string;
    newInstanceId?: () => string;
    busyWait?: BusyWait;
  }>,
): InstanceLifecycle {
  const context: LifecycleContext = {
    busyWait: options.busyWait ?? defaultBusyWait,
    client: options.client,
    nextInstanceId: options.newInstanceId ?? (() => newInstanceId()),
    runId: options.runId,
  };
  let current: SpawnedInstance | undefined;
  let busy = false;

  // Runs one operation at a time. A second one is refused at once rather than interleaving with the first.
  async function guarded<T>(work: () => Promise<T>): Promise<T> {
    if (busy) {
      throw new Error("another test instance operation is running");
    }
    busy = true;
    try {
      return await work();
    } finally {
      busy = false;
    }
  }

  const begin = async (beginOptions: BeginOptions): Promise<SpawnedInstance> =>
    guarded(async () => {
      const spawned = await spawnCurrent(context, current, beginOptions);
      current = spawned;
      return spawned;
    });
  // The current instance stays current when its delete fails, so the reaper can retry it.
  const end = async (): Promise<void> =>
    guarded(async () => {
      const instance = current;
      if (instance === undefined) {
        return;
      }
      await deleteWhenIdle(
        context.client,
        instance.instanceId,
        context.busyWait,
      );
      current = undefined;
    });
  return {
    begin,
    current: () => current,
    end,
    reap: end,
    replace: async (beginOptions: BeginOptions): Promise<SpawnedInstance> => {
      await end();
      return begin(beginOptions);
    },
    // A seed with no current instance is refused; `guarded` turns that into a rejection.
    seed: async (seedKey: string, seed: TestingSeed): Promise<SeedResult> =>
      guarded(async () => {
        const instance = current;
        if (instance === undefined) {
          throw new Error("no test instance is current to seed");
        }
        return context.client.seedInstance(instance.instanceId, {
          seed,
          seedKey,
        });
      }),
  };
}

// The run's storage pointer and backup config. The server writes them under the SQLite run root (see
// `BnestApp.TestInstance.Paths`), so the primary server and every secondary process must read these paths,
// never the flat run root.
export function runConfigPaths(
  input: Readonly<{ runId: string; home: string }>,
): {
  sqliteRunRoot: string;
  storageConfig: string;
  backupConfig: string;
} {
  const sqliteRunRoot = path.join(
    input.home,
    "bnest/data/test/runs",
    input.runId,
  );
  const storageConfigDirectory = path.join(sqliteRunRoot, "storage-config");
  return {
    backupConfig: path.join(storageConfigDirectory, "backup.json"),
    sqliteRunRoot,
    storageConfig: path.join(storageConfigDirectory, "storage.json"),
  };
}
