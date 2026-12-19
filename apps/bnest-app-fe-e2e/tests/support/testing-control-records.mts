// Record types and response guards for the testing control client (ADR 001, section 2).
// The guards accept only the documented shapes. Nested seed payloads are typed but not deeply checked,
// because the server validates them and answers seed_invalid.

export type TestingPhase = "sqlite_primary" | "flat_primary";

// `unconfigured` is a flat-primary instance with no storage pointer and no database, as a fresh installation is
// before an administrator chooses the database location. The server refuses it for any other phase.
export type TestingStorage = "configured" | "unconfigured";

export interface TestingInstanceSummary {
  readonly instanceId: string;
  readonly label: string;
  readonly phase: TestingPhase;
  readonly generation: string;
  readonly createdAt: string;
}

export interface TestingState {
  readonly schemaVersion: 1;
  readonly runId: string;
  readonly instance: TestingInstanceSummary | null;
}

export interface SpawnedTestAccount {
  readonly username: string;
  readonly userId: string;
  readonly roles: readonly string[];
}

export interface TestingEnvironment {
  readonly BNEST_TEST_INSTANCE_ID: string;
  readonly BNEST_RUNTIME_ROOT: string;
  readonly BNEST_STORAGE_CONFIG: string;
}

export interface SpawnedInstance {
  readonly instanceId: string;
  readonly label: string;
  readonly phase: TestingPhase;
  readonly generation: string;
  readonly accounts: readonly SpawnedTestAccount[];
  readonly environment: TestingEnvironment;
}

export interface SeedAccount {
  readonly username: string;
  readonly password: string;
  readonly roles: readonly string[];
}

export interface SeedMessage {
  readonly sender: string;
  readonly body: string;
  readonly idempotencyKey: string;
}

export interface SeedPushSubscription {
  readonly owner: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export interface SeedRecord {
  readonly owner: string;
  readonly kind:
    | "sifatAllahProgress"
    | "codexChatTranscript"
    | "themePreference"
    | "browserImportInterrupted";
  readonly value: Readonly<Record<string, unknown>>;
}

export interface TestingSeed {
  readonly accounts?: readonly SeedAccount[];
  readonly familyChat?: { readonly messages: readonly SeedMessage[] };
  readonly pushSubscriptions?: readonly SeedPushSubscription[];
  readonly records?: readonly SeedRecord[];
}

// `instanceId` is optional. When a caller chooses it, it must be 16 lowercase letters or digits, and the
// client checks that before sending. Without it the server generates the id.
export interface SpawnRequest {
  readonly runId: string;
  readonly label: string;
  readonly instanceId?: string;
  readonly phase?: TestingPhase;
  readonly storage?: TestingStorage;
  readonly seed?: TestingSeed;
}

export interface SeedRequest {
  readonly seedKey: string;
  readonly seed: TestingSeed;
}

export interface SeedResult {
  readonly seedKey: string;
  readonly applied: boolean;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPhase(value: unknown): value is TestingPhase {
  return value === "sqlite_primary" || value === "flat_primary";
}

function parseInstanceSummary(
  value: unknown,
): TestingInstanceSummary | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { instanceId } = value;
  const { label } = value;
  const { phase } = value;
  const { generation } = value;
  const { createdAt } = value;

  if (
    typeof instanceId !== "string" ||
    typeof label !== "string" ||
    !isPhase(phase) ||
    typeof generation !== "string" ||
    typeof createdAt !== "string"
  ) {
    return undefined;
  }
  return { createdAt, generation, instanceId, label, phase };
}

export function parseState(value: unknown): TestingState | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { schemaVersion } = value;
  const { runId } = value;
  const { instance } = value;

  if (schemaVersion !== 1 || typeof runId !== "string") {
    return undefined;
  }
  if (instance === null) {
    return { instance: null, runId, schemaVersion: 1 };
  }

  const summary = parseInstanceSummary(instance);
  return summary === undefined
    ? undefined
    : { instance: summary, runId, schemaVersion: 1 };
}

function isSpawnedAccount(value: unknown): value is SpawnedTestAccount {
  if (!isRecord(value)) {
    return false;
  }
  const { roles } = value;
  return (
    typeof value["username"] === "string" &&
    typeof value["userId"] === "string" &&
    Array.isArray(roles) &&
    roles.every((role) => typeof role === "string")
  );
}

function isEnvironment(value: unknown): value is TestingEnvironment {
  return (
    isRecord(value) &&
    typeof value["BNEST_TEST_INSTANCE_ID"] === "string" &&
    typeof value["BNEST_RUNTIME_ROOT"] === "string" &&
    typeof value["BNEST_STORAGE_CONFIG"] === "string"
  );
}

export function parseSpawned(value: unknown): SpawnedInstance | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { instanceId } = value;
  const { label } = value;
  const { phase } = value;
  const { generation } = value;
  const { accounts } = value;
  const { environment } = value;

  if (
    typeof instanceId !== "string" ||
    typeof label !== "string" ||
    !isPhase(phase) ||
    typeof generation !== "string" ||
    !Array.isArray(accounts) ||
    !accounts.every((account) => isSpawnedAccount(account)) ||
    !isEnvironment(environment)
  ) {
    return undefined;
  }
  return { accounts, environment, generation, instanceId, label, phase };
}

export function parseSeedResult(value: unknown): SeedResult | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { seedKey } = value;
  const { applied } = value;
  if (typeof seedKey !== "string" || typeof applied !== "boolean") {
    return undefined;
  }
  return { applied, seedKey };
}
