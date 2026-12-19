import { createServer } from "node:http";
import type { Server } from "node:http";

// Sixteen hex digits, repeated to make a 64-character value.
const SECRET_REPEATS = 4;

// A synthetic 64-character secret. The real value is 32 random bytes per run.
export const secret = "0123456789abcdef".repeat(SECRET_REPEATS);
export const rotated = "fedcba9876543210".repeat(SECRET_REPEATS);
export const instanceId = "a1b2c3d4e5f6g7h8";
export const stateBody = {
  instance: null,
  runId: "unit-run-1",
  schemaVersion: 1,
};

export interface Recorded {
  readonly method: string;
  readonly url: string;
  readonly secretHeader: string | undefined;
  readonly contentType: string | undefined;
  readonly body: string;
}

export interface Reply {
  readonly status: number;
  readonly body?: unknown;
  readonly destroy?: boolean;
}

function headerValue(
  value: string | readonly string[] | undefined,
): string | undefined {
  return typeof value === "string" ? value : undefined;
}

// A real loopback HTTP server stands in for the backend. It records each request
// and answers with a scripted reply, so the client's wire behaviour is observed.
export async function withStandIn(
  reply: (request: Recorded) => Reply,
  run: (origin: string, requests: readonly Recorded[]) => Promise<void>,
): Promise<void> {
  const requests: Recorded[] = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      const recorded: Recorded = {
        body: Buffer.concat(chunks).toString("utf8"),
        contentType: headerValue(request.headers["content-type"]),
        method: request.method ?? "",
        secretHeader: headerValue(request.headers["x-bnest-testing"]),
        url: request.url ?? "",
      };
      requests.push(recorded);

      const outcome = reply(recorded);
      if (outcome.destroy === true) {
        request.socket.destroy();
        return;
      }
      response.writeHead(outcome.status, {
        "content-type": "application/json",
      });
      if (outcome.body === undefined) {
        response.end();
      } else {
        response.end(JSON.stringify(outcome.body));
      }
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the stand-in is not listening on a TCP port");
  }
  const { port } = address;

  try {
    await run(`http://127.0.0.1:${port}`, requests);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }
}

// Resolves to the rejection reason, or to undefined when the promise resolves.
export async function errorOf(
  promise: Readonly<Promise<unknown>>,
): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}
