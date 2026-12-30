// @vitest-environment happy-dom
// ADR 004, Decision 4 (a figure on the page). A copy of a figure already on the page starts with its source closed,
// and a picture is a keyboard stop in the Codex chat only while it overflows its box, so a picture that fits is not
// a tab stop.
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawnFigure } from "../../../js/diagrams/diagram_figure.js";
import { place } from "../../../js/diagrams/diagram_queue.js";

import { present } from "../../support/guards";

const IMAGE = {
  height: 100,
  src: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
  width: 200,
};
const CHAT = { connected: true, focusable: true };

function figureOf(focusable: boolean): HTMLElement {
  return drawnFigure({
    focusable,
    image: IMAGE,
    kind: "Flowchart",
    source: "flowchart TD\n  A --> B",
  });
}

function canvasOf(figure: HTMLElement): HTMLElement {
  const canvas = figure.querySelector<HTMLElement>(".bnest-diagram-canvas");
  if (canvas === null) {
    throw new Error("the figure has no canvas");
  }
  return canvas;
}

// The canvas box's width, and a picture wider than it.
const BOX_WIDTH = 200;
const WIDE_PICTURE = 500;

function overflowing(
  canvas: HTMLElement,
  scrollWidth: number,
  clientWidth: number,
): void {
  Object.defineProperty(canvas, "scrollWidth", {
    configurable: true,
    value: scrollWidth,
  });
  Object.defineProperty(canvas, "clientWidth", {
    configurable: true,
    value: clientWidth,
  });
}

// A resize observer the test calls by hand: the callback of the one observer a placement creates.
class FakeResizeObserver {
  public static instances: FakeResizeObserver[] = [];
  public readonly callback: () => void;
  public observing = false;
  public constructor(onResize: () => void) {
    this.callback = onResize;
    FakeResizeObserver.instances.push(this);
  }
  public observe(): void {
    this.observing = true;
  }
  public disconnect(): void {
    this.observing = false;
  }
}

afterEach(() => {
  document.body.replaceChildren();
  FakeResizeObserver.instances = [];
  vi.unstubAllGlobals();
});

describe("place a figure: the closed source and the canvas", () => {
  it("gives a copy of a figure on the page a closed source", () => {
    const original = figureOf(true);
    document.body.append(original);
    const originalDetails = present(
      original.querySelector("details"),
      "the figure has no source disclosure",
    );
    originalDetails.open = true;

    const pre = document.createElement("pre");
    document.body.append(pre);
    place(CHAT, pre, original);

    const copy = [...document.querySelectorAll("figure.bnest-diagram")].find(
      (figure) => figure !== original,
    );
    expect(copy?.querySelector("details")?.open).toBe(false);
    expect(originalDetails.open).toBe(true);
  });
  it("makes a canvas a keyboard stop only while its picture overflows", () => {
    const fitting = figureOf(true);
    overflowing(canvasOf(fitting), BOX_WIDTH, BOX_WIDTH);
    const overflowingFigure = figureOf(true);
    overflowing(canvasOf(overflowingFigure), WIDE_PICTURE, BOX_WIDTH);

    const pre = document.createElement("pre");
    document.body.append(pre);
    place(CHAT, pre, fitting);
    const second = document.createElement("pre");
    document.body.append(second);
    place(CHAT, second, overflowingFigure);

    expect(canvasOf(fitting).tabIndex).toBe(-1);
    expect(canvasOf(overflowingFigure).tabIndex).toBe(0);
  });
});

describe("place a figure: focus", () => {
  it("places a figure that left the page, the cached one, with its source closed", () => {
    // The figure came off the page with its source open (LiveView removed its message); the cache holds it.
    const cached = figureOf(true);
    const details = present(
      cached.querySelector("details"),
      "the figure has no source disclosure",
    );
    details.open = true;

    const pre = document.createElement("pre");
    document.body.append(pre);
    place(CHAT, pre, cached);

    expect(cached.querySelector("details")?.open).toBe(false);
  });
  it("hands focus from a source marker that held it to the picture that replaces it", () => {
    const pre = document.createElement("pre");
    pre.tabIndex = 0;
    document.body.append(pre);
    pre.focus();
    const figure = figureOf(true);

    place(CHAT, pre, figure);

    expect(document.activeElement).toBe(canvasOf(figure));
  });
});

describe("place a figure: measuring", () => {
  it("leaves focus where it is when the source marker did not hold it", () => {
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    const pre = document.createElement("pre");
    document.body.append(pre);

    place(CHAT, pre, figureOf(true));

    expect(document.activeElement).toBe(other);
  });
  it("measures a picture again when its box is resized after it was placed", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const figure = figureOf(true);
    overflowing(canvasOf(figure), BOX_WIDTH, BOX_WIDTH);
    const pre = document.createElement("pre");
    document.body.append(pre);
    place(CHAT, pre, figure);
    expect(canvasOf(figure).tabIndex).toBe(-1);

    // The box narrows, so the picture now overflows; the observer reports the resize.
    overflowing(canvasOf(figure), WIDE_PICTURE, BOX_WIDTH);
    const observer = present(
      FakeResizeObserver.instances[0],
      "no resize observer was made for the placed picture",
    );
    observer.callback();

    expect(canvasOf(figure).tabIndex).toBe(0);
  });
});

describe("a figure that left the page", () => {
  it("drops its resize observer at the next resize", () => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const figure = figureOf(true);
    const pre = document.createElement("pre");
    document.body.append(pre);
    place(CHAT, pre, figure);

    const observer = present(
      FakeResizeObserver.instances.at(-1),
      "no resize observer was made for the placed picture",
    );
    const disconnect = vi.spyOn(observer, "disconnect");

    figure.remove();
    observer.callback();

    expect(disconnect).toHaveBeenCalled();
  });
});
