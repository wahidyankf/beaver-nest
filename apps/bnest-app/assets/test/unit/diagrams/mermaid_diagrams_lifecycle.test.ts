// @vitest-environment happy-dom
// ADR 004, Decision 3 (lifecycle) and Decision 4 (caps, timeout, engine retry). The engine is replaced by
// a fake, because real layout needs a browser (Chromium e2e checks the drawn picture). Timers and the
// viewport observer are injected, so every test runs without waiting.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIMITS } from "../../../js/diagrams/diagram_limits.js";
import {
  OK_SVG,
  SOURCE,
  drawnIn,
  flush,
  harness,
  marked,
  reasonIn,
} from "./mermaid_diagrams_support";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a timed-out engine", () => {
  it("is discarded, so the next draw starts the engine again", async () => {
    const page = harness();
    page.renderDiagram.mockImplementationOnce(
      () => new Promise<{ svg: string }>(() => {}),
    );
    page.root.append(marked(SOURCE));
    page.renderer.observeDiagrams(page.root);
    await flush();
    page.fireTimers();
    await flush();

    expect(page.discard).toHaveBeenCalledTimes(1);

    const again = page.section();
    again.append(marked(SOURCE));
    page.renderer.observeDiagrams(again);
    await flush();

    expect(page.importEngine).toHaveBeenCalledTimes(2);
    expect(drawnIn(again)).toBe(1);
  });

  it("is kept when a draw fails for another reason", async () => {
    const page = harness();
    // eslint-disable-next-line @typescript-eslint/require-await -- the contract this function implements returns a Promise
    page.renderDiagram.mockImplementationOnce(async () => {
      throw new Error("the render broke");
    });
    page.root.append(marked(SOURCE));
    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(reasonIn(page.root)).toBe("render");
    expect(page.discard).not.toHaveBeenCalled();
  });
});

describe("the page cap", () => {
  it("draws 30 diagrams on a page and keeps the rest as source with a note", async () => {
    const page = harness();
    const sources = Array.from(
      { length: LIMITS.maxPerPage + 1 },
      (_, index) => `flowchart TD\n  A${index} --> B`,
    );
    page.root.append(...sources.map((source) => marked(source)));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(drawnIn(page.root)).toBe(LIMITS.maxPerPage);
    expect(
      page.root.querySelectorAll('figure[data-reason="page-limit"]'),
    ).toHaveLength(1);
  });
});

describe("removal and disconnect", () => {
  it("fills the cache but does not place a diagram whose node was removed while it drew", async () => {
    const page = harness();
    let finish: ((value: { svg: string }) => void) | undefined;
    page.renderDiagram.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pre = marked(SOURCE);
    page.root.append(pre);

    page.renderer.observeDiagrams(page.root);
    await flush();
    pre.remove();
    finish?.({ svg: OK_SVG });
    await flush();

    expect(drawnIn(page.root)).toBe(0);

    const later = page.section();
    later.append(marked(SOURCE));
    page.renderer.observeDiagrams(later);
    expect(drawnIn(later)).toBe(1);
    expect(page.renderDiagram).toHaveBeenCalledTimes(1);
  });

  it("stops watching after disconnect, including a diagram waiting for the viewport", async () => {
    const page = harness({ intersection: true });
    const pre = marked(SOURCE);
    page.root.append(pre);

    const watcher = page.renderer.observeDiagrams(page.root);
    await flush();
    watcher.disconnect();
    page.intersection?.intersect(pre);
    page.root.append(marked("graph LR\n  C --> D"));
    await flush();

    expect(page.renderDiagram).not.toHaveBeenCalled();
    expect(page.intersection?.disconnected).toBe(true);
  });
});

describe("the observer", () => {
  it("draws a diagram added after the first scan", async () => {
    const page = harness();
    const watcher = page.renderer.observeDiagrams(page.root);

    page.root.append(marked(SOURCE));
    await flush();

    expect(drawnIn(page.root)).toBe(1);
    watcher.disconnect();
  });

  it("draws a diagram when its marker attribute is set later", async () => {
    const page = harness();
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = SOURCE;
    pre.append(code);
    page.root.append(pre);
    const watcher = page.renderer.observeDiagrams(page.root);
    await flush();
    expect(page.renderDiagram).not.toHaveBeenCalled();

    pre.dataset["bnestDiagram"] = "mermaid";
    await flush();

    expect(drawnIn(page.root)).toBe(1);
    watcher.disconnect();
  });

  it("does not draw its own figure again", async () => {
    const page = harness();
    const watcher = page.renderer.observeDiagrams(page.root);
    page.root.append(marked(SOURCE));
    await flush();
    await flush();

    expect(page.renderDiagram).toHaveBeenCalledTimes(1);
    watcher.disconnect();
  });
});

describe("the focusable option", () => {
  // The picture overflows only where the browser lays it out, so a picture in this test fits its box and is not a stop.
  it("keeps a picture that fits out of the tab order when focusable is true", async () => {
    const page = harness();
    page.root.append(marked(SOURCE));

    const watcher = page.renderer.observeDiagrams(page.root, {
      focusable: true,
    });
    await flush();

    expect(
      page.root
        .querySelector(".bnest-diagram-canvas")
        ?.getAttribute("tabindex"),
    ).toBe("-1");
    watcher.disconnect();
  });

  it("removes the canvas and summary from the tab order by default", async () => {
    const page = harness();
    page.root.append(marked(SOURCE));

    const watcher = page.renderer.observeDiagrams(page.root);
    await flush();

    expect(
      page.root
        .querySelector(".bnest-diagram-canvas")
        ?.getAttribute("tabindex"),
    ).toBe("-1");
    expect(
      page.root
        .querySelector(".bnest-diagram-source > summary")
        ?.getAttribute("tabindex"),
    ).toBe("-1");
    watcher.disconnect();
  });
});
