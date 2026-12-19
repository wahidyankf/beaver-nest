import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  expectProblemLines,
  liveJson,
  openSchedules,
  required,
} from "./backup-integrity-label";
import type { IntegrityWorld, ServerWitness } from "./backup-integrity-label";
import { connected } from "./scheduled-backups";

// Rendering the label never writes: the routed run's destination and ledger are read from the
// server's own filesystem and database, by the live mix, before the page is opened and again
// by each Then once it has been opened and reloaded.

const unknownFile = "unknown-note.txt";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringRecord(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const entries: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string") {
      return undefined;
    }
    entries[key] = entry;
  }
  return entries;
}

function recordList(value: unknown): Record<string, unknown>[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const rows: Record<string, unknown>[] = [];
  for (const row of value) {
    if (!isRecord(row)) {
      return undefined;
    }
    rows.push(row);
  }
  return rows;
}

function readWitness(): ServerWitness {
  const witness = liveJson(
    "BnestApp.Test.BackupIntegrity.witness_for_browser!()",
  );
  if (isRecord(witness) && isRecord(witness["destination"])) {
    const entries = stringRecord(witness["destination"]["entries"]);
    const { present } = witness["destination"];
    const ledger = recordList(witness["ledger"]);
    if (
      entries !== undefined &&
      typeof present === "boolean" &&
      ledger !== undefined
    ) {
      return { destination: { entries, present }, ledger };
    }
  }
  throw new Error(
    `the server witness is unreadable: ${JSON.stringify(witness)}`,
  );
}

export async function openAndReload(
  page: Page,
  world: IntegrityWorld,
): Promise<void> {
  world.witness = readWitness();
  await openSchedules(page, world);
  await page.reload();
  await connected(page);
  // The check has finished once the label names the missing artifact, so a write it made
  // would already be on the server.
  await expectProblemLines(page, world);
}

export async function expectDestinationUnchanged(
  page: Page,
  world: IntegrityWorld,
): Promise<void> {
  const facts = required(world.facts);
  const before = required(world.witness).destination;
  // The check ran over a destination with a problem and an unknown file, so an unchanged
  // destination is a measured result and not the absence of a check.
  expect(facts.problems.length).toBeGreaterThan(0);
  await expectProblemLines(page, world);
  expect(
    Object.keys(before.entries).some((entry) => entry.endsWith(unknownFile)),
    "the destination holds the unknown file",
  ).toBe(true);
  expect(readWitness().destination).toEqual(before);
}

export function expectLedgerUnchanged(world: IntegrityWorld): void {
  const before = required(world.witness).ledger;
  expect(before.length, "the ledger holds the seeded runs").toBeGreaterThan(0);
  expect(readWitness().ledger).toEqual(before);
}
