import path from "node:path";
import { spawnSync } from "node:child_process";
import { worktreeRoot } from "./release-test-support-02.mjs";
import { existsSync, readFileSync } from "node:fs";

/**
 * @param {string} directory
 * @returns {{ calls: string[], result: import("node:child_process").SpawnSyncReturns<string> }}
 */
export function runDeniedSuite(directory) {
  const log = path.join(directory, "calls.log");
  const result = spawnSync(
    "/bin/bash",
    [
      path.join(
        worktreeRoot,
        "apps/bnest-app/tools/test-integration-denied.sh",
      ),
    ],
    {
      encoding: "utf8",
      env: { FAKE_LOG: log, PATH: directory },
      timeout: 30_000,
    },
  );
  const calls = existsSync(log)
    ? readFileSync(log, "utf8").split("\n").filter(Boolean)
    : [];
  return { calls, result };
}

// `scripts/log-gate-output.sh` is repository-wide: the pull-request workflow wraps the integration entry with it. It has
// no project home, so its test lives in this file with the other wrapper tests.
export const gateOutputScript = path.join(
  worktreeRoot,
  "scripts/log-gate-output.sh",
);

// A child that writes one line to each stream and exits with the given status.
/**
 * @param {number} status
 * @returns {string[]}
 */
export const printingChild = (status) => [
  process.execPath,
  "-e",
  `console.log("to stdout"); console.error("to stderr"); process.exit(${status});`,
];

// GATE_OUTPUT_LOG is set only when a log path is given, so a stray value in the caller's environment cannot leak in.
/**
 * @param {string[]} command
 * @param {string} [logPath]
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
export function runGateOutput(command, logPath) {
  const env = { ...process.env };
  delete env["GATE_OUTPUT_LOG"];
  if (logPath !== undefined) {
    env["GATE_OUTPUT_LOG"] = logPath;
  }
  return spawnSync("bash", [gateOutputScript, ...command], {
    encoding: "utf8",
    env,
    timeout: 30_000,
  });
}
