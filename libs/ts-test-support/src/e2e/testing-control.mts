// Typed client for the test-only routes under /__bnest_testing/v1 (ADR 001, section 2).
//
// It uses Node fetch, never Playwright's request context, so Playwright traces do not capture the
// secret header. It reads BNEST_TEST_CONTROL_SECRET on every call, sends it only in the
// x-bnest-testing header, and never logs it or puts it into an error. The client talks to the
// backend loopback port directly, never through Caddy.
//
// The ADR gives no body for POST /instances/:id/seed. This client sends { seedKey, seed }, where seed
// has the same shape as the seed object of POST /instances.

import {
  errorFromReply,
  TestingControlError,
} from "./testing-control-error.mts";
import {
  parseSeedResult,
  parseSpawned,
  parseState,
} from "./testing-control-records.mts";
import type {
  SeedRequest,
  SeedResult,
  SpawnedInstance,
  SpawnRequest,
  TestingState,
} from "./testing-control-records.mts";

export {
  TestingControlError,
  testingErrorCodes,
} from "./testing-control-error.mts";
export type { TestingErrorCode } from "./testing-control-error.mts";
export type * from "./testing-control-records.mts";

const routePrefix = "/__bnest_testing/v1";
const secretHeader = "x-bnest-testing";
const secretEnvironmentName = "BNEST_TEST_CONTROL_SECRET";
const minimumSecretBytes = 32;
const requestTimeoutMs = 60_000;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HIGHEST_TCP_PORT = 65_535;
// Matches the server's instance id rule (ADR 001, section 2), so a malformed id never leaves the client.
const instanceIdPattern = /^[a-z0-9]{16}$/u;
const loopbackHostnames: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "localhost",
  "[::1]",
]);

export interface TestingControlOptions {
  readonly origin: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface TestingControlClient {
  readonly state: () => Promise<TestingState>;
  readonly spawnInstance: (request: SpawnRequest) => Promise<SpawnedInstance>;
  readonly seedInstance: (
    instanceId: string,
    request: SeedRequest,
  ) => Promise<SeedResult>;
  readonly deleteInstance: (instanceId: string) => Promise<void>;
}

type HttpMethod = "GET" | "POST" | "DELETE";
interface HttpReply {
  readonly status: number;
  readonly text: string;
}
type Env = Readonly<Record<string, string | undefined>>;

function invalidOrigin(detail: string): TestingControlError {
  return new TestingControlError("invalid_origin", null, detail, null);
}

function loopbackOrigin(origin: string): string {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw invalidOrigin("the origin is not a URL");
  }

  if (
    url.protocol !== "http:" ||
    !loopbackHostnames.has(url.hostname) ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw invalidOrigin("the origin must be a plain http loopback origin");
  }
  return url.origin;
}

// Reads the secret at call time, so a rotated value applies to the next request.
function readSecret(env: Env): string {
  const secret = env[secretEnvironmentName];
  if (
    secret === undefined ||
    Buffer.byteLength(secret, "utf8") < minimumSecretBytes
  ) {
    throw new TestingControlError(
      "missing_secret",
      null,
      `${secretEnvironmentName} is unset or shorter than ${minimumSecretBytes} bytes`,
      null,
    );
  }
  return secret;
}

function requestInit(
  secret: string,
  method: HttpMethod,
  body: unknown,
): RequestInit {
  const headers: Record<string, string> = {
    accept: "application/json",
    [secretHeader]: secret,
  };
  const init: RequestInit = {
    headers,
    method,
    redirect: "error",
    signal: AbortSignal.timeout(requestTimeoutMs),
  };

  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return init;
}

async function fetchOrThrow(
  url: string,
  secret: string,
  method: HttpMethod,
  body: unknown,
): Promise<Response> {
  try {
    return await fetch(url, requestInit(secret, method, body));
  } catch {
    // The cause is dropped on purpose: a network error message could echo request details.
    throw new TestingControlError(
      "unreachable",
      null,
      "the testing control endpoint did not answer",
      null,
    );
  }
}

