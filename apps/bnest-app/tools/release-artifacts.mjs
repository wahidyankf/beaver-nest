// The testing-module audit of a built artifact, and the digest of its tree.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import nodePath from "node:path";

import {
  auditReleaseArtifact,
  ReleaseArtifactAuditError,
} from "./release-artifact-audit.mjs";
import { ReleaseError } from "./release-errors.mjs";

// Refuses a built artifact that carries test-only code (ADR 001 section 7). The build calls it after
// release:build and before it writes the manifest, so a dirty artifact never gets a manifest.
/**
 * @param {string} artifact
 * @param {(message: string) => void} [log]
 * @returns {{ ebins: number, beams: number }}
 */
export function auditBuiltArtifact(artifact, log) {
  try {
    return auditReleaseArtifact(artifact);
  } catch (error) {
    if (!(error instanceof ReleaseArtifactAuditError)) {
      throw error;
    }
    log?.(error.message.replaceAll("\n", " "));
    throw new ReleaseError(
      "artifact",
      "Release artifact failed the testing-module audit",
    );
  }
}

/**
 * @param {string} root
 * @returns {string}
 */
export function digestDirectory(root) {
  const digest = createHash("sha256");

  /** @param {string} directory */
  const walk = (directory) => {
    for (const entry of readdirSync(directory, {
      withFileTypes: true,
    }).toSorted((a, b) => a.name.localeCompare(b.name))) {
      const path = nodePath.join(directory, entry.name);
      const relativePath = nodePath.relative(root, path);
      if (entry.isDirectory()) {
        walk(path);
      } else if (entry.isFile()) {
        const stats = statSync(path);
        digest.update(`${relativePath}\0${stats.mode}\0${stats.size}\0`);
        digest.update(readFileSync(path));
      }
    }
  };

  walk(root);
  return digest.digest("hex");
}
