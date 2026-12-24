// @vitest-environment happy-dom
//
// The header's push control at a phone width (family_chat.feature, BN-FAM-23). The rule that takes a disabled control
// out of the header must leave a blocked control shown, and it must decide by the control's state, not by its label.
// The rules are read from the shipped stylesheets, and the pill is built with the room's own class names.

import { describe, expect, it } from "vitest";
import { mediaMatches } from "../../support/shipped_css";
import type { Environment } from "../../support/shipped_css";
import { allRules } from "../../support/shipped_css_rules";

const PHONE: Environment = { coarse: true, height: 568, width: 320 };

/**
 * The header's push pill, with its control in the given state, attached to the document.
 * @param {string} state - The control's data-push-state.
 * @param {string} label - The control's text and accessible name.
 * @returns {HTMLElement} The pill.
 */
function pushPill(state: string, label: string): HTMLElement {
  const pill = document.createElement("div");
  pill.className = "family-chat-push";
  const control = document.createElement("button");
  control.className = "family-chat-push-control";
  control.dataset["pushState"] = state;
  control.setAttribute("aria-label", label);
  control.textContent = label;
  control.disabled = true;
  const disable = document.createElement("button");
  disable.className = "family-chat-push-disable";
  disable.hidden = true;
  pill.append(control, disable);
  document.body.replaceChildren(pill);
  return pill;
}

/**
 * Whether a shipped rule that sets display to none applies to the pill at this environment.
 * @param {HTMLElement} pill - The pill to test.
 * @param {Environment} env - The viewport and pointer.
 * @returns {boolean} Whether the pill is taken out of the header.
 */
function hiddenAt(pill: HTMLElement, env: Environment): boolean {
  return allRules().some(
    (rule) =>
      rule.declarations["display"] === "none" &&
      (rule.media === null || mediaMatches(rule.media, env)) &&
      rule.selectors.some(
        (selector) =>
          selector.includes("family-chat-push") && pill.matches(selector),
      ),
  );
}

describe("the header push control at a phone width", () => {
  it("keeps a blocked control shown, whatever its label says", () => {
    expect(hiddenAt(pushPill("denied", "Notifications blocked"), PHONE)).toBe(
      false,
    );
    expect(hiddenAt(pushPill("denied", "Blocked by this browser"), PHONE)).toBe(
      false,
    );
  });

  it("still takes a disabled control that is not blocked out of the header", () => {
    expect(
      hiddenAt(
        pushPill("unsupported", "Notifications unavailable in this browser"),
        PHONE,
      ),
    ).toBe(true);
  });
});
