// The resource monitor that runs beside a release: started at preflight, stopped and assessed at
// cleanup or when the lock is released.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

import { ReleaseError } from "./release-errors.mjs";
import { readPrivateJson } from "./release-json.mjs";
import { recorded } from "./release-result.mjs";

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 */
export function startResourceMonitor(host, revision) {
  const metricsPath = join(host.deploymentRoot, "metrics");
  const identifier = `${revision}-${Date.now()}-${process.pid}`;
  const outputPath = join(metricsPath, `${identifier}.jsonl`);
  host.resourceSummaryPath = join(metricsPath, `${identifier}.summary.json`);
  host.resourceMonitor = spawn(
    host.hippoBinary,
    [
      "release",
      "monitor",
      "--output",
      outputPath,
      "--summary",
      host.resourceSummaryPath,
      "--deployment-root",
      host.deploymentRoot,
      "--health-url",
      "http://127.0.0.1:4100/health/ready",
      "--routed-origin",
      host.productionOrigin,
      "--service-port",
      "4000",
      "--service-port",
      "4001",
      "--service-port",
      "4100",
    ],
    {
      stdio: "ignore",
      env: host.environment,
    },
  );
}

// Stops the monitor, waits up to two seconds for its summary, and assesses it. A required stop
// throws where an optional one logs and returns null.
/**
 * Reads the monitor's summary. An optional summary that cannot be read is logged and
 * reported as null; a required one stops the release.
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} summaryPath
 * @param {boolean} required
 * @returns {{ summary: { healthFailures: number } } | null}
 */
function readSummary(host, summaryPath, required) {
  try {
    /** @type {{ healthFailures: number }} */
    const summary = readPrivateJson(summaryPath);
    return { summary };
  } catch {
    if (required)
      throw new ReleaseError(
        "continuity",
        "Resource evidence summary is unreadable",
      );
    host.log("resource evidence summary unreadable");
    return null;
  }
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {boolean} [required]
 */
export function stopResourceMonitor(host, required = false) {
  if (!host.resourceMonitor) return null;
  const summaryPath = recorded(
    host.resourceSummaryPath,
    "resource summary path",
  );
  host.resourceMonitor.kill("SIGTERM");
  const deadline = Date.now() + 2_000;
  while (!existsSync(summaryPath) && Date.now() < deadline)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  host.resourceMonitor = null;
  if (!existsSync(summaryPath)) {
    if (!required) {
      host.log("resource evidence summary missing");
      return null;
    }
    throw new ReleaseError(
      "continuity",
      "Resource evidence summary is missing",
    );
  }

  const read = readSummary(host, summaryPath, required);
  if (read === null) return null;
  const summary = read.summary;
  const assessment = spawnSync(
    host.hippoBinary,
    ["release", "assess", "--summary", summaryPath],
    { encoding: "utf8" },
  );
  if (assessment.status !== 0) {
    if (required)
      throw new ReleaseError(
        assessment.status === 75 ? "capacity" : "continuity",
        assessment.stderr.trim() || "Resource evidence summary is invalid",
      );
    host.log("resource evidence summary rejected");
    return null;
  }
  host.log(`resource evidence ${basename(summaryPath)}`);
  return summary;
}
