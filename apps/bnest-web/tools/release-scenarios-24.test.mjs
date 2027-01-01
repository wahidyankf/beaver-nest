import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const appRoot = path.resolve(import.meta.dirname, "..");

// BN-REL-10: release:run is the release tool itself. The operator's runbook wraps it in the transactional HIPPO
// admission, so the target must not admit itself a second time.
// @scenario specs/apps/bnest/web-be/behaviours/release_and_deploy.feature: release:run holds no HIPPO admission of its own
await test("release:run holds no HIPPO admission of its own", () => {
  const project = JSON.parse(
    readFileSync(path.join(appRoot, "project.json"), "utf8"),
  );
  const target = project.targets["release:run"];
  assert.equal(target.command, "node tools/release.mjs");
  assert.equal(target.options.cwd, "apps/bnest-web");
  assert.equal(target.options.forwardAllArgs, true);
  assert.doesNotMatch(target.command, /hippo/u);
});
