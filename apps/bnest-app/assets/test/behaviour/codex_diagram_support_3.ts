import { expect } from "vitest";
import { LIMITS } from "../../js/diagrams/diagram_limits.js";
import type { StepDefinition } from "./family_chat.steps";
import { asDom } from "../support/boundary";
import {
  addReply,
  drawMarked,
  drawnFigures,
  latestFigure,
  markedBlock,
  settle,
  step,
} from "./codex_diagram_support_2";
import {
  EXTERNAL_REFERENCE,
  FLOWCHART,
  SVG_URL_PREFIX,
  ensureScene,
  sourceOf,
} from "./codex_diagram_support";

/**
 * A flowchart drawn again after a change, a clear, a cut network, or the retry window.
 * @returns {StepDefinition[]} The step bindings.
 */
export function flowchartRedrawSteps(): StepDefinition[] {
  return [
    step("the visitor clears the chat in the browser", (context) => {
      ensureScene().root.replaceChildren();
      return context;
    }),
    step("a later reply marks a flowchart for drawing", async (context) => {
      const state = ensureScene();
      addReply(state, [markedBlock(sourceOf("Show a second flowchart"))]);
      await settle(state);
      return context;
    }),
    step("the diagram engine retry window has passed", (context) => {
      ensureScene().clockOffset += LIMITS.engineRetryMs;
      return context;
    }),
    step("the network is cut", (context) => {
      // The engine is already in memory after its first load, so cutting the network must not stop a draw.
      ensureScene().engineAvailable = false;
      return context;
    }),
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A Codex diagram draws again offline after it was drawn once
    step("the browser draws the same flowchart again", async (context) => {
      const state = ensureScene();
      addReply(state, [markedBlock(FLOWCHART)]);
      await settle(state);
      return context;
    }),
    step("the chat page loads", async (context) => {
      await drawMarked(ensureScene());
      return context;
    }),

    // Then
  ];
}

/**
 * The labelled picture the browser shows.
 * @returns {StepDefinition[]} The step bindings.
 */
export function pictureLabelSteps(): StepDefinition[] {
  return [
    step("the picture is labelled {string}", (context, label: string) => {
      const canvas = latestFigure(ensureScene()).querySelector(
        ".bnest-diagram-canvas",
      );
      expect(canvas?.getAttribute("role")).toBe("img");
      expect(canvas?.getAttribute("aria-label")?.startsWith(`${label}.`)).toBe(
        true,
      );
      return context;
    }),
    step(
      "the diagram source {string} is kept as text",
      (context, source: string) => {
        const texts = [
          ...ensureScene().root.querySelectorAll("figure pre code"),
        ].map((code) => code.textContent);
        expect(texts.some((text) => text.includes(source))).toBe(true);
        return context;
      },
    ),
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A Codex flowchart is drawn as a picture
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Hostile Codex diagram text is inert
  ];
}

/**
 * The picture loading nothing from another origin, and its note.
 * @returns {StepDefinition[]} The step bindings.
 */
export function pictureOriginSteps(): StepDefinition[] {
  return [
    step("the picture loads nothing from another origin", (context) => {
      const state = ensureScene();
      // A figure must exist before the loop, so an empty page cannot pass. Each picture is decoded and checked.
      const figures = [...state.root.querySelectorAll("figure.bnest-diagram")];
      expect(figures.length).toBeGreaterThan(0);
      for (const figure of figures) {
        const img = figure.querySelector<HTMLElement>("img");
        if (
          asDom<HTMLElement>(figure).dataset["bnestDiagramState"] === "drawn"
        ) {
          expect(img).not.toBeNull();
        }
        if (img === null) {
          continue;
        }
        const src = img.getAttribute("src") ?? "";
        expect(src.startsWith(SVG_URL_PREFIX)).toBe(true);
        const svg = decodeURIComponent(src.slice(src.indexOf(",") + 1));
        expect(svg.startsWith("<svg")).toBe(true);
        expect(EXTERNAL_REFERENCE.test(svg)).toBe(false);
      }
      for (const element of state.root.querySelectorAll(
        "figure [src], figure [href]",
      )) {
        for (const name of ["src", "href"]) {
          const value = element.getAttribute(name) ?? "";
          expect(/^https?:/iu.test(value)).toBe(false);
        }
      }
      return context;
    }),
    step("the diagram shows the note {string}", (context, note: string) => {
      const notes = [
        ...ensureScene().root.querySelectorAll("figure p.bnest-diagram-note"),
      ];
      expect(notes.map((element) => element.textContent)).toContain(note);
      return context;
    }),
  ];
}

/**
 * No script or event handler in the diagram text runs.
 * @returns {StepDefinition[]} The step bindings.
 */
export function pictureScriptSteps(): StepDefinition[] {
  return [
    step("no script or event handler from the diagram text runs", (context) => {
      const state = ensureScene();
      expect(state.root.querySelector("script")).toBeNull();
      for (const element of state.root.querySelectorAll("*")) {
        for (const attribute of element.getAttributeNames()) {
          expect(attribute.startsWith("on")).toBe(false);
        }
      }
      return context;
    }),
    step(
      "the diagram with shape data is not drawn and shows the note that settings are not allowed",
      (context) => {
        const { root } = ensureScene();
        const shape = [...root.querySelectorAll("code.language-mermaid")].find(
          (code) => code.textContent.includes("imageSquare"),
        );
        expect(shape).toBeDefined();
        const pre = shape?.closest("pre");
        expect(pre).toBeTruthy();
        expect(asDom<HTMLElement>(pre).dataset["bnestDiagram"]).toBeUndefined();
        // No element the server marked for drawing carries the shape-data text.
        for (const marked of root.querySelectorAll("[data-bnest-diagram]")) {
          expect(marked.textContent).not.toContain("imageSquare");
        }
        expect(pre?.nextElementSibling?.querySelector("em")?.textContent).toBe(
          "Diagram not drawn: it uses settings that are not allowed.",
        );
        return context;
      },
    ),
  ];
}

/**
 * The diagram text as text only, and the picture still shown or gone.
 * @returns {StepDefinition[]} The step bindings.
 */
export function pictureTextSteps(): StepDefinition[] {
  return [
    step("the diagram text shows as text only", (context) => {
      // The hostile picture is refused by the SVG check, so its figure is the note with the source as text.
      const figure = ensureScene().root.querySelector(
        'figure.bnest-diagram[data-reason="unsafe"]',
      );
      expect(figure).not.toBeNull();
      expect(figure?.querySelector("img")).toBeNull();
      const code = figure?.querySelector("pre code");
      expect(code?.children.length).toBe(0);
      expect(code?.textContent).toContain("<script>");
      return context;
    }),
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A drawn diagram stays drawn and keeps its source open when the conversation grows
    step("the picture is still shown and not redrawn", (context) => {
      const state = ensureScene();
      expect(state.figure).not.toBeNull();
      expect(state.root.querySelector("figure")).toBe(state.figure);
      return context;
    }),
    step("the diagram source is still open", (context) => {
      const state = ensureScene();
      expect(state.figure?.querySelector("details")?.hasAttribute("open")).toBe(
        true,
      );
      return context;
    }),
    step(
      "the conversation holds {int} flowchart picture(s)",
      (context, count: string) => {
        expect(drawnFigures(ensureScene())).toHaveLength(Number(count));
        return context;
      },
    ),
    step("no diagram picture remains", (context) => {
      expect(
        ensureScene().root.querySelectorAll("figure.bnest-diagram"),
      ).toHaveLength(0);
      return context;
    }),
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A narrow Codex diagram fits a 320 pixel bubble
  ];
}
