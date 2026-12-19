import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { activePage } from "./support/browser_room";
import { recall, forgetScenario } from "./support/scenario_memory";
import { declarationsFor } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";
import { FAMILY_TEMPLATE } from "./support/send_hint";
import type { StepDefinition, StepHandler } from "./family_chat.steps";

/** The shell declares four rows: header, status, history, composer. */
const SHELL_ROWS = 4;

/**
 * Fails the step when the condition does not hold. Vitest's `expect` without a matcher asserts nothing.
 * @param {boolean} condition - The condition that must hold.
 * @param {string} message - The failure message.
 */
export function check(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

const registry: StepDefinition[] = [];

export function step(
  expression: string,
  handler: (...args: readonly string[]) => void | Promise<void>,
): void {
  const wrapped: StepHandler = async (context, ...args) => {
    await handler(...args);
    return context;
  };
  registry.push({ expression, handler: wrapped });
}

export function familyChatPhoneSteps(): readonly StepDefinition[] {
  return registry;
}

/** Forgets what a scenario recorded; `verify.ts` calls this after every scenario. */
export function resetFamilyChatPhone(): void {
  forgetScenario();
}

// --- Budget rows (family_chat.feature, the Rule "Family Chat conversation has most of a phone screen"). The numeric
// budgets are measured in Chromium by `bnest-app-fe-e2e`'s family-chat-composer.steps.ts, which owns the same step texts
// and holds the floors and limits in its own code. The Thens here prove what the declared shell grid and the room
// template give the layout: the history is the one row that takes the room left over, and the header and the composer
// are the rows around it. No height in pixels is asserted here.

const FAMILY_ROOM_TEMPLATE = readFileSync(FAMILY_TEMPLATE, "utf8");

/**
 * The environment the last "the page is laid out" step fixed for the Family Chat room.
 * @returns {Environment} The laid-out environment.
 */
export function familyLaidOutEnv(): Environment {
  const laid = recall<{
    viewport: { width: number; height: number };
    coarse: boolean;
  }>("familyLaidOut");
  return {
    coarse: laid.coarse,
    height: laid.viewport.height,
    width: laid.viewport.width,
  };
}

/**
 * The place of a template fragment in room.html.heex, failing when the fragment is missing.
 * @param {string} fragment - The template text to find.
 * @returns {number} Its index in the template.
 */
function familyTemplateIndex(fragment: string): number {
  const index = FAMILY_ROOM_TEMPLATE.indexOf(fragment);
  expect(index, `room.html.heex has no ${fragment}`).toBeGreaterThanOrEqual(0);
  return index;
}

/** The header, the history and the composer come in that order in the template. */
export function familyRowsInOrder(): void {
  const header = familyTemplateIndex('class="family-chat-header"');
  const history = familyTemplateIndex('class="family-chat-history"');
  const composer = familyTemplateIndex('class="family-chat-composer"');
  expect(
    header < history && history < composer,
    "the header, the history and the composer are not in that order",
  ).toBe(true);
}

/**
 * The shell's declared rows: auto, auto, the history's `1fr`, auto, with the history on row 3 and the composer on row 4.
 * @param {Environment} env - The viewport the page is laid out for.
 * @returns {string[]} The row sizes.
 */
export function familyShellRows(env: Environment): string[] {
  const shell = declarationsFor(".family-chat-shell", env);
  const rows = (shell["grid-template-rows"] ?? "").split(/\s+/u);
  expect(rows, "the shell does not declare four rows").toHaveLength(SHELL_ROWS);
  return rows;
}

// --- The actions control: visible, large enough to press, beside its bubble (family_chat.feature) ----------------------
// The declared values of the shipped stylesheet are read for the scenario's viewport and pointer. The rendered boxes are
// measured in Chromium by `bnest-app-fe-e2e`, which owns the same step texts.

/**
 * The actions control the renderer built for the room's committed message.
 * @returns {HTMLElement} The actions control.
 */
export function actionsControl(): HTMLElement {
  const control = activePage().document.querySelector<HTMLElement>(
    '[data-role="family-chat-message-more"]',
  );
  if (!control) {
    throw new Error("the room shows no actions control");
  }
  return control;
}
