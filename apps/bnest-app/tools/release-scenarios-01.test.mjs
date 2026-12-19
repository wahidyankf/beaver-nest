import test, { beforeEach } from "node:test";

import { toolSource, releaseModules } from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";

import assert from "node:assert/strict";

import { gateManifest, boundedReleaseEnvironment } from "./release.mjs";

import { readFileSync, writeFileSync } from "node:fs";

import { slots, caddyfile } from "./caddy-config.mjs";
import { slotOf } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

await test("installs both lock-bound dependency sets before compiling an artifact", () => {
  const source = toolSource(
    "deployment.mjs",
    "deployment-slots.mjs",
    "deployment-release.mjs",
  );
  const nodeInstall = source.indexOf(
    'run("pnpm", ["install", "--frozen-lockfile"]',
  );
  const mixInstall = source.indexOf(
    'run("mix", ["deps.get", "--only", "prod", "--check-locked"]',
  );
  const compile = source.indexOf('run("mix", ["compile"]');

  assert.ok(nodeInstall !== -1);
  assert.ok(mixInstall > nodeInstall);
  assert.ok(compile > mixInstall);
});

await test("owns one fixed uncached gate manifest without duplicate application quick work", () => {
  assert.deepEqual(
    gateManifest.map(({ id }) => id),
    [
      "bnest-quick",
      "bnest-integration",
      "be-e2e-quick",
      "fe-e2e-quick",
      "release-recovery-e2e",
      "release-load-e2e",
      "release-family-chat-e2e",
      "repository",
    ],
  );
  assert.ok(
    gateManifest.every(({ arguments: commandArguments }) =>
      commandArguments.includes("--skip-nx-cache"),
    ),
  );
  // Each gate's `-p` project must be a real Nx project. `bnest-app-e2e` was
  // split into `bnest-app-be-e2e`/`bnest-app-fe-e2e`, and a prior version of
  // this manifest kept pointing at the deleted merged project name -- this
  // test's own assertions did not previously check the `-p` argument at
  // all, so that regression passed silently until a documentation audit
  // caught it. Assert every gate's project explicitly now.
  assert.deepEqual(
    gateManifest.map(({ arguments: commandArguments }) => commandArguments[2]),
    [
      "bnest-app",
      "bnest-app",
      "bnest-app-be-e2e",
      "bnest-app-fe-e2e",
      "bnest-app-fe-e2e",
      "bnest-app-fe-e2e",
      "bnest-app-fe-e2e",
      "rhino-consumer",
    ],
  );
  // A quick gate names its Nx target second to last.
  const targetFromEnd = -2;
  assert.equal(
    gateManifest
      .find(({ id }) => id === "be-e2e-quick")
      ?.arguments.at(targetFromEnd),
    "test:release-quick",
  );
  assert.equal(
    gateManifest
      .find(({ id }) => id === "fe-e2e-quick")
      ?.arguments.at(targetFromEnd),
    "test:release-quick",
  );
  const recoveryGrep = ["--grep", "An automatic LiveView reconnect"];
  assert.deepEqual(
    gateManifest
      .find(({ id }) => id === "release-recovery-e2e")
      ?.arguments.slice(-recoveryGrep.length),
    recoveryGrep,
  );
});

