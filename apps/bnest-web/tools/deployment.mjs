// The blue/green deployment commands behind an injectable seam. The module's
// command-line behavior is unchanged: running it as a script checks the deploy
// root, picks the platform service adapter, and dispatches. Importing it runs
// nothing, so tests can build a tool with doubles through
// `createDeploymentTool` and assert each command's calls, files, and refusals
// without touching a host. Every seam defaults to the production implementation.
// The command bodies live in deployment-slots.mjs and deployment-release.mjs.
import { spawnSync as defaultSpawnSync } from "node:child_process";
import { readFileSync as defaultReadFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  buildRelease,
  convergeRelease,
  installProxy,
  migrateRelease,
} from "./deployment-release.mjs";
import {
  awaitReady,
  prepareSlot,
  printStatus,
  promoteSlot,
  requiredSlot,
  rollback,
} from "./deployment-slots.mjs";
import {
  deploymentRoot as defaultDeploymentRoot,
  fail as defaultFail,
  inside,
  output as defaultOutput,
  paths as defaultPaths,
  repositoryRoot as defaultRepositoryRoot,
  requiredEnvironment as defaultRequiredEnvironment,
  run as defaultRun,
  state as defaultState,
} from "./deployment-support.mjs";
import { serviceAdapter } from "./service-adapter.mjs";

/** @typedef {import("./deployment-context.mjs").DeploymentContext} DeploymentContext */

// The half-second pause between readiness probes. A seam so the promotion
// scenario can inject a clock without waiting out a real slot.
const probePauseMs = 500;

function defaultSleep() {
  Atomics.wait(
    new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)),
    0,
    0,
    probePauseMs,
  );
}

// The process.argv array holds node and the script before the command arguments.
const firstCommandArgument = 2;

// The platform picks one service adapter; an unsupported platform stops here,
// before any command runs or any file is written.
/**
 * @param {(message: string) => never} fail
 * @returns {import("./deployment-context.mjs").ServiceAdapter}
 */
function platformService(fail) {
  try {
    return serviceAdapter(process.platform);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

/**
 * The production spawn seam: node's spawnSync, typed for the string output the tool reads.
 * @param {string} command
 * @param {readonly string[]} args
 * @param {Readonly<{ encoding: "utf8" }>} options
 * @returns {import("node:child_process").SpawnSyncReturns<string>}
 */
function productionSpawn(command, args, options) {
  return defaultSpawnSync(command, args, options);
}

// Resolves every seam to its production default and binds the service adapter.
/**
 * @param {Partial<DeploymentContext>} [seams]
 * @returns {DeploymentContext}
 */
function buildContext({
  commandArguments = process.argv.slice(firstCommandArgument),
  deploymentRoot = defaultDeploymentRoot,
  fail = defaultFail,
  now = Date.now,
  output = defaultOutput,
  paths = defaultPaths,
  readFileSync = defaultReadFileSync,
  repositoryRoot = defaultRepositoryRoot,
  requiredEnvironment = defaultRequiredEnvironment,
  run = defaultRun,
  sleep = defaultSleep,
  spawnSync = productionSpawn,
  state = defaultState,
  service: serviceOverride,
} = {}) {
  const service = serviceOverride ?? platformService(fail);
  return {
    caddyBinary: () => service.caddyBinary(),
    commandArguments,
    deploymentRoot,
    fail,
    now,
    output,
    paths,
    readFileSync,
    repositoryRoot,
    requiredEnvironment,
    run,
    service,
    sleep,
    spawnSync,
    state,
  };
}

/**
 * @param {DeploymentContext} ctx
 */
function checkRoot(ctx) {
  if (inside(ctx.repositoryRoot, ctx.deploymentRoot)) {
    ctx.fail("BNEST_DEPLOY_ROOT must be outside the repository working tree.");
  }
}

/**
 * @param {DeploymentContext} ctx
 * @param {string | undefined} command
 */
function dispatch(ctx, command) {
  if (!command) {
    ctx.fail("Unknown deployment command: (missing)");
  }
  switch (command) {
    case "proxy:install": {
      installProxy(ctx);
      break;
    }
    case "proxy:status": {
      printStatus(ctx);
      break;
    }
    case "release:build": {
      buildRelease(ctx);
      break;
    }
    case "release:migrate": {
      migrateRelease(ctx);
      break;
    }
    case "release:converge": {
      convergeRelease(ctx);
      break;
    }
    case "deploy:prepare": {
      prepareSlot(ctx, requiredSlot(ctx));
      break;
    }
    case "deploy:promote": {
      promoteSlot(ctx, requiredSlot(ctx));
      break;
    }
    case "deploy:rollback": {
      rollback(ctx);
      break;
    }
    case "deploy:retire": {
      ctx.service.retireSlot(requiredSlot(ctx));
      break;
    }
    default: {
      ctx.fail(`Unknown deployment command: ${command}`);
    }
  }
}

// Builds the deployment commands over explicit seams. `service`, `run`,
// `spawnSync`, `readFileSync`, `state`, `paths` and the rest all default to
// the production implementation; the unit scenarios pass doubles and assert
// what each command called, wrote, or refused. Exported (rather than kept
// module-private) because the release scenarios must drive the commands behind
// doubles, the way `executeRelease` takes a host.
/**
 * @param {Partial<DeploymentContext>} [seams]
 * @returns {import("./deployment-context.mjs").DeploymentTool}
 */
export function createDeploymentTool(seams = {}) {
  const ctx = buildContext(seams);
  return {
    awaitReady: (slot, revision) => awaitReady(ctx, slot, revision),
    buildRelease: () => buildRelease(ctx),
    checkRoot: () => checkRoot(ctx),
    convergeRelease: () => convergeRelease(ctx),
    dispatch: (command) => dispatch(ctx, command),
    installProxy: () => installProxy(ctx),
    migrateRelease: () => migrateRelease(ctx),
    prepareSlot: (slot) => prepareSlot(ctx, slot),
    printStatus: () => printStatus(ctx),
    promoteSlot: (slot) => promoteSlot(ctx, slot),
    requiredSlot: () => requiredSlot(ctx),
    rollback: () => rollback(ctx),
  };
}

function main() {
  if (inside(defaultRepositoryRoot, defaultDeploymentRoot)) {
    defaultFail(
      "BNEST_DEPLOY_ROOT must be outside the repository working tree.",
    );
  }
  const [command, ...rest] = process.argv.slice(firstCommandArgument);
  createDeploymentTool({ commandArguments: rest }).dispatch(command);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
