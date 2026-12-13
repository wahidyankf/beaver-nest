// The gate manifest the release runs in order, and the loop that runs each gate.

/**
 * @typedef {{ id: string, arguments: string[] }} GateStep
 */
import {
  repositoryRoot,
  boundedReleaseEnvironment,
} from "./release-config.mjs";

export const gateManifest = [
  {
    id: "bnest-quick",
    arguments: [
      "run",
      "-p",
      "bnest-app",
      "-t",
      "test:quick",
      "--skip-nx-cache",
    ],
  },
  {
    id: "bnest-integration",
    arguments: [
      "run",
      "-p",
      "bnest-app",
      "-t",
      "test:integration",
      "--skip-nx-cache",
    ],
  },
  {
    id: "be-e2e-quick",
    arguments: [
      "run",
      "-p",
      "bnest-app-be-e2e",
      "-t",
      "test:release-quick",
      "--skip-nx-cache",
    ],
  },
  {
    id: "fe-e2e-quick",
    arguments: [
      "run",
      "-p",
      "bnest-app-fe-e2e",
      "-t",
      "test:release-quick",
      "--skip-nx-cache",
    ],
  },
  {
    id: "release-recovery-e2e",
    arguments: [
      "run",
      "-p",
      "bnest-app-fe-e2e",
      "-t",
      "test:e2e",
      "--skip-nx-cache",
      "--",
      "--workers",
      "1",
      "--grep",
      "An automatic LiveView reconnect",
    ],
  },
  {
    id: "release-load-e2e",
    arguments: [
      "run",
      "-p",
      "bnest-app-fe-e2e",
      "-t",
      "test:e2e",
      "--skip-nx-cache",
      "--",
      "--workers",
      "1",
      "--project",
      "chromium",
      "--grep",
      "Ten synthetic visitors preserve recoverable state",
    ],
  },
  {
    id: "release-family-chat-e2e",
    arguments: [
      "run",
      "-p",
      "bnest-app-fe-e2e",
      "-t",
      "test:e2e",
      "--skip-nx-cache",
      "--",
      "--workers",
      "1",
      "--grep",
      "Two members prove draft, offline queue, and exact-once catch-up on the promoted candidate",
    ],
  },
  {
    id: "repository",
    arguments: [
      "run",
      "-p",
      "rhino-consumer",
      "-t",
      "test:repo",
      "--skip-nx-cache",
    ],
  },
];

// Runs each gate in manifest order. The source must stay the same revision, and capacity and the
// active route must stay healthy, across every gate.
/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 * @param {typeof gateManifest} manifest
 */
export function runGates(host, revision, manifest) {
  for (const gate of manifest) {
    host.assertReleaseSource(revision);
    host.run("npm", ["exec", "--", "nx", ...gate.arguments], {
      cwd: repositoryRoot,
      category: "gate",
      env: boundedReleaseEnvironment(host.environment),
    });
    host.assertReleaseSource(revision);
    host.log(`gate passed ${gate.id} ${revision}`);
    host.assertCapacity();
    host.assertActiveHealth();
  }
}
