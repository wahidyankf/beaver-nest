import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  cleanupTestRuntime,
  createTestRuntime,
  generateTestControlSecret,
  listTestInstanceLeaks,
} from "../../../libs/ts-test-support/src/e2e/test-runtime.mts";
import { cleanupStaleTestData } from "../../../libs/ts-test-support/src/cleanup/test-data-cleanup.mjs";

// The process.argv array holds node and this script before the arguments a caller passes on.
const FIRST_USER_ARGUMENT = 2;

const repositoryRoot = path.resolve(import.meta.dirname, "../../..");
cleanupStaleTestData();
const runtime = createTestRuntime("be-e2e");
// Per run. It reaches the webServer, Playwright and secondary BEAMs only through the environment below.
// It is never logged or written.
const testControlSecret = generateTestControlSecret();
const port = Number(process.env["BNEST_BE_E2E_PORT"] ?? "4030");

try {
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "playwright",
      "test",
      "--config",
      "apps/bnest-web-be-e2e/playwright.config.mts",
      ...process.argv.slice(FIRST_USER_ARGUMENT),
    ],
    {
      cwd: repositoryRoot,
      env: {
        ...process.env,
        BNEST_BE_E2E_PORT: String(port),
        BNEST_E2E_RUNTIME_ROOT: runtime.path,
        BNEST_E2E_RUN_ID: runtime.runId,
        BNEST_E2E_SQLITE_RUNTIME_ROOT: runtime.sqlitePath,
        BNEST_TEST_CONTROL_SECRET: testControlSecret,
      },
      stdio: "inherit",
    },
  );

  if (result.error) {
    throw result.error;
  }
  process.exitCode = result.status ?? 1;
} finally {
  // Playwright and its servers have exited here, so nothing can still write. Any instance left under
  // either root is a teardown bug: report it, fail the run, then remove the validated pair.
  const leaks = listTestInstanceLeaks(runtime);
  if (leaks.length > 0) {
    process.stderr.write(
      `Bnest test instances leaked past teardown:\n${leaks.map((leak) => `  ${leak}`).join("\n")}\n`,
    );
    process.exitCode = 1;
  }
  if (existsSync(runtime.path)) {
    cleanupTestRuntime(runtime);
  }
}
