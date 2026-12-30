// The Playwright global teardown. It is a `.ts` file, so Playwright loads it and its `.mts` imports through its CommonJS
// path, the same path the worker uses. A `.mts` teardown is loaded with a native `import()`, and in that path the
// testing-control module is missing its named exports (`backendOrigin`), so the run fails after every scenario.
import { globalTeardown } from "../../../../libs/ts-test-support/src/e2e/test-runtime.mts";

// The FE config sets this to the backend port (frontend port + 100) before teardown runs. Missing
// means the config did not load, so the teardown fails rather than guessing a port.
export default async function frontendGlobalTeardown(): Promise<void> {
  await globalTeardown(() => {
    const backendPort = process.env["BNEST_E2E_BACKEND_PORT"];
    if (backendPort === undefined) {
      throw new Error("BNEST_E2E_BACKEND_PORT is not set for global teardown");
    }
    return backendPort;
  });
}
