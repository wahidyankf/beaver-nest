// ADR 004, Decision 2: the edge cap and the text cap are written once, in diagram_limits.js. The check reads the
// module's text, so it is an integration spec, not a hermetic unit spec.

import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// ADR 004, Decision 2: the edge cap and the text cap are written once, in diagram_limits.js, which the renderer
// checks before a draw. A second literal here could drift from it, so this reads the module's text.
describe("the shared limits", () => {
  const source = readFileSync(
    path.resolve(
      // oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../js/diagrams/engine_config.js",
    ),
    "utf8",
  );

  it("imports its limits from diagram_limits.js", () => {
    expect(source).toMatch(/from "\.\/diagram_limits\.js"/u);
  });

  it("does not write the edge cap or the text cap as a number of its own", () => {
    expect(source).not.toMatch(/\bmaxEdges:\s*\d/u);
    expect(source).not.toMatch(/\bmaxTextSize:\s*\d/u);
  });
});
