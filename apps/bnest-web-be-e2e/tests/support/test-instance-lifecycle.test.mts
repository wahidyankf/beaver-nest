import assert from "node:assert/strict";
import test from "node:test";
import {
  accountPlan,
  identitiesOf,
  instanceEnvironment,
  isScenarioPrecondition,
  newInstanceId,
  phaseForTags,
  scenarioLabel,
  seedsAccountsForTags,
  settleAll,
  shortIdOf,
  storageForTags,
  testUsername,
} from "./test-instance-lifecycle.mts";
import {
  instanceId,
  otherId,
  spawnedFor,
} from "./test-instance-lifecycle-fakes.mts";

// A title of more words than a label can hold, and the label's length limit.
const LONG_TITLE_WORDS = 30;
const MAX_LABEL_LENGTH = 60;
// The last index of the 36-character instance id alphabet, the digit 9.
const LAST_ALPHABET_INDEX = 35;
// The login field's username limit, and the longest role that fits it: `test-user-` (10) + role + "-" + short id (8).
const MAX_USERNAME_LENGTH = 32;
const LONGEST_ROLE_LENGTH = 13;
const OVERLONG_ROLE_LENGTH = 40;
const SECOND_STEP = 2;

await test("slugs a scenario title into a lowercase label of at most 60 characters", () => {
  assert.equal(
    scenarioLabel("Login persists across reload!"),
    "login-persists-across-reload",
  );
  assert.equal(scenarioLabel("  --Hello   World--  "), "hello-world");
  assert.equal(scenarioLabel("!!!"), "scenario");
  const long = scenarioLabel(`${"word ".repeat(LONG_TITLE_WORDS)}end`);
  assert.ok(
    long.length <= MAX_LABEL_LENGTH,
    `label has ${long.length} characters`,
  );
  assert.doesNotMatch(long, /-$/u);
});

await test("chooses the phase from the scenario tags and seeds accounts unless setup must stay open", () => {
  assert.equal(phaseForTags(["@flat-primary"]), "flat_primary");
  assert.equal(phaseForTags(["@flat-primary", "@open-setup"]), "flat_primary");
  assert.equal(phaseForTags([]), "sqlite_primary");
  assert.equal(phaseForTags(["@e2e"]), "sqlite_primary");
  assert.equal(seedsAccountsForTags(["@flat-primary", "@open-setup"]), false);
  assert.equal(seedsAccountsForTags(["@flat-primary"]), true);
  assert.equal(seedsAccountsForTags([]), true);
});

await test("leaves the storage unconfigured only for a scenario tagged for it", () => {
  assert.equal(
    storageForTags(["@flat-primary", "@storage-unconfigured"]),
    "unconfigured",
  );
  assert.equal(storageForTags(["@flat-primary"]), "configured");
  assert.equal(storageForTags([]), "configured");
});

await test("builds a 16 character instance id from the lowercase letters and digits", () => {
  assert.equal(
    newInstanceId(() => 0),
    "aaaaaaaaaaaaaaaa",
  );
  assert.equal(
    newInstanceId(() => LAST_ALPHABET_INDEX),
    "9999999999999999",
  );
  assert.match(newInstanceId(), /^[a-z0-9]{16}$/u);
});

await test("keeps the first eight characters of an instance id as its short id", () => {
  assert.equal(shortIdOf(instanceId), "a1b2c3d4");
  assert.throws(() => shortIdOf("SHORT"), /16 lowercase letters or digits/u);
});

await test("builds a test-user username that carries the instance short id", () => {
  assert.equal(testUsername("admin", instanceId), "test-user-admin-a1b2c3d4");
  assert.equal(
    testUsername("child-admin", instanceId),
    "test-user-child-admin-a1b2c3d4",
  );
  assert.throws(
    () => testUsername("Admin", instanceId),
    /not a lowercase username segment/u,
  );
  assert.throws(
    () => testUsername("a".repeat(OVERLONG_ROLE_LENGTH), instanceId),
    /longer than 32 characters/u,
  );
});

