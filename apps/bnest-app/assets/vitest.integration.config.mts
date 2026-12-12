import { configDefaults, defineConfig } from "vitest/config";
import { sharedResolve, sharedTest } from "./vitest.shared.mts";

// Frontend integration-test project. It runs the specs the hermetic unit layer
// may not hold: tests that read repository files (stylesheets, page templates,
// module sources), spawn child processes, or load the Gherkin browser support.
// Each keeps the assertions it had as a unit spec. Coverage is not gated here:
// the floor is read from the unit run only (C15).
export default defineConfig({
  resolve: sharedResolve,
  test: {
    ...sharedTest,
    include: ["test/integration/**/*.test.ts"],
    exclude: [...configDefaults.exclude],
  },
});
