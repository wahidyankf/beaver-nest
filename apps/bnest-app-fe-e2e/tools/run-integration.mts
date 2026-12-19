import { spawnSync } from "node:child_process";
import { format } from "node:util";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { findFiles } from "./behaviour-compliance.mts";

// Runs the app-fe scenarios that tests/integration binds at the integration level. The selection reads each
// `@scenario <feature>: <name>` line as RHINO does, so the run covers exactly the rows the level declares, through
// the same Playwright steps as the E2E run, with BNEST_E2E_LAYER=integration (no reverse proxy, loopback only).

const repositoryRoot = path.resolve(import.meta.dirname, "../../..");
const bindingRoot = path.resolve(import.meta.dirname, "../tests/integration");
const corpusPrefix = "specs/apps/bnest/app-fe/behaviours/";
const referencePattern =
  /@scenario\s+(?<feature>\S+?\.feature(?:\.md)?):(?<name>.*)$/u;
// The node binary and this script come first in process.argv, before the arguments that are passed on.
const FORWARDED_ARGUMENTS_START = 2;

interface Reference {
  readonly feature: string;
  readonly name: string;
}

function referencesIn(source: string): Reference[] {
  return source.split("\n").flatMap((line) => {
    const groups = referencePattern.exec(line)?.groups;
    if (groups === undefined) {
      return [];
    }
    return [
      { feature: groups["feature"] ?? "", name: (groups["name"] ?? "").trim() },
    ];
  });
}

async function problemWith(reference: Reference): Promise<string | undefined> {
  if (!reference.feature.startsWith(corpusPrefix)) {
    return `${reference.feature}: not a feature of ${corpusPrefix}`;
  }
  const source = await readFile(
    path.join(repositoryRoot, reference.feature),
    "utf8",
  );
  const declared = source
    .split("\n")
    .map((line) => line.trim())
    .some(
      (line) =>
        line === `Scenario: ${reference.name}` ||
        line === `Scenario Outline: ${reference.name}`,
    );
  return declared
    ? undefined
    : `${reference.feature}: no scenario named "${reference.name}"`;
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

async function main(): Promise<void> {
  const bindingFiles = await findFiles(bindingRoot, (fileName) =>
    fileName.endsWith(".ts"),
  );
  const referenceLists = await Promise.all(
    bindingFiles.map(async (file) =>
      referencesIn(await readFile(file, "utf8")),
    ),
  );
  const references = referenceLists.flat();

  if (references.length === 0) {
    throw new Error(
      `No integration binding was found below '${bindingRoot}'; the integration run would select nothing.`,
    );
  }

  const outcomes = await Promise.all(
    references.map(async (reference) => problemWith(reference)),
  );
  const problems = outcomes.filter(
    (problem): problem is string => problem !== undefined,
  );
  if (problems.length > 0) {
    throw new Error(problems.join("\n"));
  }

  const names = [...new Set(references.map((reference) => reference.name))];
  // One desktop project: the tablet and mobile projects re-run the same steps under touch and tablet emulation, which
  // the E2E layer owns. Without this, a run selects the scenarios of every project.
  const result = spawnSync(
    "node",
    [
      path.resolve(import.meta.dirname, "run-e2e.mts"),
      "--project",
      "chromium",
      "--grep",
      names.map((name) => escapeRegExp(name)).join("|"),
      ...process.argv.slice(FORWARDED_ARGUMENTS_START),
    ],
    {
      cwd: repositoryRoot,
      env: { ...process.env, BNEST_E2E_LAYER: "integration" },
      stdio: "inherit",
    },
  );

  if (result.error) {
    throw result.error;
  }
  process.exitCode = result.status ?? 1;
  process.stderr.write(
    `integration: ${names.length} bound scenario(s) from ${references.length} reference(s)\n`,
  );
}

try {
  await main();
} catch (error: unknown) {
  process.stderr.write(
    `${format(error instanceof Error ? error.message : error)}\n`,
  );
  process.exitCode = 1;
}