// Reads a reply body; a body that cannot be read is an unexpected response with the reply's status.
async function readText(
  status: number,
  read: () => Promise<string>,
): Promise<string> {
  try {
    return await read();
  } catch {
    throw new TestingControlError(
      "unexpected_response",
      status,
      "the response body could not be read",
      null,
    );
  }
}

async function sendRequest(
  request: Readonly<{
    origin: string;
    env: Env;
    method: HttpMethod;
    route: string;
    body: unknown;
  }>,
): Promise<HttpReply> {
  const secret = readSecret(request.env);
  const url = `${request.origin}${routePrefix}${request.route}`;
  const response = await fetchOrThrow(
    url,
    secret,
    request.method,
    request.body,
  );
  const text = await readText(response.status, async () => response.text());

  if (!response.ok) {
    throw errorFromReply(response.status, text, secret);
  }
  return { status: response.status, text };
}

function expectNoContent(reply: HttpReply): void {
  if (reply.status !== HTTP_NO_CONTENT) {
    throw new TestingControlError(
      "unexpected_response",
      reply.status,
      "the delete route answers 204 with no body",
      null,
    );
  }
}

function parseJson(text: string, status: number): unknown {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    throw new TestingControlError(
      "unexpected_response",
      status,
      "the response body is not JSON",
      null,
    );
  }
}

function success<T>(
  reply: HttpReply,
  status: number,
  parse: (value: unknown) => T | undefined,
): T {
  if (reply.status !== status) {
    throw new TestingControlError(
      "unexpected_response",
      reply.status,
      `expected HTTP ${status}`,
      null,
    );
  }

  const parsed = parse(parseJson(reply.text, reply.status));
  if (parsed === undefined) {
    throw new TestingControlError(
      "unexpected_response",
      reply.status,
      "the response does not match the testing record",
      null,
    );
  }
  return parsed;
}

function checkedInstanceId(instanceId: string): string {
  if (!instanceIdPattern.test(instanceId)) {
    throw new TestingControlError(
      "invalid_request",
      null,
      "the instance id must be 16 lowercase letters or digits",
      null,
    );
  }
  return instanceId;
}

// The origin must be a loopback http origin. The client never reaches a public host.
export function createTestingControlClient(
  options: TestingControlOptions,
): TestingControlClient {
  const origin = loopbackOrigin(options.origin);
  const env = options.env ?? process.env;
  const call = async (
    method: HttpMethod,
    route: string,
    body?: unknown,
  ): Promise<HttpReply> => sendRequest({ body, env, method, origin, route });

  return {
    async deleteInstance(instanceId) {
      const route = `/instances/${encodeURIComponent(instanceId)}`;
      expectNoContent(await call("DELETE", route));
    },

    async seedInstance(instanceId, request) {
      const body = { seed: request.seed, seedKey: request.seedKey };
      const route = `/instances/${encodeURIComponent(instanceId)}/seed`;
      return success(await call("POST", route, body), HTTP_OK, parseSeedResult);
    },

    async spawnInstance(request) {
      const instanceId =
        request.instanceId === undefined
          ? {}
          : { instanceId: checkedInstanceId(request.instanceId) };
      const body = {
        label: request.label,
        phase: request.phase,
        runId: request.runId,
        seed: request.seed,
        storage: request.storage,
        ...instanceId,
      };
      return success(
        await call("POST", "/instances", body),
        HTTP_CREATED,
        parseSpawned,
      );
    },

    async state() {
      return success(await call("GET", "/state"), HTTP_OK, parseState);
    },
  };
}

// A port given as text counts only when it is all digits; anything else is no number.
function portNumber(port: string | number): number {
  if (typeof port === "number") {
    return port;
  }
  return /^[0-9]+$/u.test(port) ? Number(port) : Number.NaN;
}

// The backend port in every E2E project is a loopback port on 127.0.0.1.
export function backendOrigin(port: string | number): string {
  const value = portNumber(port);
  if (!Number.isInteger(value) || value < 1 || value > HIGHEST_TCP_PORT) {
    throw invalidOrigin("the backend port must be a TCP port number");
  }
  return `http://127.0.0.1:${value}`;
}
