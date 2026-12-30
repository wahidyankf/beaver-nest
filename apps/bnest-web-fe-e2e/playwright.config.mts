import { defineConfig, devices } from "@playwright/test";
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
const port = process.env["BNEST_E2E_PORT"] ?? "4010";
// The integration layer (tools/run-integration.mts) has no reverse proxy: the primary server serves the public port
// itself, so its backend port is the public port. The E2E layer keeps the Caddy topology.
const integrationLayer = process.env["BNEST_E2E_LAYER"] === "integration";
// The backend and the Caddy admin API listen at fixed offsets above the public port.
const BACKEND_PORT_OFFSET = 100;
const CADDY_ADMIN_PORT_OFFSET = 200;
const backendPort = integrationLayer
  ? port
  : String(Number(port) + BACKEND_PORT_OFFSET);
const caddyAdminPort = String(Number(port) + CADDY_ADMIN_PORT_OFFSET);
// Any non-empty CI value marks a CI run.
const inCi = Boolean(process.env["CI"]);
const baseURL = `http://localhost:${port}`;
process.env["BNEST_E2E_BACKEND_PORT"] = backendPort;
process.env["BNEST_E2E_CADDY_ADMIN_PORT"] = caddyAdminPort;
const runtime = {
  path:
    process.env["BNEST_E2E_RUNTIME_ROOT"] ??
    path.resolve(
      import.meta.dirname,
      "../../data/test/runs/configuration-only",
    ),
  runId: process.env["BNEST_E2E_RUN_ID"] ?? "configuration-only",
};
// The server writes the storage pointer and the backup config under the SQLite run root, and every
// instance spawn reports that pointer. The primary server must read the same files. tools/run-e2e.mts derives
// both paths with runConfigPaths and passes them here, because this file cannot import that helper: Playwright
// loads the config as a module, and the step files then load the same .mts helper through CommonJS, which
// fails for a helper loaded that way.
const runStorage = {
  backupConfig: process.env["BNEST_E2E_BACKUP_CONFIG"] ?? "",
  storageConfig: process.env["BNEST_E2E_STORAGE_CONFIG"] ?? "",
};
// A run always comes from tools/run-e2e.mts, which sets the run id with the paths. Without the paths, that
// run bypassed the script, and the primary server would start without its storage pointer.
if (
  process.env["BNEST_E2E_RUN_ID"] !== undefined &&
  (runStorage.storageConfig === "" || runStorage.backupConfig === "")
) {
  throw new Error(
    "BNEST_E2E_STORAGE_CONFIG and BNEST_E2E_BACKUP_CONFIG are not set; start the suite through tools/run-e2e.mts",
  );
}
const featuresRoot = path.resolve(
  import.meta.dirname,
  "../../specs/apps/bnest/web-fe/behaviours",
);
const testDir = defineBddConfig({
  arityCheck: true,
  featuresRoot,
  // The generated specs take `test` from here, so its worker-scoped auto fixture reaps a leftover instance.
  // Moving this file into `steps` makes bddgen import playwright-bdd's own `test` and drops that fixture.
  importTestFrom: path.resolve(
    import.meta.dirname,
    "tests/support/test-fixtures.ts",
  ),
  missingSteps: "fail-on-gen",
  outputDir: ".features-gen",
  steps: "tests/steps/**/*.ts",
  tags: "not @e2e-exempt",
});
const setupScenario =
  /First-time setup warns that accounts cannot be managed or recovered later/u;
const desktopOnlyLoadScenario =
  /Ten synthetic visitors preserve recoverable state/u;
// A fine primary pointer is a desktop input property: a Pixel-class touch context reports a coarse pointer, so the
// `@fine-pointer` rows (Enter sends, Shift+Enter starts a new line, the hint shows) run on `chromium` only. The touch rows
// run on `mobile-chromium` and on `chromium` with touch emulation (ADR 005, decision 1).
const finePointerScenario = /@fine-pointer/u;
// These scenarios persist real state into the shared candidate's SQLite
// database (a schedule pointer, or a real chat message) rather than a
// synthetic, per-run-unique value, and the routed-rollout candidate process
// is not reset between projects within one `test:e2e` invocation. Running
// them on `tablet-chromium`/`mobile-chromium` too would replay the exact
// same write against a database that already has it from the `chromium`
// project's run, so — like the one-time setup scenario — they run on
// chromium only. (Confirmed live: without this exclusion, the release
// candidate proof's `toHaveCount(1)` assertion saw 2 and then 3
// matching messages on the second and third project runs.)
const sqliteStorageScenario =
  /A connected user keeps their state across a compatible release|Two members prove draft, offline queue, and exact-once catch-up on the promoted candidate/u;

