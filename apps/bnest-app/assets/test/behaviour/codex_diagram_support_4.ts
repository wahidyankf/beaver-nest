import { expect } from "vitest";
import { setFocusable } from "../../js/diagrams/diagram_figure.js";
import { checkSource } from "../../js/diagrams/diagram_limits.js";
import type { StepDefinition } from "./family_chat.steps";
import {
  CANVAS_SELECTOR,
  declaredDiagramBlock,
  PICTURE_SELECTOR,
  PICTURE_WIDTH_RULE,
} from "../support/diagram_css";
import {
  drawnFigures,
  engineAndReplyTextSteps,
  latestFigure,
  replyDiagramSteps,
  step,
} from "./codex_diagram_support_2";
import { ensureScene } from "./codex_diagram_support";
import {
  flowchartRedrawSteps,
  pictureLabelSteps,
  pictureOriginSteps,
  pictureScriptSteps,
  pictureTextSteps,
} from "./codex_diagram_support_3";

/**
 * The picture size and its scrolling at 320 pixels.
 * @returns {StepDefinition[]} The step bindings.
 */
function pictureSizeSteps(): StepDefinition[] {
  return [
    step("the picture fits its own box at 320 pixels", (context) => {
      // The width of a narrow picture is its natural width, so the declared rule keeps it inside its box (the
      // layout itself is measured in Chromium by bnest-app-fe-e2e).
      const figure = latestFigure(ensureScene());
      expect(
        figure
          .querySelector("img")
          ?.style.getPropertyValue("--bnest-diagram-width"),
      ).not.toBe("");
      expect(
        declaredDiagramBlock(CANVAS_SELECTOR).includes("max-width: 100%;"),
      ).toBe(true);
      expect(
        declaredDiagramBlock(PICTURE_SELECTOR).includes(PICTURE_WIDTH_RULE),
      ).toBe(true);
      return context;
    }),
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A wide Codex diagram keeps a readable size and scrolls inside its own box
    step("the picture keeps a readable size at 320 pixels", (context) => {
      // The picture is never narrower than 0.75 of its natural width or 30rem: a 16 px label stays at 12 px or more.
      const picture = declaredDiagramBlock(PICTURE_SELECTOR);
      expect(
        picture.includes(PICTURE_WIDTH_RULE),
        "the picture may shrink below its readable width",
      ).toBe(true);
      expect(
        picture.includes("min-width:"),
        "the picture still has a shrink-only minimum",
      ).toBe(false);
      return context;
    }),
  ];
}

/**
 * The picture scrolling at 320 pixels, and the diagram engine being available.
 * @returns {StepDefinition[]} The step bindings.
 */
function sizeAndEngineAvailabilitySteps(): StepDefinition[] {
  return [
    step("the picture scrolls inside its own box at 320 pixels", (context) => {
      // The layout is measured in Chromium. Here: the picture is a focusable image box that declares its own
      // natural width, which the stylesheet keeps at its readable width and scrolls beyond the bubble.
      const figure = latestFigure(ensureScene());
      const canvas = figure.querySelector(".bnest-diagram-canvas");
      const img = figure.querySelector("img");
      // Happy-dom has no layout: the canvas is given a wider picture than its box, then the product's own focus rule
      // runs again. The overflow itself is measured in Chromium (codex_diagrams_layout.steps.ts).
      if (canvas instanceof HTMLElement) {
        Object.defineProperty(canvas, "scrollWidth", {
          configurable: true,
          value: 900,
        });
        Object.defineProperty(canvas, "clientWidth", {
          configurable: true,
          value: 320,
        });
      }
      if (!(figure instanceof HTMLElement)) {
        throw new TypeError("the latest figure is not an element");
      }
      setFocusable(figure, true);
      expect(canvas?.getAttribute("tabindex")).toBe("0");
      expect(img?.getAttribute("width")).not.toBeNull();
      expect(img?.style.getPropertyValue("--bnest-diagram-width")).toBe(
        `${img?.getAttribute("width")}px`,
      );
      expect(
        declaredDiagramBlock(CANVAS_SELECTOR).includes("overflow-x: auto;"),
      ).toBe(true);
      expect(
        declaredDiagramBlock(PICTURE_SELECTOR).includes(PICTURE_WIDTH_RULE),
      ).toBe(true);
      return context;
    }),
    step("the diagram engine stays available", (context) => {
      const state = ensureScene();
      expect(state.importCount).toBe(1);
      expect(drawnFigures(state).length).toBeGreaterThan(0);
      return context;
    }),
  ];
}

/**
 * The diagram engine not being requested.
 * @returns {StepDefinition[]} The step bindings.
 */
function diagramEngineOffSteps(): StepDefinition[] {
  return [
    step("the diagram engine was not requested", (context) => {
      expect(ensureScene().importCount).toBe(0);
      return context;
    }),
    step(
      "the largest allowed flowchart is drawn within the draw time limit",
      (context) => {
        // The time is measured and bounded in Chromium (bnest-app-fe-e2e). Here the source must pass the limits the
        // server and the browser share, and the renderer must draw it.
        const state = ensureScene();
        expect(state.largest).not.toBeNull();
        expect(checkSource(state.largest ?? "")).toBe(true);
        expect(drawnFigures(state).length).toBeGreaterThan(0);
        return context;
      },
    ),
  ];
}

/**
 * The steps the diagram feature binds, in the order the feature file reads them.
 * @returns {StepDefinition[]} The step bindings.
 */
export function codexDiagramSteps(): StepDefinition[] {
  return [
    ...engineAndReplyTextSteps(),
    ...replyDiagramSteps(),
    ...flowchartRedrawSteps(),
    ...pictureLabelSteps(),
    ...pictureOriginSteps(),
    ...pictureScriptSteps(),
    ...pictureTextSteps(),
    ...pictureSizeSteps(),
    ...sizeAndEngineAvailabilitySteps(),
    ...diagramEngineOffSteps(),
  ];
}
