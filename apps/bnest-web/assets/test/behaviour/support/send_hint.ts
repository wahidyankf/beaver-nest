import { fileURLToPath } from "node:url";
// The send shortcut hint as a visitor sees it (ADR 005, decision 1). The two wordings come from the production template,
// and the shipped stylesheet decides which one shows for the visitor's pointer. Nothing here is copied from the feature.

import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import {
  declarationsFor,
  lengthPx,
  resolveVars,
} from "../../support/shipped_css";
import type { Environment } from "../../support/shipped_css";

/** The desktop viewport a step assumes when no layout has been chosen. */
const DEFAULT_VIEWPORT_HEIGHT = 768;
const DEFAULT_VIEWPORT_WIDTH = 1024;

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(here, "../../../..");

export const CODEX_TEMPLATE = path.join(
  APP_ROOT,
  "lib/bnest_app_web/live/chat_live.ex",
);
export const FAMILY_TEMPLATE = path.join(
  APP_ROOT,
  "lib/bnest_app_web/controllers/family_chat_html/room.html.heex",
);

// Both rooms render their hint through ChatComponents.composer/1 now, so the
// spans a template delegates to live in the component source.
const SHARED_COMPOSER = path.join(
  APP_ROOT,
  "lib/bnest_app_web/components/chat_components.ex",
);

/**
 * The text of one hint span in the template. A missing span fails: the wording must come from production.
 * @param {string} source - The template source.
 * @param {string} role - The span's role.
 * @returns {string} The span's text.
 */
function spanText(source: string, role: string): string {
  const match = new RegExp(`<span class="${role}">([^<]*)</span>`, "u").exec(
    source,
  );
  if (match?.[1] === undefined || match[1] === "") {
    throw new Error(`the template has no ${role} span`);
  }
  return match[1].trim();
}

/**
 * The wordings a visitor sees: a span shows unless the shipped stylesheet sets its display to none for this pointer.
 * @param {string} template - The template holding the hint.
 * @param {Environment} env - The viewport and pointer.
 * @returns {string[]} The visible wordings.
 */
export function hintAsSeen(template: string, env: Environment): string[] {
  const source = `${readFileSync(template, "utf8")}\n${readFileSync(SHARED_COMPOSER, "utf8")}`;
  const shown: string[] = [];
  if (declarationsFor(".hint-keyboard", env)["display"] !== "none") {
    shown.push(spanText(source, "hint-keyboard"));
  }
  if (declarationsFor(".hint-touch", env)["display"] !== "none") {
    shown.push(spanText(source, "hint-touch"));
  }
  return shown;
}

/**
 * Asserts the hint box takes no row: the shipped stylesheet takes it out of flow and sizes it to at most one pixel.
 * @param {string} selector - The hint's selector.
 * @param {Environment} env - The viewport and pointer.
 */
export function assertHintTakesNoRow(selector: string, env: Environment): void {
  const declared = declarationsFor(selector, env);
  expect(declared["position"], `${selector} is in the flow`).toBe("absolute");
  for (const property of ["width", "height"]) {
    const value = lengthPx(resolveVars(declared[property] ?? ""), env);
    expect(
      value,
      `${selector} ${property} is ${declared[property]}`,
    ).toBeLessThanOrEqual(1);
  }
}

/**
 * The viewport and pointer a hint step reads. The hint's display rules depend on the pointer alone, so when a scenario
 * never laid the page out, a desktop viewport is enough.
 * @param {Readonly<{ viewport: { width: number; height: number } }> | null} laidOut - The scenario's laid-out viewport, if any.
 * @param {boolean} coarse - Whether the pointer is coarse.
 * @returns {Environment} The environment.
 */
export function hintEnvironment(
  laidOut: Readonly<{
    viewport: Readonly<{ width: number; height: number }>;
  }> | null,
  coarse: boolean,
): Environment {
  return {
    coarse,
    height: laidOut?.viewport.height ?? DEFAULT_VIEWPORT_HEIGHT,
    width: laidOut?.viewport.width ?? DEFAULT_VIEWPORT_WIDTH,
  };
}
