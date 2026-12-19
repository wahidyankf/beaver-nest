import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { readRepoJson, worktreeRoot } from "./release-test-support-02.mjs";
import { spawnSync } from "node:child_process";
import { textAt } from "./release-test-values.mjs";

// Runs the root start script with a recording ./hippo double in place of the
// real HIPPO binary: the double records its argv and the PORT it sees, then
// exits without executing anything, so no server ever boots.
/**
 * @param {string | undefined} devPort
 * @returns {{ argv: string, cleanup: () => void, portLine: string, status: number | null }}
 */
export function runStartScript(devPort) {
  const bin = mkdtempSync(path.join(tmpdir(), "bnest-start-bin-"));
  const argvLog = path.join(bin, "hippo-argv.log");
  const portLog = path.join(bin, "hippo-port.log");
  writeFileSync(
    path.join(bin, "hippo"),
    `#!/bin/sh\necho "$@" > "${argvLog}"\necho "PORT=$PORT" > "${portLog}"\nexit 0\n`,
    { mode: 0o755 },
  );
  const start = textAt(readRepoJson("package.json"), "scripts", "start");
  const result = spawnSync(
    "sh",
    ["-c", start.replace("./hippo", path.join(bin, "hippo"))],
    {
      cwd: worktreeRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        ...(devPort === undefined ? {} : { BNEST_DEV_PORT: devPort }),
      },
    },
  );
  return {
    argv: readFileSync(argvLog, "utf8").trim(),
    cleanup: () => rmSync(bin, { force: true, recursive: true }),
    portLine: readFileSync(portLog, "utf8").trim(),
    status: result.status,
  };
}
