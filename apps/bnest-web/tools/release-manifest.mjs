// The migration proof: the manifest's migration set is checked against the approved adapters and
// the immutable persistent-schedules identity before the release applies anything.
import { createHash } from "node:crypto";
import path from "node:path";

import { persistentSchedulesMigration } from "./release-config.mjs";
import { ReleaseError } from "./release-errors.mjs";
import { isRecord, readPrivateJson } from "./release-json.mjs";

// Expand-migrate-verify adapters approved to appear in a release manifest's
// migrations set. Each preserves the previous reader until its own explicit
// activation step, so declaring one here never makes a release run it:
// slot startup must never run migrations implicitly (see
// BnestApp.Storage.Migration and the `mix bnest.storage.migrate` task).
const APPROVED_MIGRATION_ADAPTERS = new Set([
  "flat-files-v1-to-sqlite-v1",
  "bnest-persistent-schedules-v1",
]);

/** @typedef {{ migrations: { id: string }[], migrationSetChecksum: string }} MigrationManifest */

/**
 * @param {unknown} value
 * @returns {value is MigrationManifest}
 */
function isMigrationManifest(value) {
  return (
    isRecord(value) &&
    typeof value["migrationSetChecksum"] === "string" &&
    Array.isArray(value["migrations"]) &&
    value["migrations"].every(
      (migration) => isRecord(migration) && typeof migration["id"] === "string",
    )
  );
}

/**
 * @param {MigrationManifest} manifest
 * @returns {string}
 */
export function verifyMigrationManifest(manifest) {
  const checksum = createHash("sha256")
    .update(JSON.stringify(manifest.migrations))
    .digest("hex");
  if (checksum !== manifest.migrationSetChecksum) {
    throw new ReleaseError(
      "migration",
      "Migration manifest checksum does not match",
    );
  }
  if (manifest.migrations.length === 0) {
    return "not-required";
  }
  const undeclared = manifest.migrations.filter(
    (migration) => !APPROVED_MIGRATION_ADAPTERS.has(migration.id),
  );
  if (undeclared.length > 0) {
    throw new ReleaseError(
      "migration",
      "Concrete migrations require an approved migration adapter",
    );
  }

  const persistentScheduleEntries = manifest.migrations.filter(
    (migration) => migration.id === persistentSchedulesMigration.id,
  );
  if (
    persistentScheduleEntries.length > 1 ||
    (persistentScheduleEntries.length === 1 &&
      JSON.stringify(persistentScheduleEntries[0]) !==
        JSON.stringify(persistentSchedulesMigration))
  ) {
    throw new ReleaseError(
      "migration",
      "Persistent schedules migration identity does not match the immutable adapter",
    );
  }
  return "declared";
}

/**
 * @param {import("./release-host.mjs").MachineHost} host
 * @param {string} revision
 * @returns {string}
 */
export function proveMigration(host, revision) {
  const manifest = readPrivateJson(
    path.join(host.manifestsPath, `${revision}.json`),
  );
  if (!isMigrationManifest(manifest)) {
    throw new ReleaseError("migration", "Migration manifest is malformed");
  }
  const migrationState = verifyMigrationManifest(manifest);
  if (migrationState === "declared") {
    host.deployment("release:migrate", ["--revision", revision]);
    host.log(`migration applied ${revision}`);
    return "applied";
  }
  host.log(`migration ${migrationState} ${revision}`);
  return migrationState;
}
