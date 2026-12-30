import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

await test("the project's Playwright config passes the filtered environment to the browser launch", () => {
  const config = readFileSync(
    new URL("../../playwright.config.mts", import.meta.url),
    "utf8",
  );

  assert.match(
    config,
    /import \{ browserEnvironment \} from "\.\/tests\/support\/browser-environment\.mts";/u,
  );
  assert.match(
    config,
    /launchOptions: \{ env: browserEnvironment\(process\.env\) \}/u,
  );
});
