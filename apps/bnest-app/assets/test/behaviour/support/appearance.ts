import { fileURLToPath } from "node:url";
// Source-level checks shared by the chat rooms' bindings for the single light appearance (ADR 005, decision 3).
//
// Vitest cannot paint a page, so these read what the server ships: the room and home templates, the Codex chat
// LiveView, `app.js`, and the stylesheet. The e2e adapter checks the painted page with an OS dark preference.

import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { hexContrast, hexLuminance } from "../../support/wcag_contrast";

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(here, "../../../..");

export const TEMPLATES = {
  "/": path.join(
    APP_ROOT,
    "lib/bnest_app_web/controllers/page_html/home.html.heex",
  ),
  "/chat": path.join(APP_ROOT, "lib/bnest_app_web/live/chat_live.ex"),
  "/family-chat": path.join(
    APP_ROOT,
    "lib/bnest_app_web/controllers/family_chat_html/room.html.heex",
  ),
  "app layout": path.join(APP_ROOT, "lib/bnest_app_web/components/layouts.ex"),
  "app script": path.join(APP_ROOT, "assets/js/app.js"),
  "root layout": path.join(
    APP_ROOT,
    "lib/bnest_app_web/components/layouts/root.html.heex",
  ),
} as const;

/**
 * The template that renders a route the scenario opens.
 * @param {string} pathname - The route path.
 * @returns {string} The template's file path.
 */
export function templateFor(pathname: string): string {
  if (pathname === "/") {
    return TEMPLATES["/"];
  }
  if (pathname === "/chat") {
    return TEMPLATES["/chat"];
  }
  if (pathname.startsWith("/family-chat/")) {
    return TEMPLATES["/family-chat"];
  }
  throw new Error(`no template for ${JSON.stringify(pathname)}`);
}

/** No page the chat rooms serve has a colour theme control, and no script still switches a theme. */
export function assertNoThemeControl(): void {
  for (const file of Object.values(TEMPLATES)) {
    const source = readFileSync(file, "utf8");
    expect(
      !source.includes("Color theme") &&
        !source.includes("theme_toggle") &&
        !source.includes("data-theme"),
      `${path.basename(file)} still renders a theme control or a theme attribute`,
    ).toBe(true);
  }
  const js = readFileSync(TEMPLATES["app script"], "utf8");
  expect(
    !js.includes("phx:set-theme"),
    "app.js still listens for a theme event",
  ).toBe(true);
}

/**
 * The page's base colour: the last colour of the body's background, with its variable resolved to a hex value.
 * @returns {string} The base colour as hex.
 */
function declaredPageBase(): string {
  const appCss = readFileSync(
    path.join(APP_ROOT, "assets/css/app.css"),
    "utf8",
  );
  const sharedCss = readFileSync(
    path.join(APP_ROOT, "assets/css/chat_shared.css"),
    "utf8",
  );
  const body = /(?:^|\n)body\s*\{(?<body>[^}]*)\}/u.exec(appCss)?.[1] ?? "";
  const background =
    /background:\s*(?<background>[^;]*);/u.exec(body)?.[1] ?? "";
  const tokens = [
    ...background.matchAll(
      /var\((?<token>--[\w-]+)\)|(?<hex>#[0-9a-fA-F]{6})\b/gu,
    ),
  ];
  const last = tokens.at(-1);
  if (!last) {
    throw new Error("the body declares no colour in its background");
  }
  if (last[2] !== undefined) {
    return last[2];
  }
  const [, name] = last;
  const value = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`, "u").exec(
    sharedCss,
  );
  if (value?.[1] === undefined) {
    throw new Error(`${name} is not a six-digit colour`);
  }
  return value[1];
}

/**
 * WCAG contrast ratio of two six-digit hex colours, from 1 to 21.
 * @param {string} first - One colour.
 * @param {string} second - The other colour.
 * @returns {number} The contrast ratio.
 */
export function contrastRatio(first: string, second: string): number {
  return hexContrast(first, second);
}

/** The least relative luminance a background reads as light at. */
const LIGHT_BACKGROUND_MIN_LUMINANCE = 0.6;

/** The page background is light: its declared base colour is clearly light, whatever the visitor's system prefers. */
export function assertPageBackgroundIsLight(): void {
  const base = declaredPageBase();
  expect(
    hexLuminance(base),
    `the page background ${base} is not light`,
  ).toBeGreaterThan(LIGHT_BACKGROUND_MIN_LUMINANCE);
}

/** No rule in the stylesheet answers a dark system preference, so a dark preference changes nothing on the page. */
export function assertNoDarkPreferenceRule(): void {
  const css = readFileSync(path.join(APP_ROOT, "assets/css/app.css"), "utf8");
  expect(
    !css.includes("prefers-color-scheme"),
    "the stylesheet answers a dark system preference",
  ).toBe(true);
}

/** The stylesheet defines one light theme and answers no dark system preference. */
export function assertSingleLightAppearance(): void {
  const css = readFileSync(path.join(APP_ROOT, "assets/css/app.css"), "utf8");
  assertNoDarkPreferenceRule();
  expect(
    !/\[data-theme/u.test(css),
    "the stylesheet styles a data-theme attribute",
  ).toBe(true);
  expect(
    css.includes('name: "light"') && !css.includes('name: "dark"'),
    "the stylesheet defines a theme other than the light one",
  ).toBe(true);
}
