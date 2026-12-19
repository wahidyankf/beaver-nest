// @vitest-environment happy-dom
// ADR 004, Decision 3: engine_core.js is the only module that imports Mermaid. Real layout needs a browser
// (getBBox), so Mermaid is replaced here by a fake that records its calls. Drawing in Chromium is
// verified by the smoke check and the end-to-end suite, not here.

import { asDouble } from "../../support/boundary";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DiagramError,
  renderDiagram,
} from "../../../js/diagrams/engine_core.js";
import { callArgs } from "../../support/guards";

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn<(...args: readonly unknown[]) => unknown>(),
  parse: vi.fn<(...args: readonly unknown[]) => unknown>(),
  render: vi.fn<(id: string) => unknown>(),
}));

vi.mock("mermaid", () => ({ default: mermaid }));

/**
 * The order of the first call to a fake; a fake never called orders after every call.
 *
 * @param {{ mock: { invocationCallOrder: readonly number[] } }} fake - The fake to inspect.
 * @returns {number} The order of its first call, or `Infinity` when it was never called.
 */
function firstCallOrderOrLast(
  fake: Readonly<{
    mock: Readonly<{ invocationCallOrder: readonly number[] }>;
  }>,
): number {
  return fake.mock.invocationCallOrder[0] ?? Infinity;
}

const THEME = { primaryColor: "rgb(216, 241, 236)" };
const SOURCE = "flowchart TD\n  A --> B";

/**
 * A render that draws into the body the way Mermaid does, with its temporary element.
 *
 * @param {string} svg - The SVG markup the render resolves to.
 */
function rendersInBody(svg: string): void {
  mermaid.render.mockImplementation((id: string) => {
    const holder = document.createElement("div");
    holder.id = `d${id}`;
    holder.innerHTML = svg;
    document.body.append(holder);
    return { svg };
  });
}

describe("renderDiagram success: initializing and the source", () => {
  beforeEach(() => {
    mermaid.initialize.mockReset();
    mermaid.parse.mockReset().mockResolvedValue({ diagramType: "flowchart" });
    mermaid.render.mockReset();
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("initializes Mermaid with the strict config before it parses", async () => {
    rendersInBody("<svg></svg>");

    await renderDiagram(SOURCE, THEME);

    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        htmlLabels: false,
        securityLevel: "strict",
        startOnLoad: false,
        theme: "base",
      }),
    );
    expect(mermaid.initialize.mock.invocationCallOrder[0]).toBeLessThan(
      firstCallOrderOrLast(mermaid.parse),
    );
  });
});

