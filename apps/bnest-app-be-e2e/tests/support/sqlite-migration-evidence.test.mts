import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import test from "node:test";

// Extensionless relative imports resolve to their TypeScript source, and TypeScript files under this project load as
// modules with their types stripped, the way the family-chat harness loads its own.
function isModuleNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ERR_MODULE_NOT_FOUND"
  );
}

registerHooks({
  load(url, context, nextLoad) {
    if (/\/apps\/bnest-app-be-e2e\/.*\.m?ts$/u.test(url)) {
      return nextLoad(url, { ...context, format: "module-typescript" });
    }
    return nextLoad(url, context);
  },
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!isModuleNotFound(error) || !specifier.startsWith(".")) {
        throw error;
      }
      for (const extension of [".ts", ".mts"]) {
        try {
          return nextResolve(specifier + extension, context);
        } catch {
          // Not this extension: try the next one.
        }
      }
      throw error;
    }
  },
});

const { declaredMigrationSet } = await import("./sqlite-migration-evidence.ts");

// The migration 20261212000000 drops and recreates five indexes, so the committed files name each index twice or more.
const RECREATED_INDEX = "family_chat_messages_room_id";

await test("the declared indexes name each index once, though a migration recreates it", () => {
  const { indexes } = declaredMigrationSet();
  assert.deepEqual(indexes, [...new Set(indexes)]);
});

await test("a recreated index is declared once, in the sorted set", () => {
  const { indexes } = declaredMigrationSet();
  assert.equal(indexes.filter((name) => name === RECREATED_INDEX).length, 1);
  assert.deepEqual(indexes, indexes.toSorted());
});
