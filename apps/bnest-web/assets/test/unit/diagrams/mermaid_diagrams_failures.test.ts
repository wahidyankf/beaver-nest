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
  engineError,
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

describe("engine failures: parse, limits and render", () => {
  it("shows a parse error as syntax and keeps the source as text", async () => {
    const page = harness();
    page.renderDiagram.mockRejectedValueOnce(
      engineError("syntax", "Parse error"),
    );
    page.root.append(marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(reasonIn(page.root)).toBe("syntax");
    expect(page.root.querySelector("figure pre > code")?.textContent).toBe(
      SOURCE,
    );
  });
  it("shows a size or edge error from the engine as limits", async () => {
    const page = harness();
    page.renderDiagram.mockRejectedValueOnce(
      engineError("limits", "Edge limit exceeded"),
    );
    page.root.append(marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(reasonIn(page.root)).toBe("limits");
  });
  it("shows a failure after a valid parse as render", async () => {
    const page = harness();
    page.renderDiagram.mockRejectedValueOnce(
      engineError("render", "layout exploded"),
    );
    page.root.append(marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(reasonIn(page.root)).toBe("render");
  });
});

describe("engine failures: unsafe pictures and unavailable engines", () => {
  it("shows a picture that fails the SVG check as unsafe, and keeps it as a failure", async () => {
    const page = harness();
    page.renderDiagram.mockResolvedValueOnce({
      svg: '<svg viewBox="0 0 10 10"><script>x()</script></svg>',
    });
    page.root.append(marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(reasonIn(page.root)).toBe("unsafe");
    expect(page.renderDiagram).toHaveBeenCalledTimes(1);
  });
  it("gives unavailable when the engine module does not load, and keeps the source", async () => {
    const page = harness();
    page.importEngine.mockRejectedValueOnce(new Error("chunk request aborted"));
    page.root.append(marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(reasonIn(page.root)).toBe("unavailable");
    expect(page.root.querySelector("figure pre > code")?.textContent).toBe(
      SOURCE,
    );
  });
  it("gives unavailable for an engine with another API version", async () => {
    const page = harness();
    page.importEngine.mockResolvedValueOnce({
      ENGINE_API: 2,
      renderDiagram: page.renderDiagram,
    });
    page.root.append(marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();

    expect(reasonIn(page.root)).toBe("unavailable");
  });
});

describe("engine failures: caching failures", () => {
  it("remembers a failed load for 30 seconds, then tries again", async () => {
    const page = harness();
    page.importEngine.mockRejectedValueOnce(new Error("offline"));
    page.root.append(marked(SOURCE));
    page.renderer.observeDiagrams(page.root);
    await flush();
    expect(page.importEngine).toHaveBeenCalledTimes(1);

    page.clock.now = LIMITS.engineRetryMs - 1;
    const inWindow = page.section();
    inWindow.append(marked("graph LR\n  C --> D"));
    page.renderer.observeDiagrams(inWindow);
    await flush();
    expect(reasonIn(inWindow)).toBe("unavailable");
    expect(page.importEngine).toHaveBeenCalledTimes(1);

    page.clock.now = LIMITS.engineRetryMs;
    const afterWindow = page.section();
    afterWindow.append(marked("graph LR\n  E --> F"));
    page.root.append(afterWindow);
    page.renderer.observeDiagrams(afterWindow);
    await flush();
    const imports = 2;
    expect(page.importEngine).toHaveBeenCalledTimes(imports);
    expect(drawnIn(afterWindow)).toBe(1);
  });
  it("does not keep an unavailable result, so the source draws after the window", async () => {
    const page = harness();
    page.importEngine.mockRejectedValueOnce(new Error("offline"));
    page.root.append(marked(SOURCE));
    page.renderer.observeDiagrams(page.root);
    await flush();

    page.clock.now = LIMITS.engineRetryMs;
    const again = page.section();
    again.append(marked(SOURCE));
    page.renderer.observeDiagrams(again);
    await flush();

    expect(drawnIn(again)).toBe(1);
  });
});

describe("the draw timeout: reporting", () => {
  it("shows a diagram that takes longer than 8 seconds as timeout", async () => {
    const page = harness();
    page.renderDiagram.mockImplementationOnce(
      async () =>
        new Promise<{ svg: string }>(() => {
          // Never settles, so the call stays pending.
        }),
    );
    page.root.append(marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();
    page.fireTimers();
    await flush();

    expect(reasonIn(page.root)).toBe("timeout");
  });
});

describe("the draw timeout: retrying and late results", () => {
  it("does not keep a timeout, so the next draw of the same source tries the engine again", async () => {
    const page = harness();
    page.renderDiagram.mockImplementationOnce(
      async () =>
        new Promise<{ svg: string }>(() => {
          // Never settles, so the call stays pending.
        }),
    );
    page.root.append(marked(SOURCE));
    page.renderer.observeDiagrams(page.root);
    await flush();
    page.fireTimers();
    await flush();

    const again = page.section();
    again.append(marked(SOURCE));
    page.renderer.observeDiagrams(again);
    await flush();

    expect(drawnIn(again)).toBe(1);
    const draws = 2;
    expect(page.renderDiagram).toHaveBeenCalledTimes(draws);
  });
  it("ignores a late result after the timeout", async () => {
    const page = harness();
    let late: ((value: Readonly<{ svg: string }>) => void) | undefined;
    page.renderDiagram.mockImplementationOnce(
      async () =>
        new Promise((resolve) => {
          late = resolve;
        }),
    );
    page.root.append(marked(SOURCE));

    page.renderer.observeDiagrams(page.root);
    await flush();
    page.fireTimers();
    await flush();
    late?.({ svg: OK_SVG });
    await flush();

    expect(reasonIn(page.root)).toBe("timeout");
    expect(drawnIn(page.root)).toBe(0);
  });
});
