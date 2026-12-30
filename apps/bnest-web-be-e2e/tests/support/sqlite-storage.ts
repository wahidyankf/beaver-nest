import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestInfo } from "@playwright/test";
import { sqliteRunRoot } from "./live-sqlite";
import { withoutControlSecret } from "../../../../libs/ts-test-support/src/e2e/secondary-environment.mts";
import {
  parseJsonRecord,
  recordAt,
  rowsAt,
} from "../../../../libs/ts-test-support/src/e2e/json-object.mts";

// The parts of a spawnSync result read here. spawnSync leaves stdout and stderr undefined when the command cannot
// start, which its declared return type omits.
interface SpawnedText {
  status: number | null;
  stderr?: string;
  stdout?: string;
}

// The hex characters of a digest kept in a run label.
const DIGEST_LABEL_LENGTH = 12;

// Every scenario that drives `mix bnest.storage.migrate` headlessly gets its
// own scratch flat root, pointer file, and HOME directory so it never shares
// mutable storage state with other scenarios or with the live E2E webServer
// (which has its own fixed, shared pointer for the admin-UI scenarios). This
// mirrors the isolation the Elixir integration tests already use.
export interface StorageScenario {
  readonly flatRoot: string;
  readonly pointerPath: string;
  readonly homeDirectory: string;
  readonly runId: string;
}

const repositoryRoot = process.cwd();
const appDirectory = path.join(repositoryRoot, "apps/bnest-web");
let discoveredMixHome = "";

export function isolatedStorageScenario(
  testInfo: TestInfo,
  label: string,
): StorageScenario {
  const digest = createHash("sha256")
    .update(
      `${testInfo.project.name}:${testInfo.file}:${testInfo.title}:${label}`,
    )
    .digest("hex")
    .slice(0, DIGEST_LABEL_LENGTH);
  const base = path.join(os.tmpdir(), `bnest-e2e-storage-${digest}`);
  rmSync(base, { force: true, recursive: true });
  mkdirSync(path.join(base, "flat"), { recursive: true });
  mkdirSync(path.join(base, "pointer"), { recursive: true });
  mkdirSync(path.join(base, "home"), { recursive: true });
  return {
    flatRoot: path.join(base, "flat"),
    homeDirectory: path.join(base, "home"),
    pointerPath: path.join(base, "pointer", "storage.json"),
    runId: digest,
  };
}

export function cleanupStorageScenario(scenario: StorageScenario): void {
  rmSync(path.dirname(path.dirname(scenario.pointerPath)), {
    force: true,
    recursive: true,
  });
}

export function defaultPointerPath(scenario: StorageScenario): string {
  return path.join(scenario.homeDirectory, ".config/bnest/storage.json");
}

export function defaultDatabaseDirectory(scenario: StorageScenario): string {
  return path.join(
    scenario.homeDirectory,
    "bnest/data/test/runs",
    scenario.runId,
  );
}

interface MigrateResult {
  status: number;
  stdout: string;
  stderr: string;
}

export interface StorageMigrationEvidence {
  items: [
    relativePath: string,
    sourceChecksum: unknown,
    targetChecksum: unknown,
    outcome: unknown,
  ][];
  record: Record<string, unknown>;
}

function resolveMixHome(): string {
  if (discoveredMixHome !== "") {
    return discoveredMixHome;
  }

  const result = spawnSync(
    "elixir",
    ["-e", "Mix.start(); IO.write(Mix.Utils.mix_home())"],
    {
      cwd: os.tmpdir(),
      encoding: "utf8",
      env: withoutControlSecret(process.env),
    },
  );
  if (result.error) {
    throw result.error;
  }
  const resolved = result.stdout.trim();
  if (result.status !== 0 || resolved === "") {
    throw new Error(`failed to resolve Mix home: ${result.stderr}`);
  }
  discoveredMixHome = resolved;
  return discoveredMixHome;
}

export function runStorageCommand(
  scenario: StorageScenario,
  command: string,
  args: readonly string[],
  { useDefaultPointer = false }: Readonly<{ useDefaultPointer?: boolean }> = {},
): MigrateResult {
  const realHome = os.homedir();
  // A storage CLI process never calls the control routes, so it starts without the test-control secret.
  const env: NodeJS.ProcessEnv = {
    ...withoutControlSecret(process.env),
    ASDF_DATA_DIR: process.env["ASDF_DATA_DIR"] ?? path.join(realHome, ".asdf"),
    ASDF_DIR: process.env["ASDF_DIR"] ?? path.join(realHome, ".asdf"),
    BNEST_TEST_RUN_ID: scenario.runId,
    HOME: scenario.homeDirectory,
    MIX_ENV: "test",
    MIX_HOME: process.env["MIX_HOME"] ?? resolveMixHome(),
  };
  delete env["BNEST_STORAGE_CONFIG"];
  delete env["BNEST_TEST_DEFAULT_POINTER"];
  // The test configuration lets production's `~/.config/bnest` pointer location apply only
  // because HOME is this scenario's scratch directory under the temporary directory.
  if (useDefaultPointer) {
    env["BNEST_TEST_DEFAULT_POINTER"] = "1";
  } else {
    env["BNEST_STORAGE_CONFIG"] = scenario.pointerPath;
  }

  const result: SpawnedText = spawnSync("mix", [command, ...args], {
    cwd: appDirectory,
    encoding: "utf8",
    env,
  });
  return {
    status: result.status ?? 1,
    stderr: result.stderr ?? "",
    stdout: result.stdout ?? "",
  };
}