await test("isolates release gates from production runtime configuration", () => {
  const environment = boundedReleaseEnvironment({
    BNEST_DEPLOY_COOKIE_FILE: "/synthetic/cookie",
    BNEST_DEPLOY_ROOT: "/synthetic/deployment",
    BNEST_DEPLOY_SECRET_KEY_BASE_FILE: "/synthetic/key-base",
    BNEST_DEPLOY_WORKTREE: "/synthetic/worktree",
    BNEST_PRODUCTION_ORIGIN: "https://service.example",
    BNEST_RUNTIME_ROOT: "/synthetic/production-data",
    PATH: "/synthetic/bin",
    PHX_HOST: "service.example",
    PORT: "4001",
    RELEASE_COOKIE: "synthetic-cookie",
    SECRET_KEY_BASE: "synthetic-key-base",
  });

  assert.equal(environment["ERL_FLAGS"], "+S 4:4");
  assert.equal(environment["PATH"], "/synthetic/bin");
  for (const name of [
    "BNEST_DEPLOY_ROOT",
    "BNEST_RUNTIME_ROOT",
    "BNEST_DEPLOY_COOKIE_FILE",
    "BNEST_DEPLOY_SECRET_KEY_BASE_FILE",
    "BNEST_DEPLOY_WORKTREE",
    "BNEST_PRODUCTION_ORIGIN",
    "RELEASE_COOKIE",
    "SECRET_KEY_BASE",
    "PHX_HOST",
    "PORT",
  ]) {
    assert.equal(environment[name], undefined);
  }
});

await test("passes explicit health inputs to the release monitor", () => {
  const source = toolSource(...releaseModules);
  assert.match(source, /"release",\s*"monitor"/u);
  assert.match(
    source,
    /"--health-url",\s*"http:\/\/127\.0\.0\.1:4100\/health\/ready"/u,
  );
  assert.match(source, /"--routed-origin",\s*host\.productionOrigin/u);
  for (const port of ["4000", "4001", "4100"]) {
    assert.match(source, new RegExp(`"--service-port",\\s*"${port}"`, "u"));
  }
  assert.match(source, /const capacityExitStatus = 75;/u);
  assert.match(
    source,
    /assessment\.status === capacityExitStatus\s*\?\s*"capacity"\s*:\s*"continuity"/u,
  );
});

await test("enables account identity cutover in every managed slot", () => {
  const source = toolSource(
    "deployment.mjs",
    "deployment-slots.mjs",
    "deployment-release.mjs",
    "launchd.mjs",
  );
  assert.match(source, /BNEST_IDENTITY_CUTOVER: "true"/u);
});