export default defineConfig({
  // The scheduled end-to-end legs run in CI with one retry: a failed test is re-run once with a trace, and a test that
  // passes on the retry is reported as flaky and still fails the run, so nothing is hidden. The integration layer (the
  // pull-request gate) and local runs keep retries 0.
  failOnFlakyTests: inCi && !integrationLayer,
  fullyParallel: false,
  globalTeardown: path.resolve(
    import.meta.dirname,
    "tests/support/global-teardown.ts",
  ),
  projects: [
    {
      grep: setupScenario,
      name: "one-time-setup",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      dependencies: ["one-time-setup"],
      grepInvert: setupScenario,
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      dependencies: ["one-time-setup"],
      grepInvert: new RegExp(
        `${setupScenario.source}|${desktopOnlyLoadScenario.source}|${sqliteStorageScenario.source}`,
        "u",
      ),
      name: "tablet-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { height: 1024, width: 768 },
      },
    },
    {
      dependencies: ["one-time-setup"],
      grepInvert: new RegExp(
        `${setupScenario.source}|${desktopOnlyLoadScenario.source}|${sqliteStorageScenario.source}|${finePointerScenario.source}`,
        "u",
      ),
      name: "mobile-chromium",
      use: { ...devices["Pixel 5"] },
    },
  ],
  // The console reporter keeps the job log readable. The JSON summary is written at run end, after Playwright has
  // cleared its output directory, and the failure step reads it (scripts/e2e-failure-summary.mjs). The HTML report
  // is the browsable record of a failed run; the scheduled workflow uploads it with the traces and screenshots.
  reporter: [
    [inCi ? "dot" : "list"],
    [
      "html",
      {
        open: "never",
        outputFolder: path.resolve(import.meta.dirname, "playwright-report"),
      },
    ],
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
  // One retry in the scheduled CI legs only, as failOnFlakyTests explains.
  retries: inCi && !integrationLayer ? 1 : 0,
  testDir,
  timeout: 120_000,
  use: {
    baseURL,
    // Browsers get no test-control secret; the servers and the test steps keep it.
    launchOptions: { env: browserEnvironment(process.env) },
    // A trace of every passing test costs about 30 percent of the run time (55 chromium tests: 131 s against 102 s with
    // the trace off), and one project needs about 22 minutes without it. The retry gives a trace of a failure at no cost
    // to a green run. The screenshot is cheap and is kept for a failed test only, which bounds the uploaded artifact.
    screenshot: "only-on-failure",
    trace: "on-first-retry",
  },
  webServer: [
    {
      command: "mix phx.server",
      cwd: appDirectory,
      env: {
        ...process.env,
        BNEST_BACKUP_CONFIG: runStorage.backupConfig,
        BNEST_CODEX_MODELS_RUNNER: codexModelsRunner,
        BNEST_CODEX_RUNNER: codexRunner,
        BNEST_DEPLOY_SLOT: "blue",
        BNEST_RELEASE_REVISION: "e2e-blue",
        BNEST_RUNTIME_ROOT: runtime.path,
        BNEST_STORAGE_CONFIG: runStorage.storageConfig,
        BNEST_TEST_LAYER: "integration",
        BNEST_TEST_RUN_ID: runtime.runId,
        MIX_ENV: "test",
        PHX_SERVER: "true",
        PORT: backendPort,
      },
      reuseExistingServer: false,
      timeout: 120_000,
      url: `http://127.0.0.1:${backendPort}`,
    },
    ...(integrationLayer
      ? []
      : [
          {
            command: "node apps/bnest-web-fe-e2e/tools/run-caddy.mts",
            cwd: path.resolve(import.meta.dirname, "../.."),
            // Caddy only routes requests and never calls the control routes, so it starts from the browser's copy, which
            // has no control secret.
            env: {
              ...browserEnvironment(process.env),
              BNEST_E2E_BACKEND_PORT: backendPort,
              BNEST_E2E_CADDY_ADMIN_PORT: caddyAdminPort,
              BNEST_E2E_PORT: port,
            },
            reuseExistingServer: false,
            timeout: 30_000,
            url: baseURL,
          },
        ]),
  ],
  workers: 1,
});
