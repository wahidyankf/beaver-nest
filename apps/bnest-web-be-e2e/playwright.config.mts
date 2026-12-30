import { defineConfig, devices } from "@playwright/test";
import os from "node:os";
import path from "node:path";
import { defineBddConfig } from "playwright-bdd";
import { browserEnvironment } from "./tests/support/browser-environment.mts";

const appDirectory = path.resolve(import.meta.dirname, "../bnest-web");
const codexRunner = path.resolve(
  appDirectory,
  "../../libs/ts-test-support/src/codex/codex_fixture_runner.mjs",
);
const codexModelsRunner = path.resolve(
  appDirectory,
  "../../libs/ts-test-support/src/codex/codex_fixture_models.mjs",
);
// No Caddy in front of this project: it proves backend-boundary behaviour
// directly against a single mix phx.server, never the blue/green rollout
// route. Its own 4030-4039 pool stays disjoint from the FE E2E 4010-4019
// pool so both projects can run concurrently without a port collision.
const port = process.env["BNEST_BE_E2E_PORT"] ?? "4030";
// `localhost`, not `127.0.0.1`: the app's base config pins
// `Endpoint.url.host` to "localhost" (config.exs), which Phoenix's default
// `check_origin: true` validates every LiveView/Channel socket handshake's
// Origin header against. The original bnest-app-e2e project's baseURL uses
// `localhost` for the same reason; matching it here is required, not
// cosmetic — `127.0.0.1` fails socket origin checks with "Could not check
// origin for Phoenix.Socket transport." even though plain HTTP requests
// (no socket layer) are unaffected and appear to work fine.
const baseURL = `http://localhost:${port}`;
// CI sets CI to a non-empty value.
const ciFlag = process.env["CI"];
const isContinuousIntegration = ciFlag !== undefined && ciFlag !== "";
const runtime = {
  path:
    process.env["BNEST_E2E_RUNTIME_ROOT"] ??
    path.resolve(
      import.meta.dirname,
      "../../data/test/runs/configuration-only",
    ),
  runId: process.env["BNEST_E2E_RUN_ID"] ?? "configuration-only",
  // The SQLite run root (`~/bnest/data/test/runs/<run>`). Every instance and the storage pointer live under it, so
  // the server and the spawn must agree on this path (ADR 001, section 3).
  sqlitePath:
    process.env["BNEST_E2E_SQLITE_RUNTIME_ROOT"] ??
    path.join(os.homedir(), "bnest/data/test/runs/configuration-only"),
};

const featuresRoot = path.resolve(
  import.meta.dirname,
  "../../specs/apps/bnest/web-be/behaviours",
);
const testDir = defineBddConfig({
  arityCheck: true,
  featuresRoot,
  importTestFrom: path.resolve(
    import.meta.dirname,
    "tests/support/test-fixtures.ts",
  ),
  missingSteps: "fail-on-gen",
  outputDir: ".features-gen",
  steps: "tests/steps/**/*.ts",
  tags: "not @e2e-exempt",
});

// Every scenario gets its own test instance (ADR 001, section 1), so no scenario depends on another's database and
// no ordering project is needed: the `@open-setup` scenario closes setup only in its own instance.
export default defineConfig({
  fullyParallel: false,
  globalTeardown: path.resolve(
    import.meta.dirname,
    "tests/support/global-teardown.ts",
  ),
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // The console reporter keeps the job log readable. The JSON summary is written at run end, after Playwright has
  // cleared its output directory, and the failure step reads it (scripts/e2e-failure-summary.mjs).
  reporter: [
    [isContinuousIntegration ? "dot" : "list"],
    [
      "json",
      {
        outputFile: path.resolve(
          import.meta.dirname,
          "test-results",
          "e2e-summary.json",
        ),
      },
    ],
  ],
  testDir,
  timeout: 120_000,
  use: {
    baseURL,
    // Browsers get no test-control secret; the server and the test steps keep it.
    launchOptions: { env: browserEnvironment(process.env) },
    trace: "on-first-retry",
  },
  webServer: {
    command: "mix phx.server",
    cwd: appDirectory,
    env: {
      ...process.env,
      BNEST_BACKUP_CONFIG: path.join(
        runtime.sqlitePath,
        "storage-config",
        "backup.json",
      ),
      BNEST_CODEX_MODELS_RUNNER: codexModelsRunner,
      BNEST_CODEX_RUNNER: codexRunner,
      BNEST_DEPLOY_SLOT: "blue",
      BNEST_RELEASE_REVISION: "be-e2e",
      BNEST_RUNTIME_ROOT: runtime.path,
      BNEST_STORAGE_CONFIG: path.join(
        runtime.sqlitePath,
        "storage-config",
        "storage.json",
      ),
      BNEST_TEST_LAYER: "integration",
      BNEST_TEST_RUN_ID: runtime.runId,
      MIX_ENV: "test",
      PHX_SERVER: "true",
      PORT: port,
    },
    reuseExistingServer: false,
    timeout: 120_000,
    url: baseURL,
  },
  workers: 1,
});
