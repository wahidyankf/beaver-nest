import test, { beforeEach } from "node:test";
import {
  loadArtifactAudit,
  withTempRelease,
  syntheticBeam,
  beamScanBuffers,
  realTestBeam,
  loadRelease,
  syntheticRelease,
} from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, homedir } from "node:os";
import { asText, bufferOf, violationsOf } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

test("the test-build beam fixture holds no local path in any chunk, compressed or not", () => {
  const needles = [
    ["a home directory prefix", "/home/"],
    ["a macOS home prefix", "/Users/"],
    ["the local home directory", homedir()],
  ].filter(([, value]) => asText(value).length > 1);
  for (const buffer of beamScanBuffers(readFileSync(realTestBeam))) {
    const text = buffer.toString("latin1");
    for (const [label, value] of needles)
      assert.equal(
        text.includes(asText(value)),
        false,
        `fixture holds ${label}`,
      );
  }
});

test("refuses a real compiled test-build beam by its module name", async () => {
  const { auditReleaseArtifact } = await loadArtifactAudit();
  const beam = readFileSync(realTestBeam);
  assert.equal(beam.toString("latin1", 0, 4), "FOR1");
  assert.equal(beam.toString("latin1", 8, 12), "BEAM");

  assert.throws(
    () =>
      withTempRelease((root) => auditReleaseArtifact(root), {
        beams: { "Elixir.BnestApp.Test.Contracts.beam": beam },
      }),
    (error) =>
      violationsOf(error).includes(
        "lib/bnest_app-0.1.0/ebin/Elixir.BnestApp.Test.Contracts.beam: test-only module",
      ),
  );
});

test("reports a router beam that cannot be read as a violation that names the file", async () => {
  const { auditReleaseArtifact, ReleaseArtifactAuditError } =
    await loadArtifactAudit();
  const routerLabel = "lib/bnest_app-0.1.0/ebin/Elixir.BnestAppWeb.Router.beam";
  const cases = {
    "no FOR1 or BEAM header": [
      Buffer.from("synthetic text that is not a beam file"),
      "missing FOR1/BEAM header",
    ],
    "a chunk longer than the file": [
      syntheticBeam({ atoms: ["Elixir.BnestAppWeb.Router"] }).subarray(0, 40),
      "truncated chunk",
    ],
  };

  for (const [caseName, [router, reason]] of Object.entries(cases)) {
    assert.throws(
      () =>
        withTempRelease((root) => auditReleaseArtifact(root), {
          router: bufferOf(router),
        }),
      (error) =>
        error instanceof ReleaseArtifactAuditError &&
        error.violations.includes(
          `${routerLabel}: unreadable BEAM file (${reason})`,
        ),
      caseName,
    );
  }
});

// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: release refuses a built artifact that carries test-only code
test("auditBuiltArtifact refuses a dirty artifact as an artifact error and logs the violation", async () => {
  const { auditBuiltArtifact, ReleaseError } = await loadRelease();
  const parent = mkdtempSync(join(tmpdir(), "bnest-build-audit-"));
  /** @type {string[]} */
  const logged = [];

  try {
    const dirty = syntheticRelease(join(parent, "dirty"), {
      beams: {
        "Elixir.BnestApp.TestInstance.beam": syntheticBeam({
          atoms: ["Elixir.BnestApp.TestInstance"],
        }),
      },
    });

    assert.throws(
      () => auditBuiltArtifact(dirty, (message) => logged.push(message)),
      (error) =>
        error instanceof ReleaseError &&
        error.category === "artifact" &&
        error.message === "Release artifact failed the testing-module audit",
    );
    assert.equal(logged.length, 1);
    assert.match(
      asText(logged[0]),
      /Elixir\.BnestApp\.TestInstance\.beam: test-only module/u,
    );
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
