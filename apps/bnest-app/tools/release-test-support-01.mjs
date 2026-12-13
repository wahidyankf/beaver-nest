import {
  readFileSync,
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { join } from "node:path";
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
    .map((name) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8"))
    .join("\n");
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
  const header = Buffer.alloc(8);
  header.write(id, 0, "latin1");
  header.writeUInt32BE(data.length, 4);
  return Buffer.concat([
    header,
    data,
    Buffer.alloc((4 - (data.length % 4)) % 4),
  ]);
}

// Older OTP releases zlib-compress the literal table behind a size word; newer
// ones keep it plain, as the real test-build router shows.
/**
 * @param {string} literals
 * @param {boolean} compressed
 * @returns {Buffer}
 */
export function literalChunkData(literals, compressed) {
  if (!compressed) return Buffer.from(literals, "utf8");
  const size = Buffer.alloc(4);
  size.writeUInt32BE(Buffer.byteLength(literals));
  return Buffer.concat([size, deflateSync(literals)]);
}

/**
 * @param {{ atoms?: string[], literals?: string, compressed?: boolean }} options
 * @returns {Buffer}
 */
export function syntheticBeam({ atoms = [], literals, compressed = true }) {
  const names = atoms.map((atom) => Buffer.from(atom, "utf8"));
  const count = Buffer.alloc(4);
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
  if (literals !== undefined)
    chunks.push(beamChunk("LitT", literalChunkData(literals, compressed)));
  const body = Buffer.concat([Buffer.from("BEAM", "latin1"), ...chunks]);
  const length = Buffer.alloc(4);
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
  const ebin = join(root, "lib", "bnest_app-0.1.0", "ebin");
  mkdirSync(ebin, { recursive: true });
  /** @type {Record<string, Buffer>} */
  const files = {
    "Elixir.BnestApp.Storage.beam": syntheticBeam({
      atoms: ["Elixir.BnestApp.Storage"],
    }),
    ...beams,
  };
  if (router !== null) files["Elixir.BnestAppWeb.Router.beam"] = router;
  for (const [name, bytes] of Object.entries(files))
    writeFileSync(join(ebin, name), bytes);
  return root;
}

/**
 * @template T
 * @param {(root: string) => T} run
 * @param {{ router?: Buffer | null, beams?: Record<string, Buffer> }} [options]
 * @returns {T}
 */
export function withTempRelease(run, options) {
  const parent = mkdtempSync(join(tmpdir(), "bnest-artifact-audit-"));
  try {
    return run(syntheticRelease(join(parent, "release"), options));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

export function loadArtifactAudit() {
  return import("./release-artifact-audit.mjs");
}

// A compiled stub module named like a test-only module. It was built from a synthetic source name and
// stripped of debug info, docs, and compile info. The audit reads only its name and BEAM header.
export const realTestBeam = fileURLToPath(
  new URL(
    "./fixtures/release-artifact-audit/Elixir.BnestApp.Test.Contracts.beam",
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
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const size = bytes.readUInt32BE(offset + 4);
    const data = bytes.subarray(offset + 8, offset + 8 + size);
    buffers.push(data);
    for (let index = 0; index < data.length; index += 1) {
      if (data[index] !== 0x78) continue;
      try {
        buffers.push(inflateSync(data.subarray(index)));
      } catch {
        // Not a zlib stream at this offset.
      }
    }
    offset += 8 + size + ((4 - (size % 4)) % 4);
  }
  return buffers;
}

export function loadRelease() {
  return import("./release.mjs");
}

// Runs the real `build` method. Git, the deployment tool, the capacity check and the logs are replaced,
// so only the artifact audit and the manifest write run for real.
/**
 * @param {string} deploymentRoot
 */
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
      recursive: true,
      force: true,
    });
  }
  return (
    /** @type {import("node:child_process").SpawnSyncReturns<string>} */
    ({
      stdout: "",
      stderr: "",
      status: 0,
    })
  );
}

/**
 * The only deployment command the build makes reports the revision.
 * @param {string} command
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function artifactBuildDeployment(command) {
  assert.equal(command, "release:build");
  return (
    /** @type {import("node:child_process").SpawnSyncReturns<string>} */
    ({
      stdout: `${revision}\n`,
    })
  );
}

/**
 * @param {string} deploymentRoot
 */
export async function buildHostFor(deploymentRoot) {
  const { MachineHost } = await loadRelease();
  return new (class ArtifactBuildHost extends MachineHost {
    constructor() {
      super({
        BNEST_DEPLOY_ROOT: deploymentRoot,
        BNEST_PRODUCTION_ORIGIN: "https://service.example",
        HIPPO_BIN: "unused-hippo",
      });
    }

    /**
     * @override
     * @param {string} [expectedRevision]
     * @returns {string}
     */
    assertReleaseSource(expectedRevision) {
      return asText(expectedRevision);
    }

    /** @override */
    assertCapacity() {}

    /**
     * @override
     * @param {string} command
     * @param {string[]} commandArguments
     * @returns {import("node:child_process").SpawnSyncReturns<string>}
     */
    run(command, commandArguments) {
      return artifactBuildRun(command, commandArguments);
    }

    /**
     * @override
     * @param {string} command
     * @returns {import("node:child_process").SpawnSyncReturns<string>}
     */
    deployment(command) {
      return artifactBuildDeployment(command);
    }
  })();
}
