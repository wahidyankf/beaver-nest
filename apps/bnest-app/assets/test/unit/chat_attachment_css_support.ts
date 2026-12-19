// Plain Vitest unit coverage for the shipped CSS of the Codex photo attachments (chat.feature, Rule "Codex image
// attachments") and the composer's touch targets: the thumbnail sizes and fit, the refusal's contrast and row, the
// short-window spacing, and the shared touch token every composer control sizes itself from. The values come from the
// shipped stylesheets through `support/shipped_css.ts`, so no value is copied here. The rendered boxes are checked in
// Chromium by the end-to-end layout scenarios.
// oxlint-disable-next-line no-restricted-imports -- reads shipped CSS: each scenario asserts on shipped stylesheet text, and the spec corpus names unit as its proof
import { readFileSync } from "node:fs";
// oxlint-disable-next-line no-restricted-imports -- reads shipped CSS: each scenario asserts on shipped stylesheet text, and the spec corpus names unit as its proof
import { declarationsFor, lengthPx, resolveVars } from "../support/shipped_css";
import type { Environment } from "../support/shipped_css";

export const PHONE: Environment = { coarse: true, height: 844, width: 390 };

// 42rem is 672 CSS pixels, so a 1024 pixel window takes the wider thumbnail rule.
export const WIDE: Environment = { coarse: false, height: 768, width: 1024 };

// A landscape phone (844 by 390) and a compact phone (390 by 420) are both under 33 rem tall, so the short-window rules
// hold there. The landscape window is wider than 42 rem, where the 88 pixel thumbnail rule would otherwise apply.
export const LANDSCAPE: Environment = { coarse: true, height: 390, width: 844 };

export const COMPACT: Environment = { coarse: true, height: 420, width: 390 };

export const TABLET: Environment = { coarse: true, height: 1024, width: 768 };

export function value(
  selector: string,
  property: string,
  env: Environment,
): string | undefined {
  return declarationsFor(selector, env)[property];
}

/**
 * The declared value, or "" when the rule declares none.
 *
 * @param {string} selector - The rule selector.
 * @param {string} property - The declared property.
 * @param {Environment} env - The variables and viewport the value is read in.
 * @returns {string} The declared value, or an empty string.
 */
export function valueOrEmpty(
  selector: string,
  property: string,
  env: Environment,
): string {
  return value(selector, property, env) ?? "";
}

/**
 * A declared length in CSS pixels, with `var()` references resolved first.
 *
 * @param {string} selector - The rule selector.
 * @param {string} property - The declared property.
 * @param {Environment} env - The variables and viewport the length is read in.
 * @returns {number} The length in CSS pixels.
 */
export function px(
  selector: string,
  property: string,
  env: Environment,
): number {
  return lengthPx(resolveVars(value(selector, property, env) ?? ""), env);
}

// The composer rules ship in chat_shared.css (both rooms share them) with
// the room's own overrides in app.css; the page loads both, so the checks
// read both.
export const APP_CSS = [
  readFileSync(new URL("../../css/chat_shared.css", import.meta.url), "utf8"),
  readFileSync(new URL("../../css/app.css", import.meta.url), "utf8"),
].join("\n");

// The composer's touch floor: the repo rule is a 44 CSS pixel minimum, resolved from the shipped :root token.
export const TOUCH_FLOOR_PX = lengthPx(resolveVars("var(--touch-min)"), PHONE);

/**
 * Each size declaration in the sheet that breaks the composer's touch rule. A size off the shared token is a violation;
 * the Attach button's height is the one exception, since it shares Send's height and may be taller than the token but
 * never shorter than the floor.
 *
 * @param {string} sheet - The stylesheet text.
 * @returns {string[]} A description of each violation.
 */
export function controlSizeViolations(sheet: string): string[] {
  const control =
    /attach-toggle|attach-menu.*menuitem|attachment-remove|attachment-dismiss|inline-notice-dismiss/u;
  const violations: string[] = [];
  for (const [, selector = "", body = ""] of sheet.matchAll(
    /(?<selector>[^{}]+)\{(?<body>[^{}]*)\}/gu,
  )) {
    const name = selector.trim();
    if (!control.test(name) || name.includes("> span")) {
      continue;
    }
    if (/2\.75rem/u.test(body)) {
      violations.push(`${name}: literal 2.75rem`);
    }
    for (const [, property = "", size = ""] of body.matchAll(
      /(?<property>min-height|min-width|width|height)\s*:\s*(?<size>[^;]+);/gu,
    )) {
      const declared = size.trim();
      if (property === "min-height" && name.includes("attach-toggle")) {
        const height =
          declared === "var(--touch-min)"
            ? TOUCH_FLOOR_PX
            : lengthPx(resolveVars(declared), PHONE);
        if (!(height >= TOUCH_FLOOR_PX)) {
          violations.push(`${name} ${property}: ${declared}`);
        }
      } else if (declared !== "var(--touch-min)") {
        violations.push(`${name} ${property}: ${declared}`);
      }
    }
  }
  return violations;
}
