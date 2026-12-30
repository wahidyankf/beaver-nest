import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, renameSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { withoutControlSecret } from "../../../../libs/ts-test-support/src/e2e/secondary-environment.mts";
import { chatPayload, learningPayload } from "./centralized-data";
import { runStorageCommand } from "./sqlite-storage";
import {
  parseJsonRecord,
  recordAt,
  stringAt,
} from "../../../../libs/ts-test-support/src/e2e/json-object.mts";
import { flatSourceName } from "./sqlite-identity-scenario";
import type { IdentityStorageScenario } from "./sqlite-identity-scenario";

// The parts of a spawnSync result read here. spawnSync leaves stdout and stderr undefined when the command cannot
// start, which its declared return type omits.
interface SpawnedText {
  status: number | null;
  stderr?: string;
  stdout?: string;
}

export interface SyntheticIdentity {
  readonly username: string;
  readonly password: string;
}

interface EvalResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}
type StoredRecord = Record<string, unknown>;

export interface JourneyEvidence {
  userId: string;
  chat: StoredRecord;
  learning: StoredRecord;
  theme: StoredRecord;
}

export interface FutureWriteEvidence {
  routed: { session: StoredRecord; theme: StoredRecord };
  sqlite: { session: StoredRecord; theme: StoredRecord };
  flatBeforeRollback: { session: string; theme: string };
  rollback: { session: StoredRecord; theme: StoredRecord };
}

export interface RestartEvidence {
  setupStatus: string;
  userId: string;
  chat: StoredRecord;
  learning: StoredRecord;
  theme: unknown;
  afterLogout: string;
}

export interface RetirementEvidence {
  retired: StoredRecord;
  presentBefore: string[];
  presentAfter: string[];
}

const repositoryRoot = process.cwd();
const appDirectory = path.join(repositoryRoot, "apps/bnest-web");
const evidenceMarker = "BNEST_E2E_IDENTITY_EVIDENCE=";
const identitySources = [
  "system/bootstrap.json",
  "system/accounts",
  "system/usernames",
];

function parseEvidence(result: EvalResult): Record<string, unknown> {
  if (result.status !== 0) {
    throw new Error(`storage evaluation failed: ${result.stderr}`);
  }

  const encoded = result.stdout
    .split("\n")
    .find((line) => line.startsWith(evidenceMarker))
    ?.slice(evidenceMarker.length);
  if (encoded === undefined || encoded === "") {
    throw new Error("storage evaluation printed no evidence");
  }

  return parseJsonRecord(encoded, "the storage evidence");
}

export function runStorageEval(
  scenario: IdentityStorageScenario,
  expression: string,
): EvalResult {
  const realHome = os.homedir();
  const result: SpawnedText = spawnSync("mix", ["run", "-e", expression], {
    cwd: appDirectory,
    encoding: "utf8",
    // A storage CLI process never calls the control routes, so it starts without the test-control secret.
    env: {
      ...withoutControlSecret(process.env),
      ASDF_DATA_DIR:
        process.env["ASDF_DATA_DIR"] ?? path.join(realHome, ".asdf"),
      ASDF_DIR: process.env["ASDF_DIR"] ?? path.join(realHome, ".asdf"),
      BNEST_IDENTITY_CUTOVER: "true",
      BNEST_RUNTIME_ROOT: scenario.pairedRuntime.path,
      BNEST_STORAGE_CONFIG: scenario.pointerPath,
      BNEST_TEST_LAYER: "integration",
      BNEST_TEST_RUN_ID: scenario.runId,
      HOME: realHome,
      MIX_ENV: "test",
    },
  });

  return {
    status: result.status ?? 1,
    stderr: result.stderr ?? "",
    stdout: result.stdout ?? "",
  };
}

function runStorageEvidence(
  scenario: IdentityStorageScenario,
  expression: string,
): Record<string, unknown> {
  return parseEvidence(runStorageEval(scenario, expression));
}

// The two records of one kind pair (session and theme) that a future-write evidence map holds.
function recordPair(
  evidence: Readonly<Record<string, unknown>>,
  key: string,
): { session: Record<string, unknown>; theme: Record<string, unknown> } {
  const pair = recordAt(evidence, key, "the future-write evidence");
  return {
    session: recordAt(pair, "session", key),
    theme: recordAt(pair, "theme", key),
  };
}

