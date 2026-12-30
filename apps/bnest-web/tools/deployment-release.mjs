// Release commands for deployment.mjs: the proxy install, the release build, and the migration
// and convergence runs. Each command takes the context deployment.mjs builds.

import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

import { caddyfile } from "./caddy-config.mjs";
import {
  requiredProductionOrigin,
  requiredRevision,
} from "./deployment-slots.mjs";
import { writeAtomic, inside } from "./deployment-support.mjs";

/** @typedef {import("./deployment-context.mjs").DeploymentContext} DeploymentContext */

// The folder a release builds from, relative to the worktree it builds. A revision from before the
// rename keeps its source under the pre-rename folder, so a rollback to it needs that fallback. Remove
// the fallback only after no rollback target predates the rename.
const CURRENT_RELEASE_SOURCE = "apps/bnest-web";
const PRE_RENAME_RELEASE_SOURCE = "apps/bnest-app";

/**
 * The folder inside the built worktree that the build runs from. The current folder wins; the pre-rename
 * folder is read only when the worktree predates the rename. A worktree with neither fails closed.
 * @param {DeploymentContext} ctx
 * @param {string} worktree
 * @returns {string}
 */
export function releaseSourceFolder(ctx, worktree) {
  for (const folder of [CURRENT_RELEASE_SOURCE, PRE_RENAME_RELEASE_SOURCE]) {
    const candidate = path.join(worktree, folder);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  ctx.fail(
    `Built revision has neither ${CURRENT_RELEASE_SOURCE} nor ${PRE_RENAME_RELEASE_SOURCE}; the release refuses to build.`,
  );
}

/**
 * @param {DeploymentContext} ctx
 */
export function installProxy(ctx) {
  ctx.service.ensureCaddy();
  mkdirSync(ctx.paths.logs, { recursive: true });
  const deploymentState = ctx.state();
  writeAtomic(
    ctx.paths.config,
    caddyfile(deploymentState.activeSlot, deploymentState.healthChecked),
  );
  ctx.run(ctx.caddyBinary(), ["fmt", "--overwrite", ctx.paths.config]);
  ctx.run(ctx.caddyBinary(), [
    "validate",
    "--config",
    ctx.paths.config,
    "--adapter",
    "caddyfile",
  ]);
  ctx.service.installCaddyService();

  process.stdout.write(
    `Caddy is managed at 127.0.0.1:4100 for ${deploymentState.activeSlot}.\n`,
  );
}

/**
 * @param {DeploymentContext} ctx
 */
export function buildRelease(ctx) {
  const worktree = ctx.requiredEnvironment("BNEST_DEPLOY_WORKTREE");
  // The checkout itself is inside itself, so equality is refused too: the build
  // would otherwise write into the tree that release:run must keep clean.
  if (inside(ctx.repositoryRoot, worktree)) {
    ctx.fail("BNEST_DEPLOY_WORKTREE must be an isolated Git worktree.");
  }

  const revision = ctx.output("git", ["-C", worktree, "rev-parse", "HEAD"]);
  const buildPath = path.join(ctx.deploymentRoot, "build", revision);
  const source = releaseSourceFolder(ctx, worktree);
  const release = path.join(buildPath, "rel", "bnest_app");
  const destination = path.join(ctx.paths.releases, revision);

  if (existsSync(destination)) {
    ctx.fail(
      `Release ${revision} already exists; refuse to overwrite an immutable artifact.`,
    );
  }

  ctx.run("pnpm", ["install", "--frozen-lockfile"], {
    cwd: worktree,
    env: process.env,
  });
  ctx.run("mix", ["deps.get", "--only", "prod", "--check-locked"], {
    cwd: source,
    env: { ...process.env, MIX_BUILD_PATH: buildPath, MIX_ENV: "prod" },
  });
  ctx.run("mix", ["compile"], {
    cwd: source,
    env: { ...process.env, MIX_BUILD_PATH: buildPath, MIX_ENV: "prod" },
  });
  ctx.run("mix", ["assets.deploy"], {
    cwd: source,
    env: { ...process.env, MIX_BUILD_PATH: buildPath, MIX_ENV: "prod" },
  });
  ctx.run("mix", ["release", "--overwrite"], {
    cwd: source,
    env: { ...process.env, MIX_BUILD_PATH: buildPath, MIX_ENV: "prod" },
  });
  ctx.service.copyRelease(release, destination);

  process.stdout.write(`${revision}\n`);
}

/**
 * @param {DeploymentContext} ctx
 */
export function migrateRelease(ctx) {
  const revision = requiredRevision(ctx);
  const runtimeRoot = ctx.requiredEnvironment("BNEST_RUNTIME_ROOT");
  const cookieFile = ctx.requiredEnvironment("BNEST_DEPLOY_COOKIE_FILE");
  const secretKeyBaseFile = ctx.requiredEnvironment(
    "BNEST_DEPLOY_SECRET_KEY_BASE_FILE",
  );
  const productionOrigin = requiredProductionOrigin(ctx);
  const release = path.join(ctx.paths.releases, revision);
  if (!existsSync(release)) {
    ctx.fail(`Release ${revision} does not exist.`);
  }

  ctx.run(
    path.join(release, "bin", "bnest_app"),
    [
      "eval",
      "BnestApp.Release.Migrations.PersistentSchedules.apply_and_verify!(DateTime.utc_now())",
    ],
    {
      env: {
        ...process.env,
        BNEST_COOKIE_SECURE: "true",
        BNEST_RUNTIME_ROOT: runtimeRoot,
        BNEST_STABLE: "true",
        PHX_HOST: productionOrigin.host,
        RELEASE_COOKIE: ctx.readFileSync(cookieFile, "utf8").trim(),
        RELEASE_DISTRIBUTION: "none",
        SECRET_KEY_BASE: ctx.readFileSync(secretKeyBaseFile, "utf8").trim(),
      },
    },
  );
}

// Tech-doc 009 ("Backup Schedule Migration"): "After the compatibility
// revision is routed and every runnable slot supports the new Backup
// service, managed release calls a public Scheduler operation that
// force-converges this key once"; and push retention "becomes enabled only
// after old-slot drain." Run once, after `deploy:retire` of the prior slot
// (release.mjs's `drainAndCleanup`), against the newly-routed release's own
// artifact, the same bare-`eval` shape as `migrateRelease` above.
/**
 * @param {DeploymentContext} ctx
 */
export function convergeRelease(ctx) {
  const revision = requiredRevision(ctx);
  const runtimeRoot = ctx.requiredEnvironment("BNEST_RUNTIME_ROOT");
  const cookieFile = ctx.requiredEnvironment("BNEST_DEPLOY_COOKIE_FILE");
  const secretKeyBaseFile = ctx.requiredEnvironment(
    "BNEST_DEPLOY_SECRET_KEY_BASE_FILE",
  );
  const productionOrigin = requiredProductionOrigin(ctx);
  const release = path.join(ctx.paths.releases, revision);
  if (!existsSync(release)) {
    ctx.fail(`Release ${revision} does not exist.`);
  }

  ctx.run(
    path.join(release, "bin", "bnest_app"),
    ["eval", "BnestApp.Release.Migrations.FamilyChat.converge_after_drain!()"],
    {
      env: {
        ...process.env,
        BNEST_COOKIE_SECURE: "true",
        BNEST_RUNTIME_ROOT: runtimeRoot,
        BNEST_STABLE: "true",
        PHX_HOST: productionOrigin.host,
        RELEASE_COOKIE: ctx.readFileSync(cookieFile, "utf8").trim(),
        RELEASE_DISTRIBUTION: "none",
        SECRET_KEY_BASE: ctx.readFileSync(secretKeyBaseFile, "utf8").trim(),
      },
    },
  );
}
