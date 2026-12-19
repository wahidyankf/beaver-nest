import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { countFlatImports } from "./flat-import-count.mts";

// The two envelope files of user-a, and a user id one character past the 128 a record key allows.
const USER_A_ENVELOPES = 2;
const OVERLONG_USER_ID = 129;

// Each test uses a temporary directory, never data/test or ~/bnest.
function temporaryRoot(): { root: string; cleanup: () => void } {
  const base = mkdtempSync(path.join(os.tmpdir(), "bnest-flat-imports-test-"));
  return {
    cleanup: () => {
      rmSync(base, { force: true, recursive: true });
    },
    root: path.join(base, "instance"),
  };
}

await test("counts only the envelope files of one user's imports directory", () => {
  const { root, cleanup } = temporaryRoot();

  try {
    const imports = path.join(root, "users", "user-a", "imports");
    mkdirSync(imports, { recursive: true });
    writeFileSync(path.join(imports, "import-1.json"), "{}");
    writeFileSync(path.join(imports, "import-2.json"), "{}");
    writeFileSync(path.join(imports, "import-2.json.tmp"), "{}");
    mkdirSync(path.join(imports, "nested.json"));
    const other = path.join(root, "users", "user-b", "imports");
    mkdirSync(other, { recursive: true });
    writeFileSync(path.join(other, "import-9.json"), "{}");

    assert.equal(countFlatImports(root, "user-a"), USER_A_ENVELOPES);
    assert.equal(countFlatImports(root, "user-b"), 1);
  } finally {
    cleanup();
  }
});

await test("counts zero when the user has no imports directory yet", () => {
  const { root, cleanup } = temporaryRoot();

  try {
    mkdirSync(path.join(root, "users", "user-a"), { recursive: true });
    assert.equal(countFlatImports(root, "user-a"), 0);
  } finally {
    cleanup();
  }
});

await test("refuses a user id that could name another directory", () => {
  const { root, cleanup } = temporaryRoot();

  try {
    for (const userId of [
      "",
      "../user-a",
      "user/a",
      "user.a",
      "a".repeat(OVERLONG_USER_ID),
    ]) {
      assert.throws(
        () => countFlatImports(root, userId),
        /not a safe record key/u,
      );
    }
  } finally {
    cleanup();
  }
});
