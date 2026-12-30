// The preflight stage: the source is clean origin/main, the lock is held, the proxy is ready, and
// the ports and capacity are sound before any gate runs.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { ReleaseError } from "./release-errors.mjs";
import { parseLastJson, writePrivateJson } from "./release-json.mjs";

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string | undefined} requestedRevision
 * @returns {{ activeSlot: string, alreadyActive: boolean, revision: string }}
 */
export function preflight(host, requestedRevision) {
  const revision = host.assertReleaseSource();
  if (requestedRevision && requestedRevision !== revision) {
    throw new ReleaseError(
      "preflight",
      "Requested revision is not current origin/main",
    );
  }
  if (!/^[0-9a-f]{40}$/u.test(revision)) {
    throw new ReleaseError("preflight", "Release revision is invalid");
  }

  if (!host.acquireLock(revision)) {
    writePrivateJson(host.queuePath, { revision, schemaVersion: 1 });
    throw new ReleaseError(
      "concurrency",
      "A release already owns the host lock",
      "queued",
    );
  }
  rmSync(host.queuePath, { force: true });

  mkdirSync(host.logsPath, { recursive: true });
  host.logPath = path.join(host.logsPath, `release-${revision}.log`);
  writeFileSync(host.logPath, "", { encoding: "utf8", mode: 0o600 });

  host.assertCapacity();
  const statusResult = host.deployment("proxy:status");
  const proxyStatus = parseLastJson(statusResult.stdout, "proxy status");
  if (!proxyStatus.caddyReady) {
    throw new ReleaseError("preflight", "Active Caddy route is not ready");
  }

  host.assertPorts(proxyStatus.activeSlot);
  host.startResourceMonitor(revision);
  host.log("preflight passed");
  return {
    activeSlot: proxyStatus.activeSlot,
    alreadyActive: proxyStatus.activeRevision === revision,
    revision,
  };
}
