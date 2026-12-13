// Prunes the build, release, and manifest directories down to the active and previous revisions.
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import { parseLastJson } from "./release-json.mjs";

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} activeRevision
 */
export function retainArtifacts(host, activeRevision) {
  const state = parseLastJson(
    host.deployment("proxy:status").stdout,
    "proxy status",
  );
  const retained = new Set(
    [activeRevision, state.previousRevision].filter(Boolean),
  );
  for (const root of ["build", "releases"]) {
    const directory = join(host.deploymentRoot, root);
    if (!existsSync(directory)) continue;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[0-9a-f]{40}$/u.test(entry.name)) continue;
      if (!retained.has(entry.name))
        rmSync(join(directory, entry.name), { recursive: true });
    }
  }
  if (existsSync(host.manifestsPath)) {
    for (const entry of readdirSync(host.manifestsPath, {
      withFileTypes: true,
    })) {
      const revision = entry.name.replace(/\.json$/u, "");
      if (
        entry.isFile() &&
        /^[0-9a-f]{40}\.json$/u.test(entry.name) &&
        !retained.has(revision)
      )
        rmSync(join(host.manifestsPath, entry.name));
    }
  }
}
