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
import path from "node:path";
import { tmpdir, homedir } from "node:os";
import { asText, bufferOf, violationsOf } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

await test("the test-build beam fixture holds no local path in any chunk, compressed or not", () => {
  const needles = [
    ["a home directory prefix", "/home/"],
    ["a macOS home prefix", "/Users/"],
    ["the local home directory", homedir()],
  ].filter(([, value]) => asText(value).length > 1);
  for (const buffer of beamScanBuffers(readFileSync(realTestBeam))) {
    const text = buffer.toString("latin1");
    for (const [label, value] of needles) {
      assert.equal(
        text.includes(asText(value)),
        false,
        `fixture holds ${label}`,
      );
    }
  }
});

await test("refuses a real compiled test-build beam by its module name", async () => {
  const { auditReleaseArtifact } = await loadArtifactAudit();
  // A BEAM file opens with the FOR1 form tag, a four-byte length, and the BEAM type tag.
  const tagBytes = 4;
  const typeTagOffset = 8;
  const beam = readFileSync(realTestBeam);
  assert.equal(beam.toString("latin1", 0, tagBytes), "FOR1");
  assert.equal(
    beam.toString("latin1", typeTagOffset, typeTagOffset + tagBytes),
    "BEAM",
  );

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

await test("reports a router beam that cannot be read as a violation that names the file", async () => {
  const { auditReleaseArtifact, ReleaseArtifactAuditError } =
    await loadArtifactAudit();
  const routerLabel = "lib/bnest_app-0.1.0/ebin/Elixir.BnestAppWeb.Router.beam";
  // Forty bytes end the synthetic beam inside its first chunk.
  const truncatedLength = 40;
  const cases = {
    "a chunk longer than the file": [
      syntheticBeam({ atoms: ["Elixir.BnestAppWeb.Router"] }).subarray(
        0,
        truncatedLength,
      ),
      "truncated chunk",
    ],
    "no FOR1 or BEAM header": [
      Buffer.from("synthetic text that is not a beam file"),
      "missing FOR1/BEAM header",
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
          `${routerLabel}: unreadable BEAM file (${asText(reason)})`,
        ),
      caseName,
    );
  }
});

// @scenario specs/apps/bnest/app-be/behaviours/release_and_deploy.feature: release refuses a built artifact that carries test-only code
await test("auditBuiltArtifact refuses a dirty artifact as an artifact error and logs the violation", async () => {
  const { auditBuiltArtifact, ReleaseError } = await loadRelease();
  const parent = mkdtempSync(path.join(tmpdir(), "bnest-build-audit-"));
  /** @type {string[]} */
  const logged = [];

  try {
    const dirty = syntheticRelease(path.join(parent, "dirty"), {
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
    rmSync(parent, { force: true, recursive: true });
  }
});
