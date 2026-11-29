import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// The integration suite must never leave the machine. These tests prove that test:integration runs its
// suite through the denial wrapper, and that the wrapper denies the network while loopback still works.
// The probe is a harmless node command, so the wrapper can be tested without the full browser run.

const projectFile = new URL("../../project.json", import.meta.url);
const wrapperFile = new URL(
  "../../tools/run-integration-denied.sh",
  import.meta.url,
);
const repositoryRoot = new URL("../../../../", import.meta.url);

// Starts a loopback server, then tries a connection to the loopback server and to the given host and port.
// It prints one JSON line with the two outcomes, so the test reads the result from stdout.
const probeScript = `
const net = require("node:net");
const [host, port] = process.argv.slice(1);
function attempt(address, target) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: address, port: target, timeout: 3000 });
    socket.once("connect", () => { socket.destroy(); resolve("connected"); });
    socket.once("error", (error) => resolve("error:" + error.code));
    socket.once("timeout", () => { socket.destroy(); resolve("timeout"); });
  });
}
const server = net.createServer();
server.listen(0, "127.0.0.1", async () => {
  const loopback = await attempt("127.0.0.1", server.address().port);
  server.close();
  const external = await attempt(host, Number(port));
  console.log(JSON.stringify({ loopback, external }));
});
`;

// The first non-loopback IPv4 address of this host. The probe connects there, outside the namespace.
function hostAddress(): string {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      const { family, internal } = address;
      if (family === "IPv4" && !internal) return address.address;
    }
  }
  throw new Error("no non-loopback IPv4 address to probe");
}

// A listener on every interface. Reachable from the host, unreachable inside a network namespace.
async function openListener(): Promise<{ server: Server; port: number }> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, "0.0.0.0", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("the probe listener has no port");
  }
  return { server, port: address.port };
}

function runProbe(
  command: string,
  args: string[],
): { loopback: string; external: string } {
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(
    result.error,
    undefined,
    `probe did not start: ${result.error?.message}`,
  );
  assert.equal(
    result.status,
    0,
    `probe exited ${result.status}: ${result.stderr}${result.stdout}`,
  );
  return JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "{}");
}

test("test:integration runs the integration suite through the denial wrapper", () => {
  const project = JSON.parse(readFileSync(projectFile, "utf8")) as {
    targets: Record<string, { command: string; dependsOn?: unknown[] }>;
  };
  const target = project.targets["test:integration"];
  assert.ok(target, "project.json has no test:integration target");

  assert.match(
    target.command,
    /^BNEST_E2E_PORT=\$\{BNEST_E2E_PORT:-4010\} \.\/hippo run --class ephemeral --resource-tier standard --disk-path \. --lease-port \$\{BNEST_E2E_PORT:-4010\} --lease-owner fe-integration --lease-min 4010 --lease-max 4019 -- /u,
  );
  assert.match(
    target.command,
    / -- apps\/bnest-app-fe-e2e\/tools\/run-integration-denied\.sh$/u,
    "test:integration must run the denial wrapper, not the suite directly",
  );
  assert.deepEqual(target.dependsOn, [
    "test:behaviour:verify",
    { projects: ["bnest-app"], target: "assets:build" },
  ]);
});

test("the denial wrapper is an executable script beside run-integration.mts", () => {
  assert.ok(
    (statSync(wrapperFile).mode & 0o111) !== 0,
    "the wrapper is not executable",
  );
});

test("under the wrapper a non-loopback connection fails while loopback still works", async () => {
  const { server, port } = await openListener();
  try {
    const address = hostAddress();
    const probeArgs = ["-e", probeScript, address, String(port)];

    // Control: outside the wrapper the probe listener is reachable, so a failure below means denial.
    const open = runProbe(process.execPath, probeArgs);
    assert.equal(open.loopback, "connected", "loopback must work on the host");
    assert.equal(
      open.external,
      "connected",
      "the probe listener must be reachable on the host",
    );

    const denied = runProbe(new URL(wrapperFile).pathname, [
      process.execPath,
      ...probeArgs,
    ]);
    assert.equal(
      denied.loopback,
      "connected",
      "loopback must still work under the wrapper",
    );
    assert.notEqual(
      denied.external,
      "connected",
      "a non-loopback connection must fail under the wrapper",
    );
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }
});

// Without a working bwrap the wrapper must refuse the run: it prints DENIAL-UNAVAILABLE and never runs the command.
function directoryWithTools(names: string[], fakeBwrap?: string): string {
  const directory = mkdtempSync(join(tmpdir(), "bnest-denial-path-"));
  for (const name of names) {
    const target = ["/usr/bin", "/bin"]
      .map((dir) => join(dir, name))
      .find((path) => existsSync(path));
    assert.ok(target, `${name} is needed to run the denial wrapper`);
    symlinkSync(target, join(directory, name));
  }
  if (fakeBwrap !== undefined) {
    writeFileSync(join(directory, "bwrap"), fakeBwrap, { mode: 0o755 });
  }
  return directory;
}

function assertRefusedWithoutDenial(directory: string): void {
  const marker = join(directory, "command-ran");
  const result = spawnSync(
    "/bin/bash",
    [new URL(wrapperFile).pathname, "/bin/sh", "-c", ': > "$0"', marker],
    { encoding: "utf8", env: { PATH: directory }, timeout: 30_000 },
  );
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, /DENIAL-UNAVAILABLE/u);
  assert.match(result.stderr, /bwrap/u);
  assert.equal(
    existsSync(marker),
    false,
    "the command must not run without denial",
  );
}

test("the denial wrapper refuses to run when bwrap is not on PATH", () => {
  const directory = directoryWithTools(["dirname"]);
  try {
    assertRefusedWithoutDenial(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the denial wrapper refuses to run when the bwrap probe is refused", () => {
  const directory = directoryWithTools(["dirname"], "#!/bin/sh\nexit 1\n");
  try {
    assertRefusedWithoutDenial(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
