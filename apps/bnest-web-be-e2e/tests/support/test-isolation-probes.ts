import { backendOriginFromEnv, runId } from "./active-instance.mts";
import { liveRuntimeRoot } from "./sqlite-storage";
import { sqliteRunRoot } from "./live-sqlite";
import { isRecord } from "../../../../libs/ts-test-support/src/e2e/testing-control-records.mts";
import type { TestRuntime } from "../../../../libs/ts-test-support/src/e2e/test-runtime.mts";

const HTTP_OK = 200;

// Probes of the testing routes and of the readiness route (ADR 001, section 2 guards). Every request uses Node fetch,
// never Playwright's request context, so traces never capture the secret header. A reply is compared, never printed,
// and no error here echoes the secret.

const spawnRoute = "/__bnest_testing/v1/instances";
// A path no route serves. Its stock 404 is the answer a guarded testing route must give.
const missingRoute = "/__bnest_missing_route_probe";
const secretHeader = "x-bnest-testing";
// Not the run secret, and too short to be one, so the guard must refuse it.
const wrongSecret = "not-the-run-secret";
const probeTimeoutMs = 30_000;

export interface ProbeReply {
  status: number;
  contentType: string;
  body: string;
}

// A spawn-shaped body with the run id, so a request that passed the guards would reach the spawn itself.
async function send(
  route: string,
  headers: Readonly<Record<string, string>>,
): Promise<ProbeReply> {
  const response = await fetch(`${backendOriginFromEnv()}${route}`, {
    body: JSON.stringify({
      label: "probe",
      phase: "sqlite_primary",
      runId: runId(),
    }),
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      ...headers,
    },
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(probeTimeoutMs),
  });
  return {
    body: await response.text(),
    contentType: response.headers.get("content-type") ?? "",
    status: response.status,
  };
}

async function sendSpawnProbe(
  headers: Readonly<Record<string, string>>,
): Promise<ProbeReply> {
  return send(spawnRoute, headers);
}

export async function probeWithoutTestingHeader(): Promise<ProbeReply> {
  return sendSpawnProbe({});
}

function runSecret(): string {
  const secret = process.env["BNEST_TEST_CONTROL_SECRET"];
  if (secret === undefined || secret === "") {
    throw new Error("BNEST_TEST_CONTROL_SECRET is not set");
  }
  return secret;
}

export async function probeWithWrongTestingHeader(): Promise<ProbeReply> {
  if (runSecret() === wrongSecret) {
    throw new Error("the run secret is the probe value");
  }
  return sendSpawnProbe({ [secretHeader]: wrongSecret });
}

export async function probeWithForwardedHeader(): Promise<ProbeReply> {
  return sendSpawnProbe({
    [secretHeader]: runSecret(),
    "x-forwarded-for": "203.0.113.7",
  });
}

// The stock answer to a request for a route that does not exist, sent with the same method and body shape.
export async function stockNotFoundReply(): Promise<ProbeReply> {
  return send(missingRoute, {});
}

// The generation the readiness route reports for the instance the server serves now.
export async function readyStorageGeneration(): Promise<string> {
  const response = await fetch(`${backendOriginFromEnv()}/health/ready`, {
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(probeTimeoutMs),
  });
  const body: unknown = await response.json().catch(() => null);
  const generation = isRecord(body) ? body["storageGeneration"] : undefined;
  if (response.status !== HTTP_OK || typeof generation !== "string") {
    throw new Error(
      `the readiness route did not report a storage generation (HTTP ${response.status})`,
    );
  }
  return generation;
}

// The liveness answer of the server the harness booted, fetched with Node fetch like the other probes. The harness
// boots one fixed pair (playwright.config.mts `webServer.env`: revision `be-e2e`, slot `blue`), so the liveness
// proof is that pair on every outline row; the row variance is proven at the unit and integration layers.
export interface LiveReply {
  status: number;
  body: unknown;
  revisionHeader: string | null;
}

export async function liveProbe(): Promise<LiveReply> {
  const response = await fetch(`${backendOriginFromEnv()}/health/live`, {
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(probeTimeoutMs),
  });
  const body: unknown = await response.json().catch(() => null);
  return {
    body,
    revisionHeader: response.headers.get("x-bnest-revision"),
    status: response.status,
  };
}

// The run roots as the leak helper reads them: every instance directory under either root is a leak after teardown.
export function runtimeRoots(): TestRuntime {
  return {
    path: liveRuntimeRoot(),
    runId: runId(),
    sqlitePath: sqliteRunRoot(),
  };
}
