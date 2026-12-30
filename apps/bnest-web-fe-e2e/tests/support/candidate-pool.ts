import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import {
  stopChildProcesses,
  terminateChildProcesses,
} from "./process-lifecycle";
import {
  appDirectory,
  candidatePort,
  requiredRevision,
  routedEnvironment,
} from "./routed-rollout-env";

// The `mix phx.server` candidate process pool behind `routed-rollout.ts`'s
// promotions -- split out purely to stay under this project's max-lines
// lint budget. Nothing here is meant to be imported outside that file.

// The log keeps the end of each candidate's output, this many characters.
const CANDIDATE_LOG_CHARS = 8000;
// A readiness probe waits this long, a failed one is retried after the interval, up to the attempts.
const HEALTH_TIMEOUT_MS = 1000;
const READINESS_INTERVAL_MS = 200;
const READINESS_ATTEMPTS = 100;
const HTTP_OK = 200;

const candidates = new Map<number, ChildProcess>();
const candidateLogs = new Map<number, string>();
const candidateIdentityCutoverFlags = new Map<number, boolean | undefined>();
process.once("exit", () => {
  terminateChildProcesses(candidates.values());
});

function launchCandidate(
  port: number,
  identityCutover?: boolean,
): ChildProcess {
  const codexRunner = path.join(
    appDirectory,
    "../../libs/ts-test-support/src/codex/codex_fixture_runner.mjs",
  );
  const codexModelsRunner = path.join(
    appDirectory,
    "../../libs/ts-test-support/src/codex/codex_fixture_models.mjs",
  );
  candidateLogs.set(port, "");
  return spawn("mix", ["phx.server"], {
    cwd: appDirectory,
    env: {
      ...routedEnvironment(),
      // Left unset means "inherit the suite's own true" (config/test.exs);
      // pinned false is what makes a candidate serve the legacy local
      // browser instead of the login gate.
      ...(identityCutover === undefined
        ? {}
        : {
            BNEST_IDENTITY_CUTOVER: identityCutover ? "true" : "false",
          }),
      BNEST_CODEX_MODELS_RUNNER: codexModelsRunner,
      BNEST_CODEX_RUNNER: codexRunner,
      BNEST_DEPLOY_SLOT: port === candidatePort ? "green" : "yellow",
      BNEST_RELEASE_REVISION: requiredRevision(port),
      PHX_SERVER: "true",
      PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function appendCandidateLog(port: number, chunk: Buffer): void {
  candidateLogs.set(
    port,
    ((candidateLogs.get(port) ?? "") + chunk.toString("utf8")).slice(
      -CANDIDATE_LOG_CHARS,
    ),
  );
}

async function waitForCandidate(
  candidate: ChildProcess,
  port: number,
  attempts: number,
  lastHealth: string,
): Promise<void> {
  if (candidate.exitCode !== null) {
    throw new Error(
      `candidate exited before readiness:\n${candidateLogs.get(port) ?? ""}`,
    );
  }
  if (attempts === 0) {
    throw new Error(
      `candidate did not become ready (${lastHealth}):\n${candidateLogs.get(port) ?? ""}`,
    );
  }

  let observedHealth: string;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health/ready`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    observedHealth = `${response.status} ${await response.text()}`;
    if (
      response.status === HTTP_OK &&
      response.headers.get("x-bnest-revision") === requiredRevision(port)
    ) {
      return;
    }
  } catch (error) {
    observedHealth = String(error);
  }

  await new Promise<void>((resolve) => {
    setTimeout(resolve, READINESS_INTERVAL_MS);
  });
  await waitForCandidate(candidate, port, attempts - 1, observedHealth);
}

export async function ensureCandidate(
  port: number,
  identityCutover?: boolean,
): Promise<void> {
  const existing = candidates.get(port);
  if (existing?.exitCode === null) {
    if (candidateIdentityCutoverFlags.get(port) === identityCutover) {
      return;
    }
    // A prior scenario left a candidate running on this port with a
    // different flag state than this call needs -- the flag is only set at
    // boot (`runtime.exs`), so reusing the process would silently keep the
    // stale value.
    await stopChildProcesses([existing]);
    candidates.delete(port);
  }

  const candidate = launchCandidate(port, identityCutover);
  candidates.set(port, candidate);
  candidateIdentityCutoverFlags.set(port, identityCutover);
  candidate.stdout?.on("data", (chunk: Buffer) => {
    appendCandidateLog(port, chunk);
  });
  candidate.stderr?.on("data", (chunk: Buffer) => {
    appendCandidateLog(port, chunk);
  });
  await waitForCandidate(candidate, port, READINESS_ATTEMPTS, "no response");
}

export async function stopAllCandidates(): Promise<void> {
  await stopChildProcesses(candidates.values());
  candidates.clear();
  candidateIdentityCutoverFlags.clear();
}
