// ADR 004, Decision 3 (lifecycle): app.js must register the Chat diagrams hook under the name the markup uses. The
// check reads app.js, so it is an integration spec, not a hermetic unit spec.

import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("app.js registration", () => {
  const appJs = readFileSync(
    path.resolve(
      // oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../js/app.js",
    ),
    "utf8",
  );

  it("imports the hook from the diagrams module", () => {
    expect(appJs).toMatch(
      /import\s*\{\s*ChatDiagrams\s*\}\s*from\s*["']\.\/diagrams\/chat_diagrams_hook\.js["']/u,
    );
  });

  it("registers the hook under the name the markup uses", () => {
    expect(appJs).toMatch(/hooks:\s*\{[^}]*\bChatDiagrams\b[^}]*\}/u);
  });
});
