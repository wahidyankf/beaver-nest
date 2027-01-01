import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const appRoot = path.resolve(import.meta.dirname, "..");

/**
 * Reads one member of parsed JSON, failing when the value that should hold it is not an object.
 *
 * @param {unknown} value - The parsed JSON value.
 * @param {string} key - The member to read.
 * @returns {unknown} The member's value.
 */
function member(value, key) {
  assert.ok(typeof value === "object" && value !== null, `no ${key}`);
  return Reflect.get(value, key);
}

// BN-REL-22: release:run is the release tool itself. The operator's runbook wraps it in the transactional HIPPO
// admission, so the target must not admit itself a second time. This reads the committed target definition, which
// the unit layer may not do.
// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: release:run never admits itself to HIPPO
await test("release:run never admits itself to HIPPO", () => {
  /** @type {unknown} */
  const project = JSON.parse(
    readFileSync(path.join(appRoot, "project.json"), "utf8"),
  );
  const target = member(member(project, "targets"), "release:run");
  const command = member(target, "command");
  const options = member(target, "options");
  assert.equal(command, "node tools/release.mjs");
  assert.equal(member(options, "cwd"), "apps/bnest-web");
  assert.equal(member(options, "forwardAllArgs"), true);
  assert.doesNotMatch(command, /hippo/u);
});
