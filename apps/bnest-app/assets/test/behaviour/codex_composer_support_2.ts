import { asDom, asDouble, fromJson } from "../support/boundary";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";
import { resolveVars, type Environment } from "../support/shipped_css";
import { recall, remember } from "./support/scenario_memory";
import { CHAT_TEMPLATE, check, currentPage } from "./codex_composer_support";

export function focusedRole(): string | null {
  const active = asDom<HTMLElement | null>(
    currentPage().document.activeElement,
  );
  return active?.dataset["role"] ?? null;
}

export function requireMessage(): void {
  currentPage().textarea.focus();
}

// --- Keys ----------------------------------------------------------------------------------

/** "Shift+Enter" -> key "Enter" with Shift; any other name is the key itself. */
export function keyOf(name: string): { key: string; shiftKey: boolean } {
  const shiftKey = name.startsWith("Shift+");
  return { key: shiftKey ? name.slice("Shift+".length) : name, shiftKey };
}

// The box is read-only while Codex replies, not disabled: a disabled box loses keyboard focus (ADR 005, decision 1).
export function assertBusyBoxIsReadOnly(): void {
  const source = readFileSync(CHAT_TEMPLATE, "utf8");
  // Only the message box's own tag: the Send button beside it is disabled while busy, and that is allowed.
  const start = source.indexOf('data-role="chat-composer"');
  const box = source.slice(start, source.indexOf("/>", start));
  check(
    /readonly=\{@chat\.busy\}/u.test(box),
    "the Codex message box is not read-only while busy in chat_live.ex",
  );
  check(
    !/disabled=\{@chat\.busy/u.test(box),
    "the Codex message box is still disabled while busy in chat_live.ex",
  );
}

// The Clear chat markup in this file is hand-written, so the server's template is checked too: exactly one
// `phx-click="clear"` in chat_live.ex, on the Yes button. A Clear chat trigger that sent it would leave the browser
// counter at 0 here and still pass the counter alone.
export function checkClearOnlyOnYes(): void {
  const source = readFileSync(CHAT_TEMPLATE, "utf8");
  const clearEvents = source.match(/phx-click="clear"/gu) ?? [];
  check(
    clearEvents.length === 1,
    `chat_live.ex has ${clearEvents.length} phx-click="clear" attributes, not 1`,
  );
  check(
    /<button[^>]*data-role="clear-chat-yes"[^>]*phx-click="clear"/u.test(
      source,
    ),
    "the Yes, delete button no longer sends the clear event in chat_live.ex",
  );
}

// --- Own messages --------------------------------------------------------------------------

// The markup the production component writes for a visitor's message (`ChatComponents.own_message`), and the text the
// visitor typed. `own_message_markup_fixture_test.exs` proves the committed file equals the shipped markup, so these rows read
// the server's output and never a copy written here.
const OWN_MESSAGE_FIXTURE = path.resolve(
  // oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../test/support/own_message_markup.json",
);

const OWN_MESSAGES = fromJson<
  Record<string, { input: string; markup: string }>
>(readFileSync(OWN_MESSAGE_FIXTURE, "utf8"));

export function ownMessageFixture(name: string): {
  input: string;
  markup: string;
} {
  const fixture = OWN_MESSAGES[name];
  if (!fixture) throw new Error(`no own-message fixture named ${name}`);
  return fixture;
}

// Puts one fixture message into the conversation, as the server rendered it. The typed text is the fixture's input.
export function ownMessage(name: string): void {
  const fixture = ownMessageFixture(name);
  const built = currentPage();
  const conversation = built.document.querySelector("#chat-conversation");
  if (!conversation) throw new Error("no conversation");
  conversation.innerHTML = `<article data-role="message">${fixture.markup}</article>`;
  // The Then compares the raw view with this recorded input, which comes from the server fixture.
  remember("typedText", fixture.input);
}

// --- Phone layout budget ---------------------------------------------------------------------

export function laidOut(): Environment {
  const laid = recall<{
    viewport: { width: number; height: number };
    coarse: boolean;
  }>("codexLaidOut");
  return {
    width: laid.viewport.width,
    height: laid.viewport.height,
    coarse: laid.coarse,
  };
}

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminanceOf(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [red = 0, green = 0, blue = 0] = channels;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The contrast ratio of two `#rrggbb` colours, from 1 to 21. */
export function contrastOf(first: string, second: string): number {
  const [light, dark] = asDouble<[number, number]>(
    [luminanceOf(first), luminanceOf(second)].toSorted((a, b) => b - a),
  );
  return (light + 0.05) / (dark + 0.05);
}

/**
 * A declared colour as a `#rrggbb` value. A `var()` is looked up first in the bubble's own declarations (its tokens), then
 * in the shared token layer that `resolveVars` reads.
 */
export function colourOf(
  value: string | undefined,
  scope: Record<string, string>,
): string {
  const named = /^var\((--[\w-]+)\)$/u.exec((value ?? "").trim());
  const next = named?.[1] ? (scope[named[1]] ?? value ?? "") : (value ?? "");
  return resolveVars(next);
}
