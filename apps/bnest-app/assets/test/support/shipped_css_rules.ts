import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));

const CSS_DIR = path.resolve(here, "../../css");

// The files the page loads: app.css imports the other two (ADR 004, Decision 6; the shared chat rules).
const SHIPPED_FILES = ["chat_shared.css", "diagrams.css", "app.css"] as const;

/** The rem size a browser uses for the page, in CSS pixels. */
export const ROOT_PX = 16;

export interface Environment {
  readonly width: number;
  readonly height: number;
  readonly coarse: boolean;
}

interface StyleRule {
  readonly media: string | null;
  readonly selectors: readonly string[];
  readonly declarations: Readonly<Record<string, string>>;
}

let cachedRules: StyleRule[] | null = null;

function stripComments(css: string): string {
  return css.replaceAll(/\/\*[\s\S]*?\*\//gu, "");
}

/** The index of the `}` that closes the `{` at `open`. */
function closingBrace(css: string, open: number): number {
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return css.length;
}

/** Splits a declaration block at semicolons that sit outside parentheses. */
function declarationsOf(body: string): Record<string, string> {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of body) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === ";" && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  parts.push(current);
  const declarations: Record<string, string> = {};
  for (const part of parts) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    if (property === "") continue;
    declarations[property] = part
      .slice(colon + 1)
      .replaceAll(/\s+/gu, " ")
      .trim();
  }
  return declarations;
}

function collectRules(
  css: string,
  media: string | null,
  rules: StyleRule[],
): void {
  let index = 0;
  while (index < css.length) {
    const brace = css.indexOf("{", index);
    if (brace < 0) return;
    const semicolon = css.indexOf(";", index);
    if (semicolon >= 0 && semicolon < brace) {
      // A block-less at-rule such as `@import "x";` or `@source "x";`.
      index = semicolon + 1;
      continue;
    }
    const prelude = css.slice(index, brace).trim();
    const end = closingBrace(css, brace);
    const body = css.slice(brace + 1, end);
    if (prelude.startsWith("@media")) {
      const query = prelude.slice("@media".length).trim();
      collectRules(
        body,
        media === null ? query : `(${media}) and (${query})`,
        rules,
      );
    } else if (!prelude.startsWith("@")) {
      rules.push({
        media,
        selectors: prelude
          .split(",")
          .map((selector) => selector.replaceAll(/\s+/gu, " ").trim()),
        declarations: declarationsOf(body),
      });
    }
    index = end + 1;
  }
}

export function allRules(): StyleRule[] {
  if (cachedRules !== null) return cachedRules;
  const rules: StyleRule[] = [];
  for (const file of SHIPPED_FILES) {
    collectRules(
      stripComments(readFileSync(path.join(CSS_DIR, file), "utf8")),
      null,
      rules,
    );
  }
  cachedRules = rules;
  return rules;
}