// A JSON string literal is also a valid Elixir string literal for the
// printable, `#`-free values used here; anything else is refused.
function elixirString(value: string): string {
  if (!/^[ -~]*$/u.test(value) || value.includes("#")) {
    throw new Error(
      "Refusing to embed an unsafe value in an Elixir expression",
    );
  }
  return JSON.stringify(value);
}

// The production bootstrap and record writes run against the application's
// marked flat root; the files they produce then move, unchanged and at the
// same relative paths, into the scenario's flat source.
export function seedFlatIdentityJourney(
  scenario: IdentityStorageScenario,
  identity: SyntheticIdentity,
): JourneyEvidence {
  const journey = runStorageEvidence(
    scenario,
    `
    alias BnestApp.Storage.Domain.Normalizer
    alias BnestApp.Storage.Records
    {:ok, [%{"userId" => user_id}]} = BnestApp.Identity.bootstrap([%{"username" => ${elixirString(identity.username)}, "password" => ${elixirString(identity.password)}, "roles" => ["admin"]}])
    now = DateTime.utc_now() |> DateTime.truncate(:second) |> DateTime.to_iso8601()
    sources = [chat: {"sessionStorage", "bnest.chat.v1", ${elixirString(chatPayload)}}, learning: {"localStorage", "bnest.sifat-allah.v1", ${elixirString(learningPayload)}}]
    records = Map.new(sources, fn {label, {area, key, payload}} ->
      {:ok, type, candidate} = Normalizer.normalize(area, key, payload, "import-journey-fixture", now, BnestApp.Storage.record_kinds())
      {:ok, record} = Records.write(type, user_id, nil, Map.put(candidate, "ownerId", user_id))
      {label, record}
    end)
    :ok = BnestApp.Preferences.put_theme(user_id, "light", DateTime.utc_now())
    {:ok, theme} = Records.read(:theme, user_id)
    IO.puts(${elixirString(evidenceMarker)} <> Jason.encode!(Map.merge(records, %{userId: user_id, theme: theme})))
    `,
  );

  const what = "the journey evidence";
  const evidence: JourneyEvidence = {
    chat: recordAt(journey, "chat", what),
    learning: recordAt(journey, "learning", what),
    theme: recordAt(journey, "theme", what),
    userId: stringAt(journey, "userId", what),
  };
  const sources = [...identitySources, path.join("users", evidence.userId)];
  for (const relative of sources) {
    const target = path.join(scenario.flatRoot, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    renameSync(path.join(scenario.pairedRuntime.path, relative), target);
  }

  return evidence;
}

// After the switch, a login writes a session and the Preferences facade
// writes a theme, both through the routed repository. Each is read back from
// the routed repository and from SQLite directly, looked up in the flat root
// a rollback would fall back to, then handed to that flat reader.
export function writeAfterSwitch(
  scenario: IdentityStorageScenario,
  identity: SyntheticIdentity,
  userId: string,
  theme: string,
): FutureWriteEvidence {
  const written = runStorageEvidence(
    scenario,
    `
    alias BnestApp.Storage.Adapters.{FileRecordBackend, SqliteCoordinator, SqliteRecordBackend}
    alias BnestApp.Storage.Records
    user_id = ${elixirString(userId)}
    {:ok, token} = BnestApp.Identity.login(${elixirString(identity.username)}, ${elixirString(identity.password)})
    :ok = BnestApp.Preferences.put_theme(user_id, ${elixirString(theme)}, DateTime.utc_now())
    :ok = SqliteCoordinator.ensure_started!()
    sqlite = SqliteRecordBackend.new(BnestApp.SqliteRepo)
    reader = FileRecordBackend.new!(${elixirString(scenario.pairedRuntime.path)})
    keys = [session: BnestApp.Identity.session_digest(token), theme: user_id]
    outcome = fn
      {:ok, _record} -> "present"
      {:error, reason} -> Atom.to_string(reason)
    end
    routed = Map.new(keys, fn {type, key} -> {:ok, record} = Records.read(type, key); {type, record} end)
    stored = Map.new(keys, fn {type, key} -> {:ok, record} = SqliteRecordBackend.read(sqlite, type, key); {type, record} end)
    flat = Map.new(keys, fn {type, key} -> {type, outcome.(FileRecordBackend.read(reader, type, key))} end)
    rollback = Map.new(keys, fn {type, key} ->
      {:ok, _accepted} = FileRecordBackend.put_new(reader, type, key, routed[type])
      {:ok, record} = FileRecordBackend.read(reader, type, key)
      {type, record}
    end)
    :ok = BnestApp.Identity.logout(token)
    IO.puts(${elixirString(evidenceMarker)} <> Jason.encode!(%{routed: routed, sqlite: stored, flatBeforeRollback: flat, rollback: rollback}))
    `,
  );
  const flat = recordAt(
    written,
    "flatBeforeRollback",
    "the future-write evidence",
  );
  return {
    flatBeforeRollback: {
      session: stringAt(flat, "session", "flatBeforeRollback"),
      theme: stringAt(flat, "theme", "flatBeforeRollback"),
    },
    rollback: recordPair(written, "rollback"),
    routed: recordPair(written, "routed"),
    sqlite: recordPair(written, "sqlite"),
  };
}

// Production retirement (`BnestApp.Storage.retire/3`, which
// `mix bnest.storage.retire` calls) for the pointer's own database generation,
// given only the scenario's flat source and run the way that task runs: the
// configuration loaded, the application itself not started. The task cannot
// be used here because it insists on a `--generation` value, and a pointer
// activated in place, never relocated, records none.
export function retireFlatIdentitySources(
  scenario: IdentityStorageScenario,
): RetirementEvidence {
  const { flatRoot } = scenario;
  if (
    flatRoot !== path.join(scenario.pairedRuntime.sqlitePath, flatSourceName) ||
    lstatSync(flatRoot).isSymbolicLink()
  ) {
    throw new Error("Identity retirement requires its scoped flat source");
  }

  const present = (): string[] =>
    identitySources.filter((relative) =>
      existsSync(path.join(flatRoot, relative)),
    );
  const presentBefore = present();
  const evidence = parseEvidence(
    runStorageCommand(scenario, "run", [
      "--no-start",
      "-e",
      `
      {:ok, _apps} = Application.ensure_all_started(:ecto_sql)
      {:ok, _apps} = Application.ensure_all_started(:exqlite)
      retired = case BnestApp.Storage.retire(${elixirString(flatRoot)}, BnestApp.Storage.database_generation(), false) do
        {:ok, config} -> config
        {:error, reason} -> %{"error" => Atom.to_string(reason)}
      end
      IO.puts(${elixirString(evidenceMarker)} <> Jason.encode!(%{retired: retired}))
      `,
    ]),
  );

  return {
    presentAfter: present(),
    presentBefore,
    retired: recordAt(evidence, "retired", "the retirement evidence"),
  };
}

// A fresh application process over the switched storage.
export function restartJourney(
  scenario: IdentityStorageScenario,
  identity: SyntheticIdentity,
): RestartEvidence {
  const restarted = runStorageEvidence(
    scenario,
    `
    alias BnestApp.Storage.Records
    setup_status = inspect(BnestApp.Identity.setup_status())
    {:ok, token} = BnestApp.Identity.login(${elixirString(identity.username)}, ${elixirString(identity.password)})
    {:ok, %{"userId" => user_id}} = BnestApp.Identity.current_user(token)
    {:ok, chat} = Records.read(:chat, user_id)
    {:ok, learning} = Records.read(:sifat_allah, user_id)
    theme = BnestApp.Preferences.theme(user_id)
    :ok = BnestApp.Identity.logout(token)
    after_logout = inspect(BnestApp.Identity.current_user(token))
    IO.puts(${elixirString(evidenceMarker)} <> Jason.encode!(%{setupStatus: setup_status, userId: user_id, chat: chat, learning: learning, theme: theme, afterLogout: after_logout}))
    `,
  );
  const what = "the restart evidence";
  return {
    afterLogout: stringAt(restarted, "afterLogout", what),
    chat: recordAt(restarted, "chat", what),
    learning: recordAt(restarted, "learning", what),
    setupStatus: stringAt(restarted, "setupStatus", what),
    theme: restarted["theme"],
    userId: stringAt(restarted, "userId", what),
  };
}
