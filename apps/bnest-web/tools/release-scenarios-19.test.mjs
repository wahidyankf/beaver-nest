import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  withEnvironment,
  systemdEnvironment,
} from "./release-test-support-06.mjs";
import {
  readFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  systemdRoot,
  curlLog,
  caddyBin,
  systemdBin,
  systemdLog,
} from "./release-test-support-05.mjs";
import path from "node:path";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

await test("systemd caddy: installs the pinned Caddy tarball after its sha512 check, never through brew", () => {
  // The pin is read from beaver-nest's CI workflow, which is the one place it
  // is kept; the adapter must carry the same version and digest, and check the
  // digest before anything is extracted or installed.
  const source = ["./systemd.mjs", "./systemd-caddy.mjs"]
    .map((name) => readFileSync(new URL(name, import.meta.url), "utf8"))
    .join("\n");
  const workflow = readFileSync(
    new URL(
      "../../../.github/workflows/scheduled-quality-gates.yml",
      import.meta.url,
    ),
    "utf8",
  );
  const digest = /CADDY_LINUX_AMD64_SHA512: "(?<digest>[0-9a-f]{128})"/u.exec(
    workflow,
  )?.groups?.["digest"];
  const version = /CADDY_VERSION: "(?<version>[0-9.]+)"/u.exec(workflow)
    ?.groups?.["version"];
  assert.ok(digest, "the workflow pins a Caddy sha512");
  assert.ok(version, "the workflow pins a Caddy version");
  assert.ok(source.includes(digest), "the adapter pins the workflow's sha512");
  assert.ok(
    source.includes(version),
    "the adapter pins the workflow's version",
  );

  const check = source.search(/createHash\("sha512"\)/u);
  const extract = source.indexOf('"tar"');
  assert.ok(check >= 0, "the adapter computes a sha512 digest");
  assert.ok(extract > check, "the digest is checked before extraction");
  assert.doesNotMatch(source, /"brew"/u);
});

await test("systemd caddy: refuses a download that does not match the pinned digest and installs nothing", async () => {
  const home = path.join(systemdRoot, "caddy-home");
  mkdirSync(home, { recursive: true });
  rmSync(curlLog, { force: true });
  await withEnvironment(
    systemdEnvironment({
      HOME: home,
      PATH: `${caddyBin}:${systemdBin}:${process.env["PATH"]}`,
    }),
    async () => {
      const systemd = await import("./systemd.mjs");
      assert.throws(
        () => systemd.ensureCaddy("x64"),
        /does not match its pinned sha512/u,
      );
      assert.match(readFileSync(curlLog, "utf8"), /--output/u);
      assert.equal(existsSync(systemd.caddyBinary()), false);
    },
  );
});

await test("systemd caddy: names the host architecture and downloads nothing outside linux x64", async () => {
  const home = path.join(systemdRoot, "caddy-architecture-home");
  mkdirSync(home, { recursive: true });
  rmSync(curlLog, { force: true });
  await withEnvironment(
    systemdEnvironment({
      HOME: home,
      PATH: `${caddyBin}:${systemdBin}:${process.env["PATH"]}`,
    }),
    async () => {
      const systemd = await import("./systemd.mjs");
      // The pinned archive is the linux amd64 build; any other host would fail
      // later, with an exec format error, so it is refused before any download.
      assert.throws(
        () => systemd.ensureCaddy("arm64"),
        /pinned for linux x64 only; this host is arm64/u,
      );
      assert.equal(existsSync(curlLog), false);
      assert.equal(existsSync(systemd.caddyBinary()), false);
    },
  );
});

await test("platform: darwin selects the launchd adapter", async () => {
  await withEnvironment(systemdEnvironment(), async () => {
    const { serviceAdapter } = await import("./service-adapter.mjs");
    assert.equal(serviceAdapter("darwin"), await import("./launchd.mjs"));
  });
});
