// @vitest-environment happy-dom
// ADR 004, Decision 3: a diagram waiting for the viewport is checked again when it comes near. It may have left the
// page, changed its source, or been drawn for another place meanwhile; and the watching stops once it is
// disconnected. The engine, timers and viewport observer are the fakes of mermaid_diagrams_support.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIMITS } from "../../../js/diagrams/diagram_limits.js";
import {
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

describe("the viewport gate: checks when a diagram comes near", () => {
  it("draws nothing for a diagram that left the page while it waited", async () => {
    const page = harness({ intersection: true });
    const pre = marked(SOURCE);
    page.root.append(pre);
    page.renderer.observeDiagrams(page.root);
    await flush();

    pre.remove();
    page.intersection?.intersect(pre);
    await flush();

    expect(page.renderDiagram).not.toHaveBeenCalled();
  });
  it("waits on while the diagram only passes the edge of the viewport", async () => {
    const page = harness({ intersection: true });
    const pre = marked(SOURCE);
    page.root.append(pre);
    page.renderer.observeDiagrams(page.root);
    await flush();

    page.intersection?.leave(pre);
    await flush();

    expect(page.renderDiagram).not.toHaveBeenCalled();
    expect(page.intersection?.observed.has(pre)).toBe(true);
  });
  it("shows limits for a source that grew past the cap while it waited", async () => {
    const page = harness({ intersection: true });
    const pre = marked(SOURCE);
    page.root.append(pre);
    page.renderer.observeDiagrams(page.root);
    await flush();

    const code = pre.querySelector("code");
    if (code) {
      code.textContent = `flowchart TD\n${"A".repeat(LIMITS.maxSourceBytes)}`;
    }
    page.intersection?.intersect(pre);
    await flush();

    expect(reasonIn(page.root)).toBe("limits");
    expect(page.importEngine).not.toHaveBeenCalled();
  });
  it("places the picture another place drew while it waited, without drawing again", async () => {
    const page = harness({ intersection: true });
    const first = marked(SOURCE);
    const second = marked(SOURCE);
    page.root.append(first, second);
    page.renderer.observeDiagrams(page.root);
    await flush();

    page.intersection?.intersect(first);
    await flush();
    page.intersection?.intersect(second);
    await flush();

    const both = 2;
    expect(drawnIn(page.root)).toBe(both);
    expect(page.renderDiagram).toHaveBeenCalledTimes(1);
  });
});

describe("the watching after a disconnect", () => {
  it("considers no diagram added just before the disconnect", async () => {
    const page = harness();
    const watching = page.renderer.observeDiagrams(page.root);
    await flush();

    page.root.append(marked(SOURCE));
    watching.disconnect();
    await flush();

    expect(page.renderDiagram).not.toHaveBeenCalled();
  });
});
