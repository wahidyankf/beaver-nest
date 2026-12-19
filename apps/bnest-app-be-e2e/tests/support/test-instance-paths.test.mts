import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { deriveTestInstancePaths } from "./test-instance-paths.mts";
import type { TestInstancePathInput } from "./test-instance-paths.mts";

interface FixtureCase {
  readonly name: string;
  readonly input: TestInstancePathInput;
  readonly expect: unknown;
}

interface Fixture {
  readonly schemaVersion: unknown;
  readonly cases: readonly FixtureCase[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// One case of the shared fixture: a name, the four inputs as the fixture gives them, and the expected result.
function fixtureCase(value: unknown): FixtureCase {
  if (
    !isRecord(value) ||
    typeof value["name"] !== "string" ||
    !isRecord(value["input"])
  ) {
    throw new TypeError("a fixture case needs a name and an input object");
  }
  const { input, name } = value;
  return {
    expect: value["expect"],
    input: {
      flatRunRoot: input["flatRunRoot"],
      instanceId: input["instanceId"],
      runId: input["runId"],
      sqliteRunRoot: input["sqliteRunRoot"],
    },
    name,
  };
}

function fixtureOf(value: unknown): Fixture {
  if (!isRecord(value) || !Array.isArray(value["cases"])) {
    throw new TypeError("the fixture needs a list of cases");
  }
  const cases: unknown[] = value["cases"];
  return {
    cases: cases.map((testCase) => fixtureCase(testCase)),
    schemaVersion: value["schemaVersion"],
  };
}

// The same JSON file is read by the Elixir test. It lives in bnest-app so that
// both implementations are pinned to one source of expected values.
const fixture = fixtureOf(
  JSON.parse(
    readFileSync(
      new URL(
        "../../../bnest-app/test/fixtures/test_instance_paths.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ),
);

function isOkExpectation(expect: unknown): boolean {
  return (
    typeof expect === "object" &&
    expect !== null &&
    Reflect.get(expect, "ok") === true
  );
}

await test("the shared fixture declares schema version 1 and both outcomes", () => {
  assert.equal(fixture.schemaVersion, 1);
  assert.ok(
    fixture.cases.some((testCase: FixtureCase) =>
      isOkExpectation(testCase.expect),
    ),
  );
  assert.ok(
    fixture.cases.some(
      (testCase: FixtureCase) => !isOkExpectation(testCase.expect),
    ),
  );
});

await test("the path mirror returns the fixture result for every case", () => {
  for (const testCase of fixture.cases) {
    assert.deepEqual(
      deriveTestInstancePaths(testCase.input),
      testCase.expect,
      testCase.name,
    );
  }
});

await test("the path mirror rejects non-string inputs as the Elixir module does", () => {
  const valid = {
    flatRunRoot: "/synthetic/data/test/runs/unit-run-1",
    instanceId: "a1b2c3d4e5f6g7h8",
    runId: "unit-run-1",
    sqliteRunRoot: "/synthetic/bnest/data/test/runs/unit-run-1",
  };

  assert.deepEqual(deriveTestInstancePaths({ ...valid, runId: null }), {
    error: "invalid_run_id",
    ok: false,
  });
  assert.deepEqual(deriveTestInstancePaths({ ...valid, instanceId: null }), {
    error: "invalid_instance_id",
    ok: false,
  });
  assert.deepEqual(deriveTestInstancePaths({ ...valid, flatRunRoot: null }), {
    error: "invalid_root",
    ok: false,
  });
});
