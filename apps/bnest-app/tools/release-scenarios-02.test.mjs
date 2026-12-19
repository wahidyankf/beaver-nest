import test, { beforeEach } from "node:test";
import {
  loadArtifactAudit,
  withTempRelease,
  syntheticBeam,
} from "./release-test-support-01.mjs";
import { systemdLog } from "./release-test-support-05.mjs";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { violationsOf } from "./release-test-values.mjs";

// Every test starts with an empty call log, so no assertion can pass on a call
// that an earlier test made.
beforeEach(() => writeFileSync(systemdLog, ""));

await test("audits a release whose beams carry no testing module or testing string", async () => {
  const { auditReleaseArtifact } = await loadArtifactAudit();
  assert.deepEqual(
    withTempRelease((root) => auditReleaseArtifact(root)),
    { beams: 2, ebins: 1 },
  );
});

await test("refuses a testing module beam in any ebin", async () => {
  const { auditReleaseArtifact } = await loadArtifactAudit();
  for (const name of [
    "Elixir.BnestApp.TestInstance.beam",
    "Elixir.BnestAppWeb.TestingControl.Plug.beam",
    "Elixir.BnestApp.TestRuntimeRoot.beam",
  ]) {
    assert.throws(
      () =>
        withTempRelease((root) => auditReleaseArtifact(root), {
          beams: { [name]: syntheticBeam({ atoms: ["Elixir.Test"] }) },
        }),
      (error) =>
        violationsOf(error).some((violation) => violation.includes(name)),
      name,
    );
  }
});

await test("refuses a router that names the testing path or a testing module", async () => {
  const { auditReleaseArtifact } = await loadArtifactAudit();
  const routers = {
    "a test instance module name": syntheticBeam({
      atoms: ["Elixir.BnestAppWeb.Router", "Elixir.BnestApp.TestInstance"],
    }),
    "a testing control module name": syntheticBeam({
      atoms: [
        "Elixir.BnestAppWeb.Router",
        "Elixir.BnestAppWeb.TestingControl.Plug",
      ],
    }),
    "the testing path as a raw atom": syntheticBeam({
      atoms: ["Elixir.BnestAppWeb.Router", "__bnest_testing"],
    }),
  };
  for (const [label, router] of Object.entries(routers)) {
    assert.throws(
      () => withTempRelease((root) => auditReleaseArtifact(root), { router }),
      (error) =>
        violationsOf(error).some((violation) =>
          violation.includes("Router.beam"),
        ),
      label,
    );
  }
});

await test("refuses a testing path that only sits in a compressed literal table", async () => {
  const { auditReleaseArtifact } = await loadArtifactAudit();
  const router = syntheticBeam({
    atoms: ["Elixir.BnestAppWeb.Router"],
    literals: "/__bnest_testing/v1/state",
  });
  // The fixture only proves the compressed case when the raw file lacks the bytes.
  assert.equal(router.includes("__bnest_testing"), false);
  assert.throws(
    () => withTempRelease((root) => auditReleaseArtifact(root), { router }),
    (error) =>
      violationsOf(error).some((violation) =>
        violation.includes("Router.beam"),
      ),
  );
});

await test("fails closed when the router beam or the ebin directories are missing", async () => {
  const { auditReleaseArtifact } = await loadArtifactAudit();
  assert.throws(
    () =>
      withTempRelease((root) => auditReleaseArtifact(root), { router: null }),
    (error) =>
      violationsOf(error).some((violation) =>
        violation.includes("Elixir.BnestAppWeb.Router.beam is missing"),
      ),
  );
  const empty = mkdtempSync(path.join(tmpdir(), "bnest-artifact-audit-empty-"));
  try {
    assert.throws(
      () => auditReleaseArtifact(empty),
      (error) =>
        violationsOf(error).some((violation) => violation.includes("no ebin")),
    );
  } finally {
    rmSync(empty, { force: true, recursive: true });
  }
});

await test("reads a plain literal table, as newer OTP releases write it", async () => {
  const { auditReleaseArtifact } = await loadArtifactAudit();
  const clean = syntheticBeam({
    atoms: ["Elixir.BnestAppWeb.Router"],
    compressed: false,
    literals: "/health/ready",
  });
  assert.deepEqual(
    withTempRelease((root) => auditReleaseArtifact(root), { router: clean }),
    { beams: 2, ebins: 1 },
  );
  const testing = syntheticBeam({
    atoms: ["Elixir.BnestAppWeb.Router"],
    compressed: false,
    literals: "/__bnest_testing/v1/state",
  });
  assert.throws(
    () =>
      withTempRelease((root) => auditReleaseArtifact(root), {
        router: testing,
      }),
    (error) =>
      violationsOf(error).some((violation) =>
        violation.includes("names __bnest_testing"),
      ),
  );
});

await test("refuses a symbolic link that could hide an ebin from the walk", async () => {
  const { auditReleaseArtifact } = await loadArtifactAudit();
  const hidden = mkdtempSync(
    path.join(tmpdir(), "bnest-artifact-audit-hidden-"),
  );
  try {
    const ebin = path.join(hidden, "ebin");
    mkdirSync(ebin);
    writeFileSync(
      path.join(ebin, "Elixir.BnestApp.TestInstance.beam"),
      syntheticBeam({ atoms: ["Elixir.BnestApp.TestInstance"] }),
    );
    withTempRelease((root) => {
      symlinkSync(hidden, path.join(root, "lib", "bnest_app-0.1.0", "linked"));
      assert.throws(
        () => auditReleaseArtifact(root),
        (error) =>
          violationsOf(error).some((violation) =>
            violation.includes("symbolic link"),
          ),
      );
    });
  } finally {
    rmSync(hidden, { force: true, recursive: true });
  }
});

await test("reports an unreadable release as an audit violation, not a crash", async () => {
  const { auditReleaseArtifact, ReleaseArtifactAuditError } =
    await loadArtifactAudit();
  const parent = mkdtempSync(path.join(tmpdir(), "bnest-artifact-audit-file-"));
  try {
    const file = path.join(parent, "not-a-directory");
    writeFileSync(file, "synthetic");
    assert.throws(
      () => auditReleaseArtifact(file),
      (error) => error instanceof ReleaseArtifactAuditError,
    );
  } finally {
    rmSync(parent, { force: true, recursive: true });
  }
});