// By default the isolated pointer path is used (BNEST_STORAGE_CONFIG set).
// Pass useDefaultPointer to exercise Location.default_directory() instead,
// scoped safely under scenario.homeDirectory via a HOME override so the
// real ~/.config/bnest on the developer/CI machine is never touched.
export function runStorageMigrate(
  scenario: StorageScenario,
  args: readonly string[],
  { useDefaultPointer = false }: Readonly<{ useDefaultPointer?: boolean }> = {},
): MigrateResult {
  const result = runStorageCommand(
    scenario,
    "bnest.storage.migrate",
    ["--root", scenario.flatRoot, ...args],
    { useDefaultPointer },
  );
  return result;
}

export function inspectStorageMigration(
  scenario: StorageScenario,
): StorageMigrationEvidence {
  const marker = "BNEST_E2E_STORAGE_EVIDENCE=";
  const expression = `
    alias BnestApp.Storage.Adapters.{SqliteCoordinator, SqliteRecordBackend}
    alias BnestApp.SqliteRepo
    :ok = SqliteCoordinator.ensure_started!()
    items = SqliteRepo.query!("SELECT source_relative_path, source_sha256, target_sha256, outcome FROM bnest_migration_items ORDER BY rowid").rows
    {:ok, record} = SqliteRecordBackend.read(SqliteRecordBackend.new(SqliteRepo), :theme, "user-fixture-001")
    IO.puts("${marker}" <> Jason.encode!(%{items: items, record: record}))
  `;
  const result = runStorageCommand(scenario, "run", ["-e", expression]);
  if (result.status !== 0) {
    throw new Error(`storage evidence read failed: ${result.stderr}`);
  }

  const encoded = result.stdout
    .split("\n")
    .find((line) => line.startsWith(marker))
    ?.slice(marker.length);
  if (encoded === undefined || encoded === "") {
    throw new Error("storage evidence marker was absent");
  }

  const what = "the storage migration evidence";
  const evidence = parseJsonRecord(encoded, what);
  return {
    items: rowsAt(evidence, "items", what).map(
      ([relativePath, sourceChecksum, targetChecksum, outcome]) => {
        if (typeof relativePath !== "string") {
          throw new TypeError(`${what} has an item without a source path`);
        }
        return [relativePath, sourceChecksum, targetChecksum, outcome];
      },
    ),
    record: recordAt(evidence, "record", what),
  };
}

function readJsonIfPresent(file: string): Record<string, unknown> | undefined {
  return existsSync(file)
    ? parseJsonRecord(readFileSync(file, "utf8"), file)
    : undefined;
}

export function readPointer(
  scenario: StorageScenario,
): Record<string, unknown> | undefined {
  return readJsonIfPresent(scenario.pointerPath);
}

export function writePointer(
  scenario: StorageScenario,
  databaseDirectory: string,
): void {
  writeFileSync(
    scenario.pointerPath,
    JSON.stringify({
      databaseDirectory,
      databaseFilename: "bnest.sqlite3",
      migrationId: "flat-files-v1-to-sqlite-v1",
      phase: "flat_primary",
      schemaVersion: 1,
    }),
    { encoding: "utf8", flag: "wx" },
  );
}

export function readDefaultPointer(
  scenario: StorageScenario,
): Record<string, unknown> | undefined {
  return readJsonIfPresent(defaultPointerPath(scenario));
}

export function writeThemeFixture(
  scenario: StorageScenario,
  ownerId = "user-fixture-001",
): string {
  const file = path.join(
    scenario.flatRoot,
    "users",
    ownerId,
    "preferences",
    "theme.json",
  );
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({
      ownerId,
      recordType: "theme-preference",
      revision: 1,
      schemaVersion: 1,
      sourceImportId: null,
      theme: "light",
      updatedAt: new Date().toISOString(),
    }),
    { encoding: "utf8", flag: "wx" },
  );
  return file;
}

export function seedMalformedBootstrap(scenario: StorageScenario): string {
  const file = path.join(scenario.flatRoot, "system", "bootstrap.json");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "{not valid json", { encoding: "utf8" });
  return file;
}

export function digestFile(file: string): string {
  return existsSync(file)
    ? createHash("sha256").update(readFileSync(file)).digest("hex")
    : "missing";
}

function jsonFilesRecursive(directory: string): string[] {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const candidate = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return jsonFilesRecursive(candidate);
    }
    return entry.isFile() && entry.name.endsWith(".json") ? [candidate] : [];
  });
}

export function flatRootDigest(root: string): string {
  const hash = createHash("sha256");
  for (const file of jsonFilesRecursive(root).toSorted()) {
    hash.update(readFileSync(file));
  }
  return hash.digest("hex");
}

// --- Live webServer pointer (admin-UI and health scenarios only) ---
// The running server reads one storage pointer per run, `storage-config/storage.json` under the SQLite run root
// (playwright.config.mts sets BNEST_STORAGE_CONFIG to it). Each test instance spawn rewrites that same file to
// point at the instance, so reading it here shows the database the current scenario is served from. Every headless
// CLI scenario above uses its own private scratch pointer instead.
export function liveRuntimeRoot(): string {
  const root = process.env["BNEST_E2E_RUNTIME_ROOT"];
  if (root === undefined || root === "") {
    throw new Error("Missing marked E2E runtime root");
  }
  return root;
}

export function liveStoragePointerPath(): string {
  return path.join(sqliteRunRoot(), "storage-config", "storage.json");
}

export function readLivePointer(): Record<string, unknown> | undefined {
  return readJsonIfPresent(liveStoragePointerPath());
}
