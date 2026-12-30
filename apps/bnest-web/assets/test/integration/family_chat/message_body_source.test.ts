// Source scans of js/family_chat/*.js (ADR 003, threat table): the one insertion of server HTML. The checks read the
// module sources, so they are integration specs, not hermetic unit specs.

import { fileURLToPath } from "node:url";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Fewer sources than the family chat modules number: finding fewer means the glob broke. */
const SOURCES_MIN = 10;

/**
 * The sources other than the named files.
 * @param {readonly T[]} sources - Every source read.
 * @param {readonly string[]} excluded - The file names to leave out.
 * @returns {T[]} The remaining sources.
 */
function sourcesExcept<T extends { file: string }>(
  sources: readonly T[],
  excluded: readonly string[],
): T[] {
  return sources.filter((source) => !excluded.includes(source.file));
}

// The one insertion point (ADR 003, threat table: "XSS through innerHTML of bodyHtml"). A grep, not a
// behaviour: it fails the moment a second module parses or writes HTML, which the rendering tests cannot see.
describe("the only insertion of server HTML: the modules", () => {
  const familyChatDir = path.resolve(
    // oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../js/family_chat",
  );
  const sources = readdirSync(familyChatDir)
    .filter((file) => file.endsWith(".js"))
    .map((file) => ({
      file,
      text: readFileSync(path.join(familyChatDir, file), "utf8"),
    }));
  it("finds the module sources it inspects", () => {
    expect(sources.length).toBeGreaterThan(SOURCES_MIN);
  });
});

describe("the only insertion of server HTML: where markup is written and parsed", () => {
  const familyChatDir = path.resolve(
    // oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../js/family_chat",
  );
  const sources = readdirSync(familyChatDir)
    .filter((file) => file.endsWith(".js"))
    .map((file) => ({
      file,
      text: readFileSync(path.join(familyChatDir, file), "utf8"),
    }));
  // Writes that put markup into the page or parse markup into nodes.
  const markupWrite =
    /\binnerHTML\s*=(?!=)|\binsertAdjacentHTML\b|\bcreateContextualFragment\b|\bDOMParser\b|\bouterHTML\s*=(?!=)/u;
  it("is written only in message_body.js and in message_render.js's escaped sender line", () => {
    const writers = sources
      .filter(({ text }) => markupWrite.test(text))
      .map(({ file }) => file)
      .toSorted();

    expect(writers).toEqual(["message_body.js", "message_render.js"]);
  });
  it("parses server HTML only in message_body.js", () => {
    for (const { file, text } of sourcesExcept(sources, ["message_body.js"])) {
      expect(text, file).not.toMatch(
        /<template\b|\.content\b.*\.append|\.content\.firstElementChild/u,
      );
      expect(text, file).not.toMatch(
        /\bbodyHtml\b.*\binnerHTML\b|\binnerHTML\b.*\bbodyHtml\b/u,
      );
    }
  });
  it("never names bodyHtml in a module that stores or renders outside the body", () => {
    for (const { file, text } of sourcesExcept(sources, [
      "operations.js",
      "message_body.js",
      "message_render.js",
    ])) {
      expect(text, file).not.toMatch(/\bbodyHtml\b/u);
    }
  });
});
