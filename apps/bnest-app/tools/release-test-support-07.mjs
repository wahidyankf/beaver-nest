import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readRepoJson, worktreeRoot } from "./release-test-support-02.mjs";
import { spawnSync } from "node:child_process";

// Runs the root start script with a recording ./hippo double in place of the
// real HIPPO binary: the double records its argv and the PORT it sees, then
// exits without executing anything, so no server ever boots.
/**
 * @param {string | undefined} devPort
 */
export function runStartScript(devPort) {
  const bin = mkdtempSync(join(tmpdir(), "bnest-start-bin-"));
  const argvLog = join(bin, "hippo-argv.log");
  const portLog = join(bin, "hippo-port.log");
  writeFileSync(
    join(bin, "hippo"),
    `#!/bin/sh\necho "$@" > "${argvLog}"\necho "PORT=$PORT" > "${portLog}"\nexit 0\n`,
    { mode: 0o755 },
  );
  const start = readRepoJson("package.json").scripts.start;
  const result = spawnSync(
    "sh",
    ["-c", start.replace("./hippo", join(bin, "hippo"))],
    {
      cwd: worktreeRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        ...(devPort === undefined ? {} : { BNEST_DEV_PORT: String(devPort) }),
      },
    },
  );
  return {
    status: result.status,
    argv: readFileSync(argvLog, "utf8").trim(),
    portLine: readFileSync(portLog, "utf8").trim(),
    cleanup: () => rmSync(bin, { recursive: true, force: true }),
  };
}
