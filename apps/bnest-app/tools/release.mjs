// The release command. It runs one release over the machine host and prints the result as one JSON
// line. The stages, the failure handling, and the host seam live in the release-* modules; this file
// keeps the public surface the release tests and the deployment scripts import.
import { pathToFileURL } from "node:url";

import { ReleaseError } from "./release-errors.mjs";
import { MachineHost } from "./release-host.mjs";
import { executeRelease } from "./release-execute.mjs";
import { result } from "./release-result.mjs";

export { auditBuiltArtifact } from "./release-artifacts.mjs";
export {
  boundedReleaseEnvironment,
  requiredOrigin,
  requiredPath,
} from "./release-config.mjs";
export { ReleaseError } from "./release-errors.mjs";
export { gateManifest } from "./release-gates.mjs";
export { verifyMigrationManifest } from "./release-manifest.mjs";
export { executeRelease, MachineHost };

/**
 * @param {string[]} argv
 * @param {string} name
 * @returns {string | undefined}
 */
function argumentValue(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

// Exported pure so the release:run scenario can assert the refusal without
// spawning the tool: the --mode flag was removed with the family-chat release
// stages, so passing it at all stops with a configuration error that names
// the removal, before any host is constructed.
/**
 * @param {string[]} argv
 */
export function refuseRemovedMode(argv) {
  const passesMode = argv.some(
    (argument) => argument === "--mode" || argument.startsWith("--mode="),
  );
  if (passesMode)
    throw new ReleaseError(
      "configuration",
      "The --mode flag was removed with the family-chat release stages; run release:run without --mode",
    );
}

// Exported pure so the exit-status scenario can assert the mapping without
// running a release: passed, queued and deferred all let the caller retry or
// move on, so they exit 0; every other outcome exits 1.
/**
 * @param {string} outcome
 * @returns {number}
 */
export function exitCodeFor(outcome) {
  return ["passed", "queued", "deferred"].includes(outcome) ? 0 : 1;
}

// Exported pure so the release:run scenario can assert the printed JSON line
// over the same renderer main uses, instead of re-serializing the result.
/**
 * @param {unknown} resultValue
 */
export function render(resultValue) {
  return `${JSON.stringify(resultValue)}\n`;
}

async function main() {
  /** @type {ReturnType<typeof result>} */
  let outputResult;
  try {
    const revision = argumentValue(process.argv, "--revision");
    refuseRemovedMode(process.argv.slice(2));
    const host = new MachineHost();
    outputResult = await executeRelease(host, { revision });
  } catch (error) {
    const releaseError =
      error instanceof ReleaseError
        ? error
        : new ReleaseError("configuration", "Release initialization failed");
    process.stderr.write(`${releaseError.message}\n`);
    outputResult = result({
      releaseRevision: null,
      fromState: "preflight",
      toState: "stopped",
      outcome: releaseError.outcome,
      evidenceIds: [],
      startedAt: Date.now(),
      nextTransition: "diagnose",
      errorCategory: releaseError.category,
      migrationState: "not-required",
    });
  }
  process.stdout.write(render(outputResult));
  process.exitCode = exitCodeFor(outputResult.outcome);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
