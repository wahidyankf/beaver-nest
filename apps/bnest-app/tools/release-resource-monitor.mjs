// The resource monitor that runs beside a release: started at preflight, stopped and assessed at
// cleanup or when the lock is released.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

import { ReleaseError } from "./release-errors.mjs";
import { isRecord, readPrivateJson } from "./release-json.mjs";
import { recorded } from "./release-result.mjs";

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 */
export function startResourceMonitor(host, revision) {
  const metricsPath = path.join(host.deploymentRoot, "metrics");
  const identifier = `${revision}-${Date.now()}-${process.pid}`;
  const outputPath = path.join(metricsPath, `${identifier}.jsonl`);
  host.resourceSummaryPath = path.join(
    metricsPath,
    `${identifier}.summary.json`,
  );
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
      env: host.environment,
      stdio: "ignore",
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
    const summary = readPrivateJson(summaryPath);
    if (!isRecord(summary) || typeof summary["healthFailures"] !== "number") {
      throw new TypeError("resource summary has no health failure count");
    }
    return { summary: { healthFailures: summary["healthFailures"] } };
  } catch {
    if (required) {
      throw new ReleaseError(
        "continuity",
        "Resource evidence summary is unreadable",
      );
    }
    host.log("resource evidence summary unreadable");
    return null;
  }
}

// The monitor gets two seconds to write its summary, polled every 50 ms.
const summaryWaitMs = 2000;
const summaryPollMs = 50;
// The exit status hippo gives when the machine lacks capacity for now (EX_TEMPFAIL).
const capacityExitStatus = 75;

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {boolean} [required]
 * @returns {{ healthFailures: number } | null}
 */
export function stopResourceMonitor(host, required = false) {
  if (!host.resourceMonitor) {
    return null;
  }
  const summaryPath = recorded(
    host.resourceSummaryPath,
    "resource summary path",
  );
  host.resourceMonitor.kill("SIGTERM");
  const deadline = Date.now() + summaryWaitMs;
  while (!existsSync(summaryPath) && Date.now() < deadline) {
    Atomics.wait(
      new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)),
      0,
      0,
      summaryPollMs,
    );
  }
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
  if (read === null) {
    return null;
  }
  const { summary } = read;
  const assessment = spawnSync(
    host.hippoBinary,
    ["release", "assess", "--summary", summaryPath],
    { encoding: "utf8" },
  );
  if (assessment.status !== 0) {
    if (required) {
      throw new ReleaseError(
        assessment.status === capacityExitStatus ? "capacity" : "continuity",
        assessment.stderr.trim() || "Resource evidence summary is invalid",
      );
    }
    host.log("resource evidence summary rejected");
    return null;
  }
  host.log(`resource evidence ${path.basename(summaryPath)}`);
  return summary;
}
