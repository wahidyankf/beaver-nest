// Audits a built production release for test-only code (ADR 001 section 7).
// Pure Node: it reads the BEAM chunks directly, so no Erlang or Elixir tool runs.
//
// Usage: node tools/release-artifact-audit.mjs <release-directory>
// Exit codes: 0 passed, 1 violations found, 2 bad usage.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import nodePath from "node:path";
import { inflateSync } from "node:zlib";
import { messageOf } from "./release-errors.mjs";

// Every module whose name starts with one of these is test-only. The first
// prefix covers BnestApp.TestInstance* and BnestApp.Test*.
const testingModulePrefixes = [
  "Elixir.BnestApp.Test",
  "Elixir.BnestAppWeb.TestingControl",
];
const routerBeam = "Elixir.BnestAppWeb.Router.beam";
// The router must name neither the testing path nor a testing module. The raw
// bytes are searched, and so is the literal table when it is zlib-compressed.
const routerNeedles = ["__bnest_testing", ...testingModulePrefixes];

export class ReleaseArtifactAuditError extends Error {
  /**
   * @param {string[]} violations
   */
  constructor(violations) {
    super(
      [
        "Release artifact audit failed:",
        ...violations.map((violation) => `- ${violation}`),
      ].join("\n"),
    );
    this.name = "ReleaseArtifactAuditError";
    this.violations = violations;
  }
}

// A plain (uncompressed) table fails to inflate. The raw scan of the whole file
// already searches those bytes, so the failure only means "nothing extra here".
/**
 * @param {Buffer} table
 * @returns {Buffer}
 */
function inflatedLiteralTable(table) {
  try {
    return inflateSync(table);
  } catch {
    return Buffer.alloc(0);
  }
}

// A BEAM file is an IFF form: "FOR1", a size, "BEAM", then chunks, each with
// an id, a size and padding to 4 bytes. Returns the inflated literal table
// when LitT is zlib-compressed (older OTP), or an empty buffer otherwise.
// Each tag ("FOR1", "BEAM", a chunk id) and each size field is 4 bytes wide.
const fieldBytes = 4;
// "FOR1", the form size, and "BEAM": three fields.
const formHeaderBytes = 12;
// A chunk id and its size: two fields.
const chunkHeaderBytes = 8;

/**
 * @param {Buffer} bytes
 * @returns {Buffer}
 */
function compressedLiterals(bytes) {
  if (
    bytes.length < formHeaderBytes ||
    bytes.toString("latin1", 0, fieldBytes) !== "FOR1" ||
    bytes.toString("latin1", chunkHeaderBytes, formHeaderBytes) !== "BEAM"
  ) {
    throw new Error("missing FOR1/BEAM header");
  }

  let offset = formHeaderBytes;
  while (offset < bytes.length) {
    if (offset + chunkHeaderBytes > bytes.length) {
      throw new Error("truncated chunk header");
    }
    const id = bytes.toString("latin1", offset, offset + fieldBytes);
    const size = bytes.readUInt32BE(offset + fieldBytes);
    const start = offset + chunkHeaderBytes;
    if (start + size > bytes.length) {
      throw new Error("truncated chunk");
    }
    if (id === "LitT") {
      // LitT opens with the size of the uncompressed table.
      return inflatedLiteralTable(
        bytes.subarray(start + fieldBytes, start + size),
      );
    }
    offset = start + size + ((fieldBytes - (size % fieldBytes)) % fieldBytes);
  }
  return Buffer.alloc(0);
}

/**
 * @param {string} path
 * @returns {boolean}
 */
function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {string} label
 * @param {Buffer} bytes
 * @returns {string[]}
 */
function routerViolations(label, bytes) {
  /** @type {Buffer} */
  let literals;
  try {
    literals = compressedLiterals(bytes);
  } catch (error) {
    return [`${label}: unreadable BEAM file (${String(messageOf(error))})`];
  }
  return routerNeedles
    .filter((needle) => bytes.includes(needle) || literals.includes(needle))
    .map((needle) => `${label}: names ${needle}`);
}