// The login field and the production username rule allow 32 characters in all, which is 22 after `test-user-`.
await test("accepts a username of exactly 32 characters and refuses one of 33", () => {
  // `test-user-` (10) + role + "-" + short id (8) = 32 for a 13-letter role.
  assert.equal(
    testUsername("a".repeat(LONGEST_ROLE_LENGTH), instanceId).length,
    MAX_USERNAME_LENGTH,
  );
  assert.throws(
    () => testUsername("a".repeat(LONGEST_ROLE_LENGTH + 1), instanceId),
    /longer than 32 characters/u,
  );
});

// The initial-setup and login forms cap a username at 32 characters (maxlength="32"), and the browser truncates a
// longer value without an error, so a longer username breaks the scenario at the first field check.
await test("keeps the password-length account username inside the 32-character login field", () => {
  assert.ok(
    testUsername("short-pass", instanceId).length <= MAX_USERNAME_LENGTH,
  );
});

await test("plans the four accounts of a scenario with their roles and synthetic passwords", () => {
  const plan = accountPlan(instanceId);
  assert.deepEqual(
    plan.map(({ role, username, roles }) => ({ role, roles, username })),
    [
      {
        role: "admin",
        roles: ["admin", "parents"],
        username: "test-user-admin-a1b2c3d4",
      },
      {
        role: "child",
        roles: ["children"],
        username: "test-user-child-a1b2c3d4",
      },
      {
        role: "child-admin",
        roles: ["children", "admin"],
        username: "test-user-child-admin-a1b2c3d4",
      },
      {
        role: "parent",
        roles: ["parents"],
        username: "test-user-parent-a1b2c3d4",
      },
    ],
  );
  for (const account of plan) {
    assert.match(account.password, /^Synthetic E2E /u);
  }
  const identities = identitiesOf(plan);
  assert.equal(identities.admin.username, "test-user-admin-a1b2c3d4");
  assert.equal(
    identities.childAdmin.username,
    "test-user-child-admin-a1b2c3d4",
  );
});

await test("builds the environment a secondary process needs from the spawn response", () => {
  const spawned = spawnedFor(instanceId, { label: "x", runId: "run-1" });
  assert.deepEqual(instanceEnvironment(spawned), {
    BNEST_RUNTIME_ROOT: "/data/test/runs/run-1",
    BNEST_STORAGE_CONFIG:
      "/synthetic/x/bnest/data/test/runs/run-1/storage-config/storage.json",
    BNEST_TEST_INSTANCE_ID: instanceId,
  });
});

await test("refuses an environment that names another instance or a relative path", () => {
  const spawned = spawnedFor(instanceId, { label: "x", runId: "run-1" });
  assert.throws(
    () => instanceEnvironment({ ...spawned, instanceId: otherId }),
    /names a different instance/u,
  );
  assert.throws(
    () =>
      instanceEnvironment({
        ...spawned,
        environment: {
          ...spawned.environment,
          BNEST_RUNTIME_ROOT: "relative/root",
        },
      }),
    /BNEST_RUNTIME_ROOT must be an absolute path/u,
  );
});

await test("settles every cleanup step even after one fails, then rethrows the failure", async () => {
  const ran: string[] = [];
  await assert.rejects(
    settleAll([
      async () => {
        ran.push("close");
        throw new Error("close failed");
      },
      async () => {
        ran.push("delete");
      },
    ]),
    /close failed/u,
  );
  assert.deepEqual(ran, ["close", "delete"]);
});

await test("reports several cleanup failures together", async () => {
  await assert.rejects(
    settleAll([
      async () => {
        throw new Error("one");
      },
      async () => {
        throw new Error("two");
      },
    ]),
    AggregateError,
  );
});

await test("only the scenario's first step is its precondition, so a later step never ends an instance", () => {
  assert.equal(isScenarioPrecondition(1), true);
  assert.equal(isScenarioPrecondition(SECOND_STEP), false);
  assert.equal(isScenarioPrecondition(0), false);
});
