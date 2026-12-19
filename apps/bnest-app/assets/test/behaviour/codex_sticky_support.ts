import { fileURLToPath } from "node:url";
import path from "node:path";
import { expect } from "vitest";
import { declarationsFor, lengthPx } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";
import type { StepDefinition, StepHandler } from "./family_chat.steps";
import { device } from "./support/browser_room";
import { recallOr } from "./support/scenario_memory";

/** A box has two vertical paddings and two vertical borders. */
const BOTH_SIDES = 2;

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));

export const APP_JS = path.resolve(here, "../../js/app.js");

// Each corpus binds only its own steps (verify.ts checks for unused bindings), so the Codex and Family lists are kept
// apart, and the two steps both rooms use are added to both.
const codexRegistry: StepDefinition[] = [];

const familyRegistry: StepDefinition[] = [];

function bound(
  expression: string,
  handler: (...args: readonly string[]) => void | Promise<void>,
): StepDefinition {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  return { expression, handler: wrapped };
}

const SHARED = new Set([
  "the page does not scroll",
  "the soft keyboard shrinks the screen to {string}",
]);

export function step(
  expression: string,
  handler: (...args: readonly string[]) => void | Promise<void>,
): void {
  if (SHARED.has(expression)) {
    codexRegistry.push(bound(expression, handler));
    familyRegistry.push(bound(expression, handler));
    return;
  }
  if (/family|Family/u.test(expression)) {
    familyRegistry.push(bound(expression, handler));
    return;
  }
  codexRegistry.push(bound(expression, handler));
}

export function codexStickySteps(): readonly StepDefinition[] {
  return codexRegistry;
}

export function familyStickySteps(): readonly StepDefinition[] {
  return familyRegistry;
}

/**
 * The screen a scenario is on: the Codex page's viewport when it set one, otherwise the room's device viewport.
 * @returns {Environment} The environment.
 */
export function envOf(): Environment {
  const codex = recallOr<{ width: number; height: number } | null>(
    "codexViewport",
    null,
  );
  const viewport = codex ?? device().viewport;
  return {
    coarse: recallOr("codexCoarse", false),
    height: viewport.height,
    width: viewport.width,
  };
}

/**
 * The declared rules of a selector. A selector with no declared rule fails here, so a renamed class cannot pass.
 * @param {string} selector - The selector to read.
 * @returns {Record<string, string>} The declarations.
 */
export function expectDeclared(selector: string): Record<string, string> {
  const declared = declarationsFor(selector, envOf());
  expect(
    Object.keys(declared).length,
    `${selector} has a declared rule`,
  ).toBeGreaterThan(0);
  return declared;
}

export function expectNotTakenOutOfFlow(selector: string): void {
  const { position } = expectDeclared(selector);
  expect(
    position === "absolute" || position === "fixed",
    `${selector} is taken out of the column`,
  ).toBe(false);
}

/**
 * The room a scenario is on, from the steps it ran: the Codex steps record a Codex page; the Family steps do not.
 * @returns {"codex" | "family"} The room.
 */
export function roomUnderTest(): "codex" | "family" {
  const codexPage =
    recallOr<unknown>("codexViewport", null) !== null ||
    recallOr<unknown>("codexLaidOut", null) !== null;
  return codexPage ? "codex" : "family";
}

export function expectCodexPanelFillsScreen(): void {
  const env = envOf();
  const panel = declarationsFor(".chat-panel", env);
  expect(panel["flex-direction"], "the panel stacks its parts").toBe("column");
  expect(panel["overflow"], "the panel clips").toBe("hidden");
  expect(
    expectDeclared(".chat-shell")["height"],
    "the Codex room follows the visible area",
  ).toContain("100dvh");
}

export function expectFamilyShellFillsScreen(): void {
  const env = envOf();
  const height = expectDeclared(".family-chat-shell")["height"] ?? "";
  expect(
    height.includes("dvh"),
    "the Family Chat room follows the visible area",
  ).toBe(true);
  expect(
    declarationsFor(".family-chat-shell", env)["grid-template-rows"],
    "the room stacks header, banner, history and composer",
  ).toBe("auto auto 1fr auto");
}

export function expectCodexConversationIsTheOnlyScroller(): void {
  const conversation = expectDeclared(".conversation");
  expect(conversation["overflow-y"], "the conversation scrolls").toBe("auto");
  expect(conversation["flex"], "the conversation takes the space left").toBe(
    "1",
  );
  expect(conversation["min-height"], "the conversation may shrink").toBe("0");
}

export function expectFamilyHistoryIsTheOnlyScroller(): void {
  const history = expectDeclared(".family-chat-history");
  expect(history["overflow-y"], "the history scrolls").toBe("auto");
  expect(history["min-height"], "the history may shrink").toBe("0");
}

/** Both rooms' shells: each is the page's full height, so each must follow the visible area. */
export const ROOM_SHELLS = [".chat-shell", ".family-chat-shell"] as const;

/**
 * A screen size from a scenario's "WxH" text.
 * @param {string} spec - The "WxH" text.
 * @returns {{ width: number; height: number }} The screen size.
 */
export function screenOf(spec: string): { width: number; height: number } {
  const match = /^(?<width>\d+)x(?<height>\d+)$/u.exec(spec);
  if (!match) {
    throw new Error(`unknown screen size ${spec}`);
  }
  return { height: Number(match[2]), width: Number(match[1]) };
}

/**
 * The height a room shell gets when the visible area is `visibleHeight` pixels: the page writes that height to --vvh,
 * and the shell's declared height reads it (with its 100dvh fallback in the same declaration, not needed here).
 * @param {string} selector - The shell's selector.
 * @param {Readonly<{ width: number; height: number }>} screen - The visible area in pixels.
 * @returns {number} The shell height in pixels.
 */
export function shellHeightWhenVisible(
  selector: string,
  screen: Readonly<{ width: number; height: number }>,
): number {
  const env = { ...envOf(), height: screen.height, width: screen.width };
  const declared = expectDeclared(selector)["height"] ?? "";
  const resolved = declared.replaceAll(
    /var\(--vvh,\s*100dvh\)/gu,
    `${screen.height}px`,
  );
  return lengthPx(resolved, env);
}

// The composer's line and its own chrome, in pixels: the body text's 1.5 line height, and the box's padding and border.
const BODY_LINE_HEIGHT = 1.5;

export function codexComposerBox(): {
  fontPx: number;
  linePx: number;
  chromePx: number;
} {
  const env = envOf();
  const box = declarationsFor(".composer textarea", env);
  const [vertical = ""] = (box["padding"] ?? "").split(/\s+/u);
  const [edge = ""] = (box["border"] ?? "").split(/\s+/u);
  const fontPx = lengthPx(box["font-size"] ?? "", env);
  return {
    chromePx:
      BOTH_SIDES * lengthPx(vertical, env) + BOTH_SIDES * lengthPx(edge, env),
    fontPx,
    linePx: fontPx * BODY_LINE_HEIGHT,
  };
}
