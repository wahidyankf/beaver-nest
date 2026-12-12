import { fileURLToPath } from "node:url";
import { dirname, resolve as resolvePath } from "node:path";

// Settings shared by the unit run (vitest.config.mts) and the integration run
// (vitest.integration.config.mts). Both load the same Phoenix and LiveView
// modules the esbuild bundle resolves, so a test resolves identical files in
// either layer.
const here = dirname(fileURLToPath(import.meta.url));

export const sharedResolve = {
  // Mirrors the esbuild bundle's `NODE_PATH` (`../deps`): the Phoenix
  // JavaScript clients ship inside the Hex packages, not npm, so the runs
  // resolve the same files the bundle does. Behaviour doubles replace them
  // through `vi.mock` wherever a test needs control.
  alias: [
    {
      find: "phoenix_html",
      replacement: resolvePath(
        here,
        "../deps/phoenix_html/priv/static/phoenix_html.js",
      ),
    },
    {
      find: "phoenix_live_view",
      replacement: resolvePath(
        here,
        "../deps/phoenix_live_view/priv/static/phoenix_live_view.esm.js",
      ),
    },
    {
      find: "phoenix-colocated/bnest_app",
      replacement: resolvePath(
        here,
        "../_build/test/phoenix-colocated/bnest_app/index.js",
      ),
    },
  ],
};

export const sharedTest = {
  environment: "node" as const,
  // The Node binary that runs these suites. Specs read it with inject(), because
  // the oxlint unit override bans the process global.
  provide: { nodeBinary: process.execPath },
  // 30s budget: suite growth plus coverage load contends the slowest pickle past the 5s default; isolated runs pass, so this is load, not a hang.
  testTimeout: 30_000,
};
