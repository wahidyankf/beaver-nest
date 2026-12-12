import { asDouble, must } from "../../support/boundary";
import { fileURLToPath } from "node:url";
// @vitest-environment happy-dom
// ADR 004, Decision 3 (lifecycle): the Codex conversation starts watching on mount and stops on destroy,
// with the focusable option the Codex chat needs. app.js must register the hook under its name.

import { readFileSync } from "node:fs";
import path, { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

const observeDiagrams = vi.hoisted(() => vi.fn());

vi.mock("../../../js/diagrams/mermaid_diagrams.js", () => ({
  observeDiagrams,
}));

import { ChatDiagrams } from "../../../js/diagrams/chat_diagrams_hook.js";

interface HookUnderTest {
  el: HTMLElement;
  mounted(): void;
  destroyed(): void;
}

describe("ChatDiagrams hook", () => {
  it("starts watching the conversation on mount, with focusable true", () => {
    observeDiagrams.mockReset().mockReturnValue({ disconnect: vi.fn() });
    const el = document.createElement("div");
    const hook = asDouble<HookUnderTest>({ el, ...ChatDiagrams });

    hook.mounted();

    expect(observeDiagrams).toHaveBeenCalledTimes(1);
    expect(observeDiagrams).toHaveBeenCalledWith(el, { focusable: true });
  });

  it("stops watching when the element is destroyed", () => {
    const disconnect = vi.fn();
    observeDiagrams.mockReset().mockReturnValue({ disconnect });
    const hook = asDouble<HookUnderTest>({
      el: document.createElement("div"),
      ...ChatDiagrams,
    });

    hook.mounted();
    hook.destroyed();

    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it("does nothing on destroy when it never mounted", () => {
    const hook = asDouble<HookUnderTest>({
      el: document.createElement("div"),
      ...ChatDiagrams,
    });

    expect(() => hook.destroyed()).not.toThrow();
  });
});

describe("ChatDiagrams hook, scroll region names", () => {
  it("names a table again when a patch removes the name the browser added", async () => {
    observeDiagrams.mockReset().mockReturnValue({ disconnect: vi.fn() });
    const el = document.createElement("div");
    el.innerHTML = '<div class="markdown-body"><table></table></div>';
    const table = must(el.querySelector<HTMLTableElement>("table"), "table");
    // happy-dom has no layout: the table is made to overflow, as a wide table does in a bubble.
    Object.defineProperty(table, "scrollWidth", {
      configurable: true,
      value: 500,
    });
    Object.defineProperty(table, "clientWidth", {
      configurable: true,
      value: 200,
    });
    const hook = asDouble<HookUnderTest>({ el, ...ChatDiagrams });

    hook.mounted();
    expect(table.getAttribute("aria-label")).toBe("Table, scrollable");

    // A LiveView patch of the reply resets attributes the server does not render, with no child change.
    table.removeAttribute("aria-label");
    await new Promise((done) => {
      setTimeout(done, 0);
    });

    expect(table.getAttribute("aria-label")).toBe("Table, scrollable");
    hook.destroyed();
  });
});

describe("app.js registration", () => {
  const appJs = readFileSync(
    // oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
    resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../js/app.js"),
    "utf8",
  );

  it("imports the hook from the diagrams module", () => {
    expect(appJs).toMatch(
      /import\s*\{\s*ChatDiagrams\s*\}\s*from\s*["']\.\/diagrams\/chat_diagrams_hook\.js["']/u,
    );
  });

  it("registers the hook under the name the markup uses", () => {
    expect(appJs).toMatch(/hooks:\s*\{[^}]*\bChatDiagrams\b[^}]*\}/u);
  });
});
