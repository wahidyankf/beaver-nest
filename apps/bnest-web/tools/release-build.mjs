// The build stage: a detached worktree builds the release, the artifact is audited for test-only
// code, and the manifest is written only for a clean artifact.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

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
  const worktree = mkdtempSync(path.join(tmpdir(), "bnest-release-"));
  let worktreeAdded = false;

  try {
    // Git runs the new worktree's post-checkout hook with this process's environment. A revision that still ships that
    // hook runs the local adapter generator there, and the marker makes the generator exit early.
    host.run("git", ["worktree", "add", "--detach", worktree, revision], {
      category: "artifact",
      cwd: repositoryRoot,
      env: { ...host.environment, BNEST_DEPLOY_WORKTREE: worktree },
    });
    worktreeAdded = true;
    const buildRun = host.deployment("release:build", [], {
      BNEST_DEPLOY_WORKTREE: worktree,
      ERL_FLAGS: "+S 4:4",
    });
    const builtRevision = buildRun.stdout.trim().split(/\r?\n/u).at(-1);
    if (builtRevision !== revision) {
      throw new ReleaseError(
        "artifact",
        "Built artifact revision does not match release revision",
      );
    }
  } finally {
    if (worktreeAdded) {
      host.run("git", ["worktree", "remove", "--force", worktree], {
        category: "cleanup",
        cwd: repositoryRoot,
      });
    } else {
      rmSync(worktree, { recursive: true });
    }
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
  const artifact = path.join(host.deploymentRoot, "releases", revision);
  mkdirSync(host.manifestsPath, { recursive: true });
  const manifest = {
    artifactDigest: digestDirectory(artifact),
    compatibleSchemaRange: { maximum: 2, minimum: 1 },
    gateEvidenceIds: evidenceIds,
    migrationSetChecksum: createHash("sha256")
      .update(JSON.stringify([persistentSchedulesMigration]))
      .digest("hex"),
    migrations: [persistentSchedulesMigration],
    nodeVersion: process.version,
    releaseRevision: revision,
    schemaVersion: 1,
  };
  writePrivateJson(path.join(host.manifestsPath, `${revision}.json`), manifest);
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

  const artifact = path.join(host.deploymentRoot, "releases", revision);
  if (!existsSync(artifact)) {
    throw new ReleaseError("artifact", "Release artifact is missing");
  }

  auditBuiltArtifact(artifact, (message) => host.log(message));
  recordManifest(host, revision, evidenceIds);
}
