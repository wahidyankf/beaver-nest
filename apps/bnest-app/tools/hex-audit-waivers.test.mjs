import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { asText } from "./release-test-values.mjs";

// Proves the Hex audit waiver list in mix.exs is exact: every listed ID must match a finding (no stale IDs),
// and removing any listed ID, or adding an unmatched ID, must make `mix hex.audit` fail. An empty list is valid
// when no advisory needs a waiver; then the removal proof has nothing to remove and is skipped.
const appRoot = path.resolve(import.meta.dirname, "..");
const mixExs = readFileSync(path.join(appRoot, "mix.exs"), "utf8");
const block = /ignore_advisories: \[(?<list>[\s\S]*?)\]/u.exec(mixExs);
assert.ok(block, "mix.exs must declare hex: [ignore_advisories: [...]]");
const waived = [
  ...(block.groups?.["list"] ?? "").matchAll(/"(?<id>EEF-[A-Za-z0-9-]+)"/gu),
].map((match) => asText(match.groups?.["id"]));
// The audit output can be long; 64 MiB leaves it room.
const auditOutputLimit = 67_108_864;
assert.equal(
  new Set(waived).size,
  waived.length,
  "the waiver list must not repeat an ID",
);

/**
 * @param {string[]} [ignore]
 * @returns {{ output: string, status: number | null }}
 */
function hexAudit(ignore) {
  const env = { ...process.env };
  delete env["HEX_IGNORE_ADVISORIES"];
  if (ignore !== undefined) {
    env["HEX_IGNORE_ADVISORIES"] = ignore.join(",");
  }
  const run = spawnSync("mix", ["hex.audit", "--check-unused-ignores"], {
    cwd: appRoot,
    encoding: "utf8",
    env,
    maxBuffer: auditOutputLimit,
  });
  assert.equal(run.error, undefined, "mix hex.audit must start");
  return { output: `${run.stdout}${run.stderr}`, status: run.status };
}

await test("the committed waiver list passes the audit exactly", () => {
  const result = hexAudit();
  assert.equal(result.status, 0, result.output);
});

await test(
  "an advisory whose ID is removed from the list fails the audit",
  { skip: waived.length === 0 && "no waiver is listed" },
  () => {
    const removed = asText(waived[0]);
    const result = hexAudit(waived.slice(1));
    assert.notEqual(
      result.status,
      0,
      "removing a listed ID must fail the audit",
    );
    assert.match(
      result.output.split("Ignored advisories:")[0] ?? "",
      new RegExp(removed, "u"),
    );
  },
);

await test("a listed ID that matches no finding fails the audit as stale", () => {
  const result = hexAudit([...waived, "EEF-CVE-2099-0001"]);
  assert.notEqual(
    result.status,
    0,
    "an unmatched ID must fail with --check-unused-ignores",
  );
  assert.match(result.output, /EEF-CVE-2099-0001/u);
});
