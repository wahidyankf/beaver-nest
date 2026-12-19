import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect } from "@playwright/test";
import { createBdd } from "playwright-bdd";
import {
  cleanupStorageScenario,
  defaultDatabaseDirectory,
  isolatedStorageScenario,
  readPointer,
  runStorageCommand,
  runStorageMigrate,
  writePointer,
  writeThemeFixture,
} from "../support/sqlite-storage";
import type { StorageScenario } from "../support/sqlite-storage";

// A scalar JSON value as text, and "" for a missing or structured one.
function scalarText(value: unknown): string {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}

// The permission bits are the mode's low nine bits, so the mode modulo 0o1000 is its permission part.
const PERMISSION_BITS_LIMIT = 0o1000;
const OWNER_READ_WRITE = 0o600;

const { Given, Then, When } = createBdd();

let scenario: StorageScenario;
let result: { status: number; stdout: string; stderr: string };
let legacyDatabase = "";
let generation = "";

// @scenario specs/apps/bnest/app-be/behaviours/sqlite_storage.feature: The relocate task moves SQLite to the production data folder and keeps the old files until proof
// @scenario specs/apps/bnest/app-be/behaviours/sqlite_storage.feature: Verified legacy flat-file storage is retired

Given(
  "authoritative SQLite still uses the legacy configuration directory",
  ({ $testInfo }) => {
    scenario = isolatedStorageScenario($testInfo, "relocation");
    writeThemeFixture(scenario);
    const legacyDirectory = path.join(scenario.homeDirectory, ".config/bnest");
    writePointer(scenario, legacyDirectory);
    result = runStorageMigrate(scenario, ["--activate"]);
    expect(result.status, result.stderr).toBe(0);
    legacyDatabase = path.join(
      scenario.homeDirectory,
      ".config/bnest/bnest.sqlite3",
    );
    expect(existsSync(legacyDatabase)).toBe(true);
  },
);

When("the operator runs `mix bnest.storage.relocate`", () => {
  result = runStorageCommand(scenario, "bnest.storage.relocate", []);
});

// The relocation's own line, the production data folder holding the new database, and the legacy
// files kept until the new database passes routed proof.
Then(
  'it exits 0 printing "relocation verified", the database is in the production data folder, and the legacy SQLite files are still present',
  () => {
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("relocation verified");
    expect(existsSync(legacyDatabase)).toBe(true);
    expect(
      existsSync(
        path.join(defaultDatabaseDirectory(scenario), "bnest.sqlite3"),
      ),
    ).toBe(true);
  },
);

// The pointer names the production data folder and a database generation. It is written whole, with
// private mode and no temporary file left beside it.
Then(
  "the storage pointer resolves the production data directory atomically",
  () => {
    const pointer = readPointer(scenario);
    expect(pointer?.["databaseDirectory"]).toBe(
      defaultDatabaseDirectory(scenario),
    );
    generation = scalarText(pointer?.["databaseGeneration"]);
    expect(generation).not.toBe("");
    expect(statSync(scenario.pointerPath).mode % PERMISSION_BITS_LIMIT).toBe(
      OWNER_READ_WRITE,
    );
    expect(
      readdirSync(path.dirname(scenario.pointerPath)).filter((name) =>
        name.includes(".tmp-"),
      ),
    ).toEqual([]);
    cleanupStorageScenario(scenario);
  },
);

Given(
  "routed SQLite proof matches the authoritative database generation",
  ({ $testInfo }) => {
    scenario = isolatedStorageScenario($testInfo, "retirement");
    writeThemeFixture(scenario);
    writeFileSync(path.join(scenario.flatRoot, ".gitkeep"), "");
    writePointer(scenario, path.join(scenario.homeDirectory, ".config/bnest"));
    const activation = runStorageMigrate(scenario, ["--activate"]);
    expect(activation.status, activation.stderr).toBe(0);
    const relocation = runStorageCommand(
      scenario,
      "bnest.storage.relocate",
      [],
    );
    expect(relocation.status, relocation.stderr).toBe(0);
    const pointer = readPointer(scenario);
    generation = scalarText(pointer?.["databaseGeneration"]);
    legacyDatabase = path.join(
      scenario.homeDirectory,
      ".config/bnest/bnest.sqlite3",
    );
    expect(generation).not.toBe("");
  },
);

When("managed legacy storage cleanup runs", () => {
  result = runStorageCommand(scenario, "bnest.storage.retire", [
    "--root",
    scenario.flatRoot,
    "--generation",
    generation,
  ]);
});

Then(
  "Bnest removes every verified flat-file source and legacy SQLite sidecar",
  () => {
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(legacyDatabase)).toBe(false);
    expect(existsSync(path.join(scenario.flatRoot, "users"))).toBe(false);
  },
);

Then("Bnest preserves storage configuration and tracked placeholders", () => {
  expect(readPointer(scenario)?.["flatFilesRetiredAt"]).toBeTruthy();
  expect(existsSync(path.join(scenario.flatRoot, ".gitkeep"))).toBe(true);
  cleanupStorageScenario(scenario);
});
