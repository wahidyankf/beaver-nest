// Blue/green slot commands for deployment.mjs: waiting for readiness, preparing, promoting,
// rolling back, and reporting a slot. Each command takes the context deployment.mjs builds.

import {
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import nodePath from "node:path";

import { caddyfile, slots } from "./caddy-config.mjs";
import { isRecord, writeAtomic } from "./deployment-support.mjs";
import { normalizeProductionOrigin } from "./production-origin.mjs";
import { messageOf } from "./release-errors.mjs";

/** @typedef {import("./deployment-context.mjs").DeploymentContext} DeploymentContext */

/**
 * @param {DeploymentContext} ctx
 * @param {string} name
 * @returns {string | undefined}
 */
export function argumentValue(ctx, name) {
  const index = ctx.commandArguments.indexOf(name);
  return index === -1 ? undefined : ctx.commandArguments[index + 1];
}

/**
 * The --revision value a release or slot command needs; an absent or empty value is refused.
 * @param {DeploymentContext} ctx
 * @returns {string}
 */
export function requiredRevision(ctx) {
  const revision = argumentValue(ctx, "--revision");
  if (!revision) {
    ctx.fail("--revision is required; run release:build first.");
  }
  return revision;
}

/**
 * @param {DeploymentContext} ctx
 * @returns {import("./caddy-config.mjs").Slot}
 */
export function requiredSlot(ctx) {
  const index = ctx.commandArguments.indexOf("--slot");
  const slot = index === -1 ? undefined : ctx.commandArguments[index + 1];
  if (slot !== "blue" && slot !== "green") {
    ctx.fail("--slot must be blue or green.");
  }
  return slot;
}

/**
 * @param {DeploymentContext} ctx
 * @returns {ReturnType<typeof normalizeProductionOrigin>}
 */
export function requiredProductionOrigin(ctx) {
  const value = process.env["BNEST_PRODUCTION_ORIGIN"];
  if (!value) {
    ctx.fail("BNEST_PRODUCTION_ORIGIN must identify the routed HTTPS origin.");
  }
  try {
    return normalizeProductionOrigin(value);
  } catch (error) {
    ctx.fail(String(messageOf(error)));
  }
}

/**
 * @param {DeploymentContext} ctx
 * @returns {string}
 */
export function requiredWebPushSubject(ctx) {
  const value = process.env["BNEST_WEB_PUSH_SUBJECT"];
  if (!value) {
    ctx.fail("BNEST_WEB_PUSH_SUBJECT must be a mailto: or https: contact.");
  }
  return value;
}

/**
 * @param {DeploymentContext} ctx
 * @param {import("./caddy-config.mjs").Slot} slot
 * @returns {string}
 */
export function slotMetadataPath(ctx, slot) {
  return nodePath.join(ctx.paths.slots, `${slot}.json`);
}

/**
 * @param {DeploymentContext} ctx
 * @param {import("./caddy-config.mjs").Slot} slot
 * @returns {string}
 */
export function preparedRevision(ctx, slot) {
  const path = slotMetadataPath(ctx, slot);
  if (!existsSync(path)) {
    ctx.fail(`${slot} has not been prepared.`);
  }

  try {
    /** @type {unknown} */
    const parsed = JSON.parse(ctx.readFileSync(path, "utf8"));
    const revision = isRecord(parsed) ? parsed["revision"] : undefined;
    if (typeof revision !== "string" || revision.length === 0) {
      throw new Error("invalid revision");
    }
    return revision;
  } catch {
    ctx.fail(`${slot} preparation metadata is unreadable.`);
  }
}

// Exported through the tool so the promotion scenario can inject a clock
// and a curl double: the slot answers with the revision header at once and
// the wait ends, or it never does and the wait fails after 60 seconds.
const readinessTimeoutMs = 60_000;

/**
 * @param {DeploymentContext} ctx
 * @param {import("./caddy-config.mjs").Slot} slot
 * @param {string} revision
 */
export function awaitReady(ctx, slot, revision) {
  const deadline = ctx.now() + readinessTimeoutMs;
  while (ctx.now() < deadline) {
    const result = ctx.spawnSync(
      "curl",
      [
        "-fsS",
        "--max-time",
        "2",
        "-D",
        "-",
        "-o",
        "/dev/null",
        `http://127.0.0.1:${slots[slot]}/health/ready`,
      ],
      {
        encoding: "utf8",
      },
    );
    const revisionHeader = `x-bnest-revision: ${revision}`.toLowerCase();
    if (
      result.status === 0 &&
      result.stdout.toLowerCase().split(/\r?\n/u).includes(revisionHeader)
    ) {
      return;
    }
    ctx.sleep();
  }
  ctx.fail(`${slot} did not become ready within 60 seconds.`);
}

// The status JSON is pretty-printed with this indent.
const statusIndent = 2;

/**
 * @param {DeploymentContext} ctx
 */
export function printStatus(ctx) {
  const deploymentState = ctx.state();
  const probe = deploymentState.healthChecked ? "/health/ready" : "/login";
  const result = ctx.spawnSync(
    "curl",
    [
      "-sS",
      "--max-time",
      "3",
      "-o",
      "/dev/null",
      "-w",
      "%{http_code}",
      `http://127.0.0.1:4100${probe}`,
    ],
    {
      encoding: "utf8",
    },
  );
  const httpStatus = result.stdout.trim() || null;
  const caddyReady = result.status === 0 && httpStatus === "200";

  process.stdout.write(
    `${JSON.stringify(
      {
        activeRevision: deploymentState.activeRevision,
        activeSlot: deploymentState.activeSlot,
        caddyReady,
        httpStatus,
        previousRevision: deploymentState.previousRevision ?? null,
        previousSlot: deploymentState.previousSlot ?? null,
        probe,
      },
      null,
      statusIndent,
    )}\n`,
  );

  if (!caddyReady) {
    process.exitCode = 1;
  }
}

/**
 * @param {DeploymentContext} ctx
 * @param {import("./caddy-config.mjs").Slot} slot
 */
export function prepareSlot(ctx, slot) {
  const revision = requiredRevision(ctx);
  const runtimeRoot = ctx.requiredEnvironment("BNEST_RUNTIME_ROOT");
  const cookie = ctx.requiredEnvironment("BNEST_DEPLOY_COOKIE_FILE");
  const secretKeyBase = ctx.requiredEnvironment(
    "BNEST_DEPLOY_SECRET_KEY_BASE_FILE",
  );
  const webPushPublicKey = ctx.requiredEnvironment(
    "BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE",
  );
  const webPushPrivateKey = ctx.requiredEnvironment(
    "BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE",
  );
  const webPushSubject = requiredWebPushSubject(ctx);
  const productionOrigin = requiredProductionOrigin(ctx);
  const release = nodePath.join(ctx.paths.releases, revision);
  if (!existsSync(release)) {
    ctx.fail(`Release ${revision} does not exist.`);
  }

  const logPath = nodePath.join(ctx.paths.logs, `${slot}.log`);
  const errorPath = nodePath.join(ctx.paths.logs, `${slot}.error.log`);
  mkdirSync(ctx.paths.logs, { recursive: true });

  // The adapter writes the slot's service definition and starts it.
  ctx.service.installSlotService(slot, {
    cookieFile: cookie,
    errorPath,
    logPath,
    productionHost: productionOrigin.host,
    release,
    revision,
    runtimeRoot,
    secretKeyBaseFile: secretKeyBase,
    webPushPrivateKeyFile: webPushPrivateKey,
    webPushPublicKeyFile: webPushPublicKey,
    webPushSubject,
  });
  awaitReady(ctx, slot, revision);
  writeAtomic(slotMetadataPath(ctx, slot), `${JSON.stringify({ revision })}\n`);
}

/**
 * @param {DeploymentContext} ctx
 * @param {import("./caddy-config.mjs").Slot} slot
 */
export function promoteSlot(ctx, slot) {
  const revision = preparedRevision(ctx, slot);
  awaitReady(ctx, slot, revision);
  const current = ctx.state();
  if (current.activeSlot === slot) {
    ctx.fail(`${slot} is already active.`);
  }

  // The candidate sits beside the live Caddyfile, so the final rename stays on
  // one filesystem. The OS temp directory can be another filesystem, where
  // rename fails with EXDEV. The finally block removes a candidate that was not
  // installed.
  const temporary = nodePath.join(
    nodePath.dirname(ctx.paths.config),
    `.Caddyfile.${slot}.${process.pid}.tmp`,
  );
  try {
    writeFileSync(temporary, caddyfile(slot, true), {
      encoding: "utf8",
      mode: 0o600,
    });
    ctx.run(ctx.caddyBinary(), ["fmt", "--overwrite", temporary]);
    ctx.run(ctx.caddyBinary(), [
      "validate",
      "--config",
      temporary,
      "--adapter",
      "caddyfile",
    ]);
    ctx.run(ctx.caddyBinary(), [
      "reload",
      "--config",
      temporary,
      "--adapter",
      "caddyfile",
    ]);
    renameSync(temporary, ctx.paths.config);
  } finally {
    rmSync(temporary, { force: true });
  }
  writeAtomic(
    ctx.paths.state,
    `${JSON.stringify({
      activeRevision: revision,
      activeSlot: slot,
      healthChecked: true,
      previousRevision: current.activeRevision,
      previousSlot: current.activeSlot,
    })}\n`,
  );
  printStatus(ctx);
}

/**
 * @param {DeploymentContext} ctx
 */
export function rollback(ctx) {
  const current = ctx.state();
  if (!current.previousSlot) {
    ctx.fail("No previous slot is available for rollback.");
  }
  promoteSlot(ctx, current.previousSlot);
}