describe("renderDiagram success: the output and the page", () => {
  beforeEach(() => {
    mermaid.initialize.mockReset();
    mermaid.parse.mockReset().mockResolvedValue({ diagramType: "flowchart" });
    mermaid.render.mockReset();
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("resolves to the SVG Mermaid drew, unchanged", async () => {
    const svg = '<svg viewBox="0 0 10 10"><text>A</text></svg>';
    rendersInBody(svg);

    const result = await renderDiagram(SOURCE, THEME);

    expect(result).toStrictEqual({ svg });
  });
  it("renders the exact source text", async () => {
    rendersInBody("<svg></svg>");

    await renderDiagram(SOURCE, THEME);

    expect(mermaid.render).toHaveBeenCalledWith(expect.any(String), SOURCE);
  });
  it("uses a different DOM id for every render on the page", async () => {
    rendersInBody("<svg></svg>");

    await renderDiagram(SOURCE, THEME);
    await renderDiagram(SOURCE, THEME);

    const [firstId] = asDouble<unknown[]>(callArgs(mermaid.render, 0));
    const [secondId] = asDouble<unknown[]>(callArgs(mermaid.render, 1));
    expect(firstId).toEqual(expect.any(String));
    expect(secondId).toEqual(expect.any(String));
    expect(firstId).not.toBe(secondId);
  });
  it("removes the temporary element Mermaid left in the body", async () => {
    rendersInBody("<svg></svg>");

    await renderDiagram(SOURCE, THEME);

    expect(document.body.querySelector("[id^='d']")).toBeNull();
    expect(document.body.children).toHaveLength(0);
  });
});

describe("renderDiagram failures: refusals and limits", () => {
  beforeEach(() => {
    mermaid.initialize.mockReset();
    mermaid.parse.mockReset().mockResolvedValue({ diagramType: "flowchart" });
    mermaid.render.mockReset();
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("reports a parser refusal as kind syntax and never renders", async () => {
    mermaid.parse.mockRejectedValue(new Error("Parse error on line 2"));

    const error = await renderDiagram(SOURCE, THEME).catch(
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(DiagramError);
    expect(asDouble<DiagramError>(error).kind).toBe("syntax");
    expect(mermaid.render).not.toHaveBeenCalled();
  });
  it("reports text over the size limit as kind limits, before Mermaid sees it", async () => {
    const lines = 700;
    const tooLong = `flowchart TD\n${"  A --> B\n".repeat(lines)}`;

    const error = await renderDiagram(tooLong, THEME).catch(
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(DiagramError);
    expect(asDouble<DiagramError>(error).kind).toBe("limits");
    expect(mermaid.parse).not.toHaveBeenCalled();
    expect(mermaid.render).not.toHaveBeenCalled();
  });
});

describe("renderDiagram failures: Mermaid failures and cleanup", () => {
  beforeEach(() => {
    mermaid.initialize.mockReset();
    mermaid.parse.mockReset().mockResolvedValue({ diagramType: "flowchart" });
    mermaid.render.mockReset();
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("reports Mermaid's edge limit as kind limits", async () => {
    mermaid.parse.mockRejectedValue(
      new Error("Edge limit exceeded. 61 edges found, but the limit is 60."),
    );

    const error = await renderDiagram(SOURCE, THEME).catch(
      (error_: unknown) => error_,
    );

    expect(asDouble<DiagramError>(error).kind).toBe("limits");
  });
  it("reports a Mermaid failure after a valid parse as kind render", async () => {
    mermaid.render.mockRejectedValue(new Error("layout exploded"));

    const error = await renderDiagram(SOURCE, THEME).catch(
      (error_: unknown) => error_,
    );

    expect(error).toBeInstanceOf(DiagramError);
    expect(asDouble<DiagramError>(error).kind).toBe("render");
  });
  it("removes the temporary element even when the render fails", async () => {
    mermaid.render.mockImplementation((id: string) => {
      const holder = document.createElement("div");
      holder.id = `d${id}`;
      document.body.append(holder);
      throw new Error("layout exploded");
    });

    await renderDiagram(SOURCE, THEME).catch(() => {
      // The rejection is expected; the assertions check its effect.
    });

    expect(document.body.children).toHaveLength(0);
  });
  it("rejects a source that is not a string with a TypeError", async () => {
    const notAString = 42;
    await expect(
      renderDiagram(asDouble<string>(notAString), THEME),
    ).rejects.toBeInstanceOf(TypeError);
  });
});

// A render Mermaid never settles is not cut off here: the page's draw timeout ends the draw and discards this engine
// (diagram_draw.js). What this module owns is the temporary element of a draw, removed whatever the outcome.
describe("renderDiagram cleanup", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("removes the temporary element of a render that fails", async () => {
    mermaid.parse.mockResolvedValue({ diagramType: "flowchart" });
    mermaid.render.mockReset().mockImplementation((id: string) => {
      const holder = document.createElement("div");
      holder.id = `d${id}`;
      document.body.append(holder);
      throw new Error("the render broke");
    });

    await expect(renderDiagram(SOURCE, THEME)).rejects.toMatchObject({
      kind: "render",
    });

    expect(document.body.querySelector("div[id^='d']")).toBeNull();
  });
});
