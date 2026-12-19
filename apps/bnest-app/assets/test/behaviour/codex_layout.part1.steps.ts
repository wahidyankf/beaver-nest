import { fileURLToPath } from "node:url";
// Step bindings for the touch and short-screen layout scenarios of specs/apps/bnest/app-fe/behaviours/chat.feature
// (tag `@fe-vitest-unit`): control sizes on a touch pointer, the composer text size, the scroll cues and height caps
// of replies, and the focus rings.
//
// happy-dom has no layout engine, so each Then checks the declared values the shipped stylesheet gives the page for
// the scenario's viewport and pointer (`support/shipped_css.ts`). The rendered boxes are measured in Chromium by
// `bnest-app-fe-e2e`, which owns the same step texts. A reply's markup is the canned fixture the server and
// Playwright use, so the elements a Then names are the ones a reader would see.
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import {
  declarationsFor,
  lengthPx,
  resolveVars,
  type Environment,
} from "../support/shipped_css";
import { recallOr, remember, recall } from "./support/scenario_memory";
import type { StepDefinition, StepHandler } from "./family_chat.steps";
import { fromJson } from "../support/boundary";

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
export const here = path.dirname(fileURLToPath(import.meta.url));

const FIXTURE_PATH = path.resolve(
  here,
  "../../../test/support/codex_fixture_replies.json",
);

const FIXTURES = fromJson<Record<string, { text: string }>>(
  readFileSync(FIXTURE_PATH, "utf8"),
);

const DEFAULT_VIEWPORT = { width: 1280, height: 800 };

export const TOUCH_TARGET_PX = 44;

export const CODE_BLOCK_MAX_PX = 384;

export const SCREEN_IMAGE_SHARE = 0.7;

export const CORAL_RING = "3px solid #e5633d";

// A conversation of three long replies, taller than its box, so the panel has something to scroll.
export const LONG_CONVERSATION_PX = 1000;

export const CONVERSATION_BOX_PX = 300;

export const registry: StepDefinition[] = [];

export function step(
  expression: string,
  handler: (...args: string[]) => void | Promise<void>,
): void {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  registry.push({ expression, handler: wrapped });
}

interface Laid {
  readonly viewport: { width: number; height: number };
  readonly coarse: boolean;
}

/** The environment the last "the page is laid out" step fixed; a Then cannot run before one. */
export function laidOut(): Environment {
  const laid = recall<Laid>("codexLaidOut");
  return {
    width: laid.viewport.width,
    height: laid.viewport.height,
    coarse: laid.coarse,
  };
}

export function pixels(
  value: string | undefined,
  label: string,
  env: Environment,
): number {
  const parsed = lengthPx(resolveVars(value ?? ""), env);
  if (Number.isNaN(parsed))
    throw new TypeError(`${label} is not a length: ${JSON.stringify(value)}`);
  return parsed;
}

/** The overflow a box has on one axis: its longhand, then the shorthand, else the initial value `visible`. */
export function overflowOn(
  declared: Record<string, string>,
  axis: "x" | "y",
): string {
  return declared[`overflow-${axis}`] ?? declared["overflow"] ?? "visible";
}

export function scrolls(
  declared: Record<string, string>,
  axis: "x" | "y",
): boolean {
  const value = overflowOn(declared, axis);
  return value === "auto" || value === "scroll";
}

function fixtureText(prompt: string): string {
  const text = FIXTURES[prompt]?.text;
  if (text === undefined)
    throw new Error(`no fixture reply for ${JSON.stringify(prompt)}`);
  return text;
}

// --- Given ---------------------------------------------------------------------------
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex send shortcut hint follows the visitor's pointer
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Send button lines up with the message box
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex message box placeholder meets the contrast target
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Codex links, tables, code blocks and diagram sources show the room's coral focus ring
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Codex header's tab order follows the screen
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The Clear chat button fills on hover only for a fine pointer
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A wide Codex diagram uses the width of a desktop column
// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Codex scrollable tables and code blocks are named as in Family Chat
step("the Codex chat page is open at {string}", (spec) => {
  const match = /^\w+ (\d+)x(\d+)$/u.exec(spec);
  if (!match) throw new Error(`unreadable viewport ${JSON.stringify(spec)}`);
  remember("codexViewport", {
    width: Number(match[1]),
    height: Number(match[2]),
  });
});

step("the home page is open at {string}", (spec) => {
  const match = /^\w+ (\d+)x(\d+)$/u.exec(spec);
  if (!match) throw new Error(`unreadable viewport ${JSON.stringify(spec)}`);
  remember("homeViewport", {
    width: Number(match[1]),
    height: Number(match[2]),
  });
});

// @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The home page keeps a gap between the header and the hero card
step("the header keeps a gap above the hero card", () => {
  // The header declares the space below it, so the hero card never touches the account row on any width.
  const viewport = recallOr("homeViewport", DEFAULT_VIEWPORT);
  const env: Environment = { ...viewport, coarse: false };
  const gap = lengthPx(
    resolveVars(declarationsFor(".home-header", env)["margin-block-end"] ?? ""),
    env,
  );
  expect(
    gap,
    `the header keeps ${gap} px above the hero card`,
  ).toBeGreaterThanOrEqual(15.5);
});

step("the visitor's pointer is a touch pointer", () => {
  remember("codexCoarse", true);
});

step("a Codex reply answers {string}", (prompt) => {
  // The reply the scenario sends is the fixture the server and Playwright use; it must carry what the Thens name.
  const text = fixtureText(prompt);
  expect(/^\|.*\|$/mu.test(text), "the reply has no table").toBe(true);
  expect(text.includes("```elixir"), "the reply has no code block").toBe(true);
  expect(
    text.includes("beaver-nest-logo.png"),
    "the reply has no repository image",
  ).toBe(true);
  expect(
    text.includes("](https://example.com/docs)"),
    "the reply has no link",
  ).toBe(true);
  remember("codexPrompt", prompt);
});

// --- When ----------------------------------------------------------------------------
step("the page is laid out", () => {
  remember("codexLaidOut", {
    viewport: recallOr("codexViewport", DEFAULT_VIEWPORT),
    coarse: recallOr("codexCoarse", false),
  });
});

// --- Then: touch targets and text size ---------------------------------------------
export const HEADER_CONTROLS = [
  ".model-picker select",
  ".repository-write-toggle",
  ".clear-chat-button",
];
