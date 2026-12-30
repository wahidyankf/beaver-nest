// Source-text rule for js/chat_keys.js (ADR 005, decision 1): the key rule reads no screen width. The check reads
// the module's text, so it is an integration spec, not a hermetic unit spec.

import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));

describe("the key rule and the screen width", () => {
  it("chat_keys.js reads no window width and no width media query", () => {
    const source = readFileSync(
      path.resolve(here, "../../js/chat_keys.js"),
      "utf8",
    );
    expect(source).not.toMatch(
      /innerWidth|outerWidth|clientWidth|max-width|min-width/u,
    );
  });
});
