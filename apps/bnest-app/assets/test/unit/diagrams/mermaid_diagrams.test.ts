// @vitest-environment happy-dom
// ADR 004, Decision 3 (lifecycle) and Decision 4 (caps, timeout, engine retry). The engine is replaced by
// a fake, because real layout needs a browser (Chromium e2e checks the drawn picture). Timers and the
// viewport observer are injected, so every test runs without waiting.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIMITS } from "../../../js/diagrams/diagram_limits.js";
import type { Harness } from "./mermaid_diagrams_support";
import {
  OK_SVG,
  SELECTOR,
  SOURCE,
  THEME_A,
  THEME_B,
  drawnIn,
  engineError,
  flush,
  harness,
  marked,
  reasonIn,
} from "./mermaid_diagrams_support";

/**
 * The first source of the page, or an empty one when there is none.
 *
 * @param {readonly string[]} sources - The diagram sources on the page.
 * @returns {string} The first source, or an empty string.
 */
function firstSource(sources: readonly string[]): string {
  return sources[0] ?? "";
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("drawing marked diagrams: replacing marked diagrams", () => {
  let page: Harness;
  beforeEach(() => {
    page = harness();
  });
  afterEach(() => {
    page.root.remove();
  });
  it("replaces a marked diagram with a drawn figure and leaves unmarked code alone", async () => {
    const plain = document.createElement("pre");
    const plainCode = document.createElement("code");
    plainCode.className = "language-mermaid";
    plainCode.textContent = SOURCE;
    plain.append(plainCode);
    page.root.append(plain, marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(drawnIn(page.root)).toBe(1);
    expect(page.root.querySelector(SELECTOR)).toBeNull();
    expect(
      page.root.querySelector(
        "pre:not([data-bnest-diagram]) > code.language-mermaid",
      ),
    ).not.toBeNull();
  });
});

describe("drawing marked diagrams: engine loading", () => {
  let page: Harness;
  beforeEach(() => {
    page = harness();
  });
  afterEach(() => {
    page.root.remove();
  });
  it("does not load the engine when the page has no marked diagram", async () => {
    page.root.append(document.createElement("p"));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(page.importEngine).not.toHaveBeenCalled();
  });
  it("loads the engine once for many diagrams and draws with the exact source and theme", async () => {
    page.root.append(marked(SOURCE), marked("graph LR\n  C --> D"));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(page.importEngine).toHaveBeenCalledTimes(1);
    expect(page.renderDiagram).toHaveBeenCalledWith(
      SOURCE,
      THEME_A.themeVariables,
    );
  });
});

describe("the serial draw queue", () => {
  it("draws one diagram at a time and starts the next only after the first resolves", async () => {
    const page = harness();
    const resolvers: (() => void)[] = [];
    page.renderDiagram.mockImplementation(
      async () =>
        new Promise((resolve) => {
          resolvers.push(() => {
            resolve({ svg: OK_SVG });
          });
        }),
    );
    page.root.append(
      marked("flowchart TD\n  A --> B"),
      marked("flowchart TD\n  C --> D"),
    );

    page.renderer.observeDiagrams(page.root);
    await flush();
    expect(page.renderDiagram).toHaveBeenCalledTimes(1);

    const diagrams = 2;
    resolvers[0]?.();
    await flush();
    expect(page.renderDiagram).toHaveBeenCalledTimes(diagrams);
    resolvers[1]?.();
    await flush();
    expect(drawnIn(page.root)).toBe(diagrams);
  });

  it("yields to the event loop between draws", async () => {
    const page = harness();
    page.root.append(
      marked("flowchart TD\n  A --> B"),
      marked("flowchart TD\n  C --> D"),
    );

    page.renderer.observeDiagrams(page.root);
    await flush();

    const turnsBetweenDraws = 2;
    expect(page.yieldTurn).toHaveBeenCalledTimes(turnsBetweenDraws);
  });
});

describe("the viewport gate", () => {
  it("does not draw a diagram until it is near the viewport", async () => {
    const page = harness({ intersection: true });
    const pre = marked(SOURCE);
    page.root.append(pre);

    page.renderer.observeDiagrams(page.root);
    await flush();
    expect(page.renderDiagram).not.toHaveBeenCalled();

    page.intersection?.intersect(pre);
    await flush();
    expect(drawnIn(page.root)).toBe(1);
  });

  it("draws at once when there is no viewport observer", async () => {
    const page = harness({ intersection: false });
    page.root.append(marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(drawnIn(page.root)).toBe(1);
  });
});

describe("the cache: reusing drawn pictures", () => {
  it("places a repeat of a drawn source at once, without drawing it again", async () => {
    const page = harness();
    page.root.append(marked(SOURCE));
    page.renderer.observeDiagrams(page.root);
    await flush();

    const second = page.section();
    second.append(marked(SOURCE));
    page.renderer.observeDiagrams(second);

    expect(drawnIn(second)).toBe(1);
    expect(page.renderDiagram).toHaveBeenCalledTimes(1);
  });
  it("draws a source again when the theme signature changes", async () => {
    const page = harness();
    page.root.append(marked(SOURCE));
    page.renderer.observeDiagrams(page.root);
    await flush();

    page.theme.current = THEME_B;
    page.root.append(marked(SOURCE));
    page.renderer.observeDiagrams(page.root);
    await flush();

    const draws = 2;
    expect(page.renderDiagram).toHaveBeenCalledTimes(draws);
  });
  it("draws one picture for two diagrams with the same source in one batch, and clones the second", async () => {
    const page = harness();
    page.root.append(marked(SOURCE), marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();

    const figures = [...page.root.querySelectorAll("figure")];
    expect(page.renderDiagram).toHaveBeenCalledTimes(1);
    const sameSourceDiagrams = 2;
    expect(figures).toHaveLength(sameSourceDiagrams);
    expect(figures[0]).not.toBe(figures[1]);
  });
});

describe("the cache: keeping failures and evicting", () => {
  it("keeps a syntax failure, so the same source is not sent to the engine again", async () => {
    const page = harness();
    page.renderDiagram.mockRejectedValueOnce(
      engineError("syntax", "Parse error on line 2"),
    );
    page.root.append(marked(SOURCE));
    page.renderer.observeDiagrams(page.root);
    await flush();

    const second = page.section();
    second.append(marked(SOURCE));
    page.renderer.observeDiagrams(second);

    expect(reasonIn(second)).toBe("syntax");
    expect(page.renderDiagram).toHaveBeenCalledTimes(1);
  });
  it("evicts the oldest of the 24 entries", async () => {
    const page = harness();
    const sources = Array.from(
      { length: LIMITS.cacheEntries + 1 },
      (_, index) => `flowchart TD\n  A${index} --> B`,
    );
    page.root.append(...sources.map((source) => marked(source)));
    page.renderer.observeDiagrams(page.root);
    await flush();
    expect(page.renderDiagram).toHaveBeenCalledTimes(LIMITS.cacheEntries + 1);

    const again = page.section();
    again.append(marked(firstSource(sources)));
    page.renderer.observeDiagrams(again);
    await flush();

    // The evicted source and the one that evicted it are drawn again.
    const redraws = 2;
    expect(page.renderDiagram).toHaveBeenCalledTimes(
      LIMITS.cacheEntries + redraws,
    );
  });
});

describe("limits before the engine loads", () => {
  it("shows a source over 6000 bytes as limits, without loading the engine", async () => {
    const page = harness();
    page.root.append(
      marked(`flowchart TD\n${"A".repeat(LIMITS.maxSourceBytes)}`),
    );

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(reasonIn(page.root)).toBe("limits");
    expect(page.importEngine).not.toHaveBeenCalled();
  });

  it("shows an unsupported type as limits, without loading the engine", async () => {
    const page = harness();
    page.root.append(marked("architecture-beta\n  group api(cloud)[API]"));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(reasonIn(page.root)).toBe("limits");
    expect(page.importEngine).not.toHaveBeenCalled();
  });
});
