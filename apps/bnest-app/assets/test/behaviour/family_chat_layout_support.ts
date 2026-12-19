import { activePage, device } from "./support/browser_room";
import {
  declarationsFor,
  lengthPx,
  resolveVars,
  type Environment,
} from "../support/shipped_css";
import type { StepDefinition, StepHandler } from "./family_chat.steps";
import { recallOr } from "./support/scenario_memory";

const ROOT_PX = 16;

const registry: StepDefinition[] = [];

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

export function familyChatLayoutSteps(): readonly StepDefinition[] {
  return registry;
}

/** The viewport and pointer the page is laid out for: the scenario's own viewport, a fine pointer. */
export function environment(): Environment {
  const { viewport } = device();
  return {
    width: viewport.width,
    height: viewport.height,
    coarse: recallOr("familyCoarse", false),
  };
}

export function numberOf(value: string | undefined, label: string): number {
  const parsed = lengthPx(resolveVars(value ?? ""), environment());
  if (Number.isNaN(parsed))
    throw new TypeError(`${label} is not a length: ${JSON.stringify(value)}`);
  return parsed;
}

// --- Composer growth -------------------------------------------------------------------

// The composer's sizes as the stylesheet declares them at this viewport, so each bound is the one the page uses:
// one text line, the vertical padding and the border that frame the text, and the cap on the whole box.
interface ComposerGeometry {
  readonly line: number;
  readonly padding: number;
  readonly border: number;
  readonly cap: number;
}

export function composerGeometry(): ComposerGeometry {
  const declared = declarationsFor(".family-chat-message-input", environment());
  const [vertical = ""] = (declared["padding"] ?? "").split(" ");
  const [edge = ""] = (declared["border"] ?? "").split(" ");
  return {
    line: Number(declared["line-height"]) * ROOT_PX,
    padding: 2 * numberOf(vertical, "the composer padding"),
    border: 2 * numberOf(edge, "the composer border"),
    cap: numberOf(declared["max-height"], "the composer's max-height"),
  };
}

/** The composer's resting height (one 3rem line), which a draft grows from. */
export const RESTING_COMPOSER_PX = 3 * ROOT_PX;

export function composerHeight(): number {
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseFloat reads the number in a CSS length such as "12px"; Number would reject the unit
  const height = Number.parseFloat(activePage().elements.input.style.height);
  if (!Number.isFinite(height))
    throw new TypeError("the composer has no height set by the page");
  return height;
}
