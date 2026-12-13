// The build stage: a detached worktree builds the release, the artifact is audited for test-only
// code, and the manifest is written only for a clean artifact.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { auditBuiltArtifact, digestDirectory } from "./release-artifacts.mjs";
import {
  persistentSchedulesMigration,
  repositoryRoot,
} from "./release-config.mjs";
import { ReleaseError } from "./release-errors.mjs";
import { writePrivateJson } from "./release-json.mjs";

// Builds the revision in a detached worktree and removes the worktree afterwards, even when the
// build fails. The built revision must be the one that was requested.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 */
function buildInWorktree(host, revision) {
  const worktree = mkdtempSync(join(tmpdir(), "bnest-release-"));
  let worktreeAdded = false;

  try {
    // A checkout with active hooks runs post-checkout inside the new worktree.
    // The marker keeps the local adapter generator out of the release.
    host.run("git", ["worktree", "add", "--detach", worktree, revision], {
      cwd: repositoryRoot,
      category: "artifact",
      env: { ...host.environment, BNEST_DEPLOY_WORKTREE: worktree },
    });
    worktreeAdded = true;
    const buildRun = host.deployment("release:build", [], {
      BNEST_DEPLOY_WORKTREE: worktree,
      ERL_FLAGS: "+S 4:4",
    });
    const builtRevision = buildRun.stdout.trim().split(/\r?\n/u).at(-1);
    if (builtRevision !== revision)
      throw new ReleaseError(
        "artifact",
        "Built artifact revision does not match release revision",
      );
  } finally {
    if (worktreeAdded)
      host.run("git", ["worktree", "remove", "--force", worktree], {
        cwd: repositoryRoot,
        category: "cleanup",
      });
    else rmSync(worktree, { recursive: true });
  }
}

// Writes the manifest that records the audited artifact, its digest, the gate evidence, and the
// migration set the release will verify.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 * @param {string[]} evidenceIds
 */
function recordManifest(host, revision, evidenceIds) {
  const artifact = join(host.deploymentRoot, "releases", revision);
  mkdirSync(host.manifestsPath, { recursive: true });
  const manifest = {
    schemaVersion: 1,
    releaseRevision: revision,
    artifactDigest: digestDirectory(artifact),
    gateEvidenceIds: evidenceIds,
    compatibleSchemaRange: { minimum: 1, maximum: 2 },
    migrations: [persistentSchedulesMigration],
    migrationSetChecksum: createHash("sha256")
      .update(JSON.stringify([persistentSchedulesMigration]))
      .digest("hex"),
    nodeVersion: process.version,
  };
  writePrivateJson(join(host.manifestsPath, `${revision}.json`), manifest);
  host.assertCapacity();
  host.log(`artifact recorded ${revision}`);
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 * @param {string[]} evidenceIds
 */
export function build(host, revision, evidenceIds) {
  host.assertReleaseSource(revision);
  buildInWorktree(host, revision);

  const artifact = join(host.deploymentRoot, "releases", revision);
  if (!existsSync(artifact))
    throw new ReleaseError("artifact", "Release artifact is missing");

  auditBuiltArtifact(artifact, (message) => host.log(message));
  recordManifest(host, revision, evidenceIds);
}