await test("passes the existing runtime VAPID values to every managed slot", () => {
  // Deployment passes the existing runtime VAPID values to both slots
  // unconditionally, since `config/runtime.exs` raises in `:prod` on every
  // boot when these are absent -- a candidate that launchd starts without
  // them never becomes ready. `launchAgent`'s `variables` object is a
  // hard-coded allowlist (unlike a plain `...process.env` spread), so a key
  // missing from it here is a key the launchd-managed process never receives.
  const source = toolSource(
    "deployment.mjs",
    "deployment-slots.mjs",
    "deployment-release.mjs",
    "launchd.mjs",
  );
  assert.match(
    source,
    /requiredEnvironment\(\s*"BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE"/u,
  );
  assert.match(
    source,
    /requiredEnvironment\(\s*"BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE"/u,
  );
  assert.match(source, /requiredWebPushSubject\(ctx\)/u);
  assert.match(
    source,
    /BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE: webPushPublicKeyFile/u,
  );
  assert.match(
    source,
    /BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE: webPushPrivateKeyFile/u,
  );
  assert.match(source, /BNEST_WEB_PUSH_SUBJECT: webPushSubject/u);
});

await test("converges the backup schedule and push retention once after old-slot drain", () => {
  // Tech-doc 009 ("Backup Schedule Migration"): "After the compatibility
  // revision is routed and every runnable slot supports the new Backup
  // service, managed release calls a public Scheduler operation that
  // force-converges this key once"; and push retention "becomes enabled
  // only after old-slot drain." `release.mjs` must call this once
  // `drainAndCleanup` (which retires the prior slot) has actually returned,
  // and `deployment.mjs` must route it to the real `FamilyChat` migration
  // function rather than raw SQL (tech-doc 009's Service Boundaries: release
  // tooling never constructs raw retention SQL).
  const releaseSource = toolSource(...releaseModules);
  const drainIndex = releaseSource.indexOf("await host.drainAndCleanup(");
  const convergeIndex = releaseSource.indexOf("await host.convergeAfterDrain(");
  assert.ok(drainIndex !== -1);
  assert.ok(convergeIndex > drainIndex);
  assert.match(
    releaseSource,
    /host\.deployment\(\s*"release:converge",\s*\["--revision", revision\]\)/u,
  );

  const deploymentSource = toolSource(
    "deployment.mjs",
    "deployment-slots.mjs",
    "deployment-release.mjs",
  );
  assert.match(deploymentSource, /case "release:converge":/u);
  assert.match(
    deploymentSource,
    /BnestApp\.Release\.Migrations\.FamilyChat\.converge_after_drain!\(\)/u,
  );
});

await test("never configures a nonzero Caddy stream-close delay while keeping the shutdown grace period", () => {
  // Family Chat plan requirement (tech-doc 007/009): a nonzero
  // `stream_close_delay` would keep a browser's WebSocket bound to the
  // unloaded prior proxy config for the whole delay, defeating the
  // "old socket closes; reconnect <=10s" release invariant, since Blue/Green
  // slots are independent `RELEASE_DISTRIBUTION=none` processes that never
  // share PubSub. `grace_period` is a different, required directive (HTTP
  // server shutdown during Caddy config changes/process stop) and must stay.
  // The deployment tool writes the configuration `caddy-config.mjs` builds.
  const source = readFileSync(
    new URL("caddy-config.mjs", import.meta.url),
    "utf8",
  );
  const deploymentSource = toolSource(
    "deployment.mjs",
    "deployment-slots.mjs",
    "deployment-release.mjs",
  );
  assert.match(
    deploymentSource,
    /import \{ caddyfile, slots \} from "\.\/caddy-config\.mjs";/u,
  );
  assert.doesNotMatch(deploymentSource, /stream_close_delay/u);
  assert.doesNotMatch(source, /stream_close_delay/u);
  assert.match(source, /grace_period 5m/u);
});

await test("routes a replacement handshake only to the promoted slot's port, never the prior slot's", () => {
  // The promoted slot's health-checked configuration names exactly one upstream: the promoted
  // slot's own port. The prior slot stays warm but receives no routed handshake, so its port
  // must not appear anywhere in the configuration.
  for (const promoted of Object.keys(slots)) {
    const prior = Object.keys(slots).find((slot) => slot !== promoted);
    const config = caddyfile(slotOf(promoted), true);
    const upstreams = [
      ...config.matchAll(/reverse_proxy\s+(?<upstream>\S+)/gu),
    ].map((match) => match.groups?.["upstream"]);

    assert.deepEqual(upstreams, [`127.0.0.1:${slots[slotOf(promoted)]}`]);
    assert.doesNotMatch(config, new RegExp(`:${slots[slotOf(prior)]}\\b`, "u"));
  }
});

await test("denies the testing control path and strips its header in every generated Caddyfile", () => {
  // ADR 001 section 2, second layer: the compile-time gate already answers 404,
  // and Caddy also refuses `/__bnest_testing` and `/__bnest_testing/*` with 404
  // and removes the `x-bnest-testing` header before the request reaches the
  // upstream slot. A `/*` path matcher does not match the bare path.
  for (const slot of Object.keys(slots)) {
    for (const healthChecked of [true, false]) {
      const config = caddyfile(slotOf(slot), healthChecked);
      const proxy = config.indexOf("\treverse_proxy ");
      assert.match(
        config,
        /^\t@bnest_testing path \/__bnest_testing \/__bnest_testing\/\*$/mu,
        `${slot} ${healthChecked}: matcher`,
      );
      const deny = config.indexOf("\trespond @bnest_testing 404\n");
      assert.ok(deny !== -1 && deny < proxy, `${slot}: 404 before the proxy`);
      const strip = config.indexOf("\t\theader_up -X-Bnest-Testing\n");
      assert.ok(strip > proxy, `${slot}: header stripped inside the proxy`);
    }
  }
});
