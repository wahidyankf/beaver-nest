import path from "node:path";
import { currentInstanceEnvironment } from "./active-instance";
import { secondaryEnvironment } from "../../../../libs/ts-test-support/src/e2e/secondary-environment.mts";
import { runConfigPaths } from "./test-instance-lifecycle.mts";

// Shared config/env constants for the routed-rollout candidate infrastructure
// -- split out of `routed-rollout.ts` purely to stay under this project's
// max-lines lint budget; both `routed-rollout.ts` and `candidate-pool.ts`
// import from here instead of from each other.

export const repositoryRoot = process.cwd();
export const appDirectory = path.join(repositoryRoot, "apps/bnest-web");
export const runId = process.env["BNEST_E2E_RUN_ID"] ?? "";
const HIGHEST_TCP_PORT = 65_535;
const DEFAULT_PUBLIC_PORT = 4010;
// The backend and the Caddy admin API listen at fixed offsets above the public port (playwright.config.mts).
const BACKEND_PORT_OFFSET = 100;
const CADDY_ADMIN_PORT_OFFSET = 200;

export function optionalPort(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > HIGHEST_TCP_PORT) {
    throw new Error(`${name} must be a valid TCP port`);
  }
  return value;
}

export const publicPort = optionalPort("BNEST_E2E_PORT", DEFAULT_PUBLIC_PORT);
export const primaryPort = optionalPort(
  "BNEST_E2E_BACKEND_PORT",
  publicPort + BACKEND_PORT_OFFSET,
);
export const candidatePort = primaryPort + 1;
export const adminPort = optionalPort(
  "BNEST_E2E_CADDY_ADMIN_PORT",
  publicPort + CADDY_ADMIN_PORT_OFFSET,
);
export const caddyBinary = process.env["BNEST_E2E_CADDY_BIN"] ?? "caddy";

const revisions = new Map<number, string>([
  [primaryPort, "e2e-blue"],
  [candidatePort, "e2e-green"],
  [candidatePort + 1, "e2e-yellow"],
]);

export function requiredRevision(port: number): string {
  const revision = revisions.get(port);
  if (revision === undefined) {
    throw new Error(`unknown rollout port ${port}`);
  }
  return revision;
}

// The environment of every secondary process (a rollout candidate or a `mix run -e` read). It is the
// current scenario's instance environment from the spawn response, so a process cannot reach another
// scenario's database. It throws when no instance is current. It never carries the test-control secret,
// because a candidate and a read do not call the control routes.
export function routedEnvironment(): NodeJS.ProcessEnv {
  return secondaryEnvironment(process.env, currentInstanceEnvironment(), {
    backupConfig: runConfigPaths({
      home: process.env["HOME"] ?? "",
      runId,
    }).backupConfig,
    runId,
  });
}
