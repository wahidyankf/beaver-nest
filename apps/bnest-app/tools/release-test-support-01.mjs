import {
  readFileSync,
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { asText } from "./release-test-values.mjs";
import assert from "node:assert/strict";

export const revision = "0123456789abcdef0123456789abcdef01234567";

// The launchd slot and Caddy code moved to launchd.mjs; the orchestrator
// assertions that follow the code read both files together.
export const releaseModules = [
  "release.mjs",
  "release-artifacts.mjs",
  "release-assertions.mjs",
  "release-build.mjs",
  "release-config.mjs",
  "release-cutover.mjs",
  "release-errors.mjs",
  "release-execute.mjs",
  "release-gates.mjs",
  "release-host.mjs",
  "release-json.mjs",
  "release-lock.mjs",
  "release-manifest.mjs",
  "release-preflight.mjs",
  "release-resource-monitor.mjs",
  "release-retention.mjs",
  "release-slots.mjs",
];

/**
 * @param {string[]} names
 * @returns {string}
 */
export function toolSource(...names) {
  return names
    .map((name) => readFileSync(new URL(name, import.meta.url), "utf8"))
    .join("\n");
}

// IFF layout: a chunk is a four-byte id and a four-byte big-endian length,
// then its data padded to a four-byte boundary. The FOR1 form header holds
// the tag, the form length and the BEAM type tag.
const wordBytes = 4;
const chunkHeaderBytes = 8;
const formHeaderBytes = 12;
// A zlib stream with the default window starts with the byte 0x78.
const zlibHeaderByte = 0x78;

/**
 * The padding that brings data of the given length to a word boundary.
 * @param {number} length
 * @returns {number}
 */
function wordPadding(length) {
  return (wordBytes - (length % wordBytes)) % wordBytes;
}

// Synthetic BEAM files: the IFF form the audit reads (FOR1 and BEAM, an AtU8
// atom table, and an optional zlib-compressed LitT literal table). They carry
// no compiled code, so the audit tests need no Erlang or Elixir toolchain.
/**
 * @param {string} id
 * @param {Buffer} data
 * @returns {Buffer}
 */
export function beamChunk(id, data) {
  const header = Buffer.alloc(chunkHeaderBytes);
  header.write(id, 0, "latin1");
  header.writeUInt32BE(data.length, wordBytes);
  return Buffer.concat([header, data, Buffer.alloc(wordPadding(data.length))]);
}

// Older OTP releases zlib-compress the literal table behind a size word; newer
// ones keep it plain, as the real test-build router shows.
/**
 * @param {string} literals
 * @param {boolean} compressed
 * @returns {Buffer}
 */
export function literalChunkData(literals, compressed) {
  if (!compressed) {
    return Buffer.from(literals, "utf8");
  }
  const size = Buffer.alloc(wordBytes);
  size.writeUInt32BE(Buffer.byteLength(literals));
  return Buffer.concat([size, deflateSync(literals)]);
}

/**
 * @param {{ atoms?: string[], literals?: string, compressed?: boolean }} options
 * @returns {Buffer}
 */
export function syntheticBeam({ atoms = [], literals, compressed = true }) {
  const names = atoms.map((atom) => Buffer.from(atom, "utf8"));
  const count = Buffer.alloc(wordBytes);
  count.writeUInt32BE(names.length);
  const chunks = [
    beamChunk(
      "AtU8",
      Buffer.concat([
        count,
        ...names.flatMap((name) => [Buffer.from([name.length]), name]),
      ]),
    ),
  ];
  if (literals !== undefined) {
    chunks.push(beamChunk("LitT", literalChunkData(literals, compressed)));
  }
  const body = Buffer.concat([Buffer.from("BEAM", "latin1"), ...chunks]);
  const length = Buffer.alloc(wordBytes);
  length.writeUInt32BE(body.length);
  return Buffer.concat([Buffer.from("FOR1", "latin1"), length, body]);
}

export const cleanRouter = syntheticBeam({
  atoms: ["Elixir.BnestAppWeb.Router", "Elixir.BnestAppWeb.Endpoint"],
  literals: "/health/ready",
});

/**
 * @param {string} root
 * @param {{ router?: Buffer | null, beams?: Record<string, Buffer> }} [options]
 * @returns {string}
 */
export function syntheticRelease(
  root,
  { router = cleanRouter, beams = {} } = {},
) {
  const ebin = path.join(root, "lib", "bnest_app-0.1.0", "ebin");
  mkdirSync(ebin, { recursive: true });
  /** @type {Record<string, Buffer>} */
  const files = {
    "Elixir.BnestApp.Storage.beam": syntheticBeam({
      atoms: ["Elixir.BnestApp.Storage"],
    }),
    ...beams,
  };
  if (router !== null) {
    files["Elixir.BnestAppWeb.Router.beam"] = router;
  }
  for (const [name, bytes] of Object.entries(files)) {
    writeFileSync(path.join(ebin, name), bytes);
  }
  return root;
}

/**
 * @template T The value the run returns.
 * @param {(root: string) => T} run
 * @param {{ router?: Buffer | null, beams?: Record<string, Buffer> }} [options]
 * @returns {T}
 */
export function withTempRelease(run, options) {
  const parent = mkdtempSync(path.join(tmpdir(), "bnest-artifact-audit-"));
  try {
    return run(syntheticRelease(path.join(parent, "release"), options));
  } finally {
    rmSync(parent, { force: true, recursive: true });
  }
}

export function loadArtifactAudit() {
  return import("./release-artifact-audit.mjs");
}

// A compiled stub module named like a test-only module. It was built from a synthetic source name and
// stripped of debug info, docs, and compile info. The audit reads only its name and BEAM header.
export const realTestBeam = fileURLToPath(
  new URL(
    "fixtures/release-artifact-audit/Elixir.BnestApp.Test.Contracts.beam",
    import.meta.url,
  ),
);

// The raw file plus every zlib stream found inside a chunk, so a path hidden in a
// compressed chunk (Dbgi or Docs in OTP builds) is checked as well.
/**
 * @param {Buffer} bytes
 * @returns {Buffer[]}
 */
export function beamScanBuffers(bytes) {
  const buffers = [bytes];
  let offset = formHeaderBytes;
  while (offset + chunkHeaderBytes <= bytes.length) {
    const size = bytes.readUInt32BE(offset + wordBytes);
    const dataStart = offset + chunkHeaderBytes;
    const data = bytes.subarray(dataStart, dataStart + size);
    buffers.push(data);
    for (let index = 0; index < data.length; index += 1) {
      if (data[index] !== zlibHeaderByte) {
        continue;
      }
      try {
        buffers.push(inflateSync(data.subarray(index)));
      } catch {
        // Not a zlib stream at this offset.
      }
    }
    offset += chunkHeaderBytes + size + wordPadding(size);
  }
  return buffers;
}

export function loadRelease() {
  return import("./release.mjs");
}

/**
 * A finished command with the given output, in the shape spawnSync returns.
 * @param {string} stdout
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function spawnResult(stdout) {
  return {
    output: [null, stdout, ""],
    pid: 0,
    signal: null,
    status: 0,
    stderr: "",
    stdout,
  };
}

/**
 * The build's git worktree removal deletes its directory; every other command
 * reports success with no output.
 * @param {string} command
 * @param {string[]} commandArguments
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function artifactBuildRun(command, commandArguments) {
  if (
    command === "git" &&
    commandArguments[0] === "worktree" &&
    commandArguments[1] === "remove"
  ) {
    rmSync(asText(commandArguments.at(-1)), {
      force: true,
      recursive: true,
    });
  }
  return spawnResult("");
}

/**
 * The only deployment command the build makes reports the revision.
 * @param {string} command
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function artifactBuildDeployment(command) {
  assert.equal(command, "release:build");
  return spawnResult(`${revision}\n`);
}

// Runs the real `build` method. Git, the deployment tool, the capacity check and the logs are replaced,
// so only the artifact audit and the manifest write run for real.
/**
 * @param {string} deploymentRoot
 * @returns {Promise<import("./release-host.mjs").MachineHost>}
 */
export async function buildHostFor(deploymentRoot) {
  const { MachineHost } = await loadRelease();
  const host = new MachineHost({
    BNEST_DEPLOY_ROOT: deploymentRoot,
    BNEST_PRODUCTION_ORIGIN: "https://service.example",
    HIPPO_BIN: "unused-hippo",
  });
  host.assertReleaseSource = (expectedRevision) => asText(expectedRevision);
  host.assertCapacity = () => {
    // The capacity double always has room.
  };
  host.run = artifactBuildRun;
  host.deployment = artifactBuildDeployment;
  return host;
}