// The walk cannot see through a symbolic link, so a link named `ebin` or one
// that leads to a directory is a violation, not a silent skip.
/**
 * @param {string} root
 * @param {string} directory
 * @param {string[]} found
 * @param {string[]} violations
 */
function findEbins(root, directory, found, violations) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).toSorted(
    (left, right) => left.name.localeCompare(right.name),
  )) {
    const path = nodePath.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      if (entry.name === "ebin" || isDirectory(path)) {
        violations.push(
          `${nodePath.relative(root, path)}: symbolic link in the release`,
        );
      }
      continue;
    }
    if (entry.name === "ebin") {
      if (entry.isDirectory()) {
        found.push(path);
      }
      continue;
    }
    if (entry.isDirectory()) {
      findEbins(root, path, found, violations);
    }
  }
}

/**
 * @param {string} root
 * @returns {{ ebins: number, beams: number }}
 */
function auditTree(root) {
  if (!existsSync(root)) {
    throw new ReleaseArtifactAuditError([`${root} does not exist`]);
  }

  /** @type {string[]} */
  const violations = [];
  /** @type {string[]} */
  const ebins = [];
  findEbins(root, root, ebins, violations);
  if (ebins.length === 0) {
    violations.push("no ebin directory under the release");
  }

  let beams = 0;
  let routerFound = false;
  for (const ebin of ebins) {
    for (const name of readdirSync(ebin).toSorted()) {
      if (!name.endsWith(".beam")) {
        continue;
      }
      beams += 1;
      const label = nodePath.relative(root, nodePath.join(ebin, name));
      if (testingModulePrefixes.some((prefix) => name.startsWith(prefix))) {
        violations.push(`${label}: test-only module`);
      }
      if (name === routerBeam) {
        routerFound = true;
        violations.push(
          ...routerViolations(label, readFileSync(nodePath.join(ebin, name))),
        );
      }
    }
  }
  if (ebins.length > 0 && !routerFound) {
    violations.push(`${routerBeam} is missing from the release`);
  }

  if (violations.length > 0) {
    throw new ReleaseArtifactAuditError(violations);
  }
  return { beams, ebins: ebins.length };
}

// Returns { ebins, beams } when the release is clean. Throws
// ReleaseArtifactAuditError listing every violation otherwise.
/**
 * @param {string} releaseDirectory
 * @returns {{ ebins: number, beams: number }}
 */
export function auditReleaseArtifact(releaseDirectory) {
  try {
    return auditTree(nodePath.resolve(releaseDirectory));
  } catch (error) {
    if (error instanceof ReleaseArtifactAuditError) {
      throw error;
    }
    throw new ReleaseArtifactAuditError([
      `release cannot be read: ${String(messageOf(error))}`,
    ]);
  }
}

// Exit status for a call without exactly one release directory.
const usageExitCode = 2;
// The process.argv array holds node and the script before the command arguments.
const firstCommandArgument = 2;

/**
 * @param {string[]} argv
 * @returns {number}
 */
function main(argv) {
  if (argv.length !== 1) {
    process.stderr.write(
      "usage: node tools/release-artifact-audit.mjs <release-directory>\n",
    );
    return usageExitCode;
  }
  try {
    const summary = auditReleaseArtifact(argv[0] ?? "");
    process.stdout.write(
      `artifact audit passed: ${summary.beams} beams in ${summary.ebins} ebin directories\n`,
    );
    return 0;
  } catch (error) {
    if (!(error instanceof ReleaseArtifactAuditError)) {
      throw error;
    }
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
}

if (import.meta.filename === nodePath.resolve(process.argv[1] ?? "")) {
  process.exitCode = main(process.argv.slice(firstCommandArgument));
}
