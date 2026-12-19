// The release command. It runs one release over the machine host and prints the result as one JSON
// line. The stages, the failure handling, and the host seam live in the release-* modules; this file
// keeps the public surface the release tests and the deployment scripts import.
import { pathToFileURL } from "node:url";

import { ReleaseError } from "./release-errors.mjs";
import { MachineHost } from "./release-host.mjs";
import { executeRelease } from "./release-execute.mjs";
import { result } from "./release-result.mjs";

export { MachineHost } from "./release-host.mjs";
export { executeRelease } from "./release-execute.mjs";

export { auditBuiltArtifact } from "./release-artifacts.mjs";
export {
  boundedReleaseEnvironment,
  requiredOrigin,
  requiredPath,
} from "./release-config.mjs";
export { ReleaseError } from "./release-errors.mjs";
export { gateManifest } from "./release-gates.mjs";
export { verifyMigrationManifest } from "./release-manifest.mjs";

/**
 * @param {string[]} argv
 * @param {string} name
 * @returns {string | undefined}
 */
function argumentValue(argv, name) {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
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
  if (passesMode) {
    throw new ReleaseError(
      "configuration",
      "The --mode flag was removed with the family-chat release stages; run release:run without --mode",
    );
  }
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
 * @returns {string}
 */
export function render(resultValue) {
  return `${JSON.stringify(resultValue)}\n`;
}

// The process.argv array holds node and the script before the command arguments.
const firstCommandArgument = 2;

async function main() {
  /** @type {ReturnType<typeof result>} */
  let outputResult;
  try {
    const revision = argumentValue(process.argv, "--revision");
    refuseRemovedMode(process.argv.slice(firstCommandArgument));
    const host = new MachineHost();
    outputResult = await executeRelease(host, { revision });
  } catch (error) {
    const releaseError =
      error instanceof ReleaseError
        ? error
        : new ReleaseError("configuration", "Release initialization failed");
    process.stderr.write(`${releaseError.message}\n`);
    outputResult = result({
      errorCategory: releaseError.category,
      evidenceIds: [],
      fromState: "preflight",
      migrationState: "not-required",
      nextTransition: "diagnose",
      outcome: releaseError.outcome,
      releaseRevision: null,
      startedAt: Date.now(),
      toState: "stopped",
    });
  }
  process.stdout.write(render(outputResult));
  process.exitCode = exitCodeFor(outputResult.outcome);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
