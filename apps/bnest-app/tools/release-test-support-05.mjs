import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Linux deployment support. One isolated fixture serves
// every case: the adapters read their roots from the environment when they
// load, so each case sets the same values. `systemctl` is a stub that records
// its calls; no case reaches a real service manager.
export const systemdRoot = mkdtempSync(join(tmpdir(), "bnest-systemd-test-"));

export const systemdDeployment = join(systemdRoot, "deployment");

export const systemdHome = join(systemdRoot, "home");

export const systemdLog = join(systemdRoot, "systemctl.log");

export const systemdBin = join(systemdRoot, "bin");

// Flag files that make the stub report a unit inactive, or reset-failed fail
// as it does for a unit it does not know.
export const systemdInactive = join(systemdRoot, "units-inactive");

export const systemdUnknown = join(systemdRoot, "units-unknown");

// Removed at process exit. An `after` hook here ran before the first
// name-filtered test started, so its fixture was already gone.
process.on("exit", () => rmSync(systemdRoot, { recursive: true, force: true }));

mkdirSync(systemdBin, { recursive: true });

writeFileSync(
  join(systemdBin, "systemctl"),
  `#!/bin/sh
echo "$@" >> "${systemdLog}"
case "$*" in
  *is-active*) [ -e "${systemdInactive}" ] && exit 3 ;;
  *reset-failed*) [ -e "${systemdUnknown}" ] && exit 5 ;;
esac
exit 0
`,
  { mode: 0o755 },
);

// A curl stub for the Caddy download. It writes the archive named by --output
// with bytes that are not the pinned tarball, and logs that it ran.
export const caddyBin = join(systemdRoot, "caddy-bin");

export const curlLog = join(systemdRoot, "curl.log");

mkdirSync(caddyBin, { recursive: true });

// The Caddy download tests run this stub curl, which records its arguments and writes a
// wrong archive, so a digest check has something to refuse.

writeFileSync(
  join(caddyBin, "curl"),
  `#!/bin/sh
echo "$@" >> "${curlLog}"
while [ $# -gt 0 ]; do
  if [ "$1" = "--output" ]; then output="$2"; fi
  shift
done
printf 'not the pinned archive' > "$output"
`,
  { mode: 0o755 },
);
