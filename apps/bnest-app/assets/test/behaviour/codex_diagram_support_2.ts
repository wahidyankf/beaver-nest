import type { StepDefinition, StepHandler } from "./family_chat.steps";
import type { Scene } from "./codex_diagram_support";
import {
  HOSTILE_SVG,
  MARKER,
  ensureScene,
  renderedReply,
  sourceOf,
} from "./codex_diagram_support";

/** More turns than the renderer's queue needs to draw every marked diagram. */
const SETTLE_TURNS_MAX = 200;

export function markedBlock(source: string): Element {
  const pre = document.createElement("pre");
  pre.dataset["bnestDiagram"] = "mermaid";
  const code = document.createElement("code");
  code.textContent = source;
  pre.append(code);
  return pre;
}

// What the server writes for a fence it refuses: an ordinary code block, then a note.
function paragraph(text: string): Element {
  const p = document.createElement("p");
  p.textContent = text;
  return p;
}

export function addReply(state: Scene, children: readonly Node[]): void {
  const article = document.createElement("article");
  article.dataset["role"] = "assistant-message";
  article.id = `assistant-message-${state.nextReply}`;
  state.nextReply += 1;
  const body = document.createElement("div");
  body.className = "markdown-body";
  body.append(...children);
  article.append(body);
  state.root.append(article);
}

// Lets the renderer's queue run until no marked diagram is left in the page.
export async function settle(state: Scene): Promise<void> {
  for (let turn = 0; turn < SETTLE_TURNS_MAX; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn lets the queued work run before the next check, so the turns cannot overlap
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    if (state.root.querySelector(MARKER) === null) {
      return;
    }
  }
  throw new Error("a marked diagram was never replaced");
}

// Draws every marked diagram in the page: one watcher per conversation, as the ChatDiagrams hook keeps.
export async function drawMarked(state: Scene): Promise<void> {
  if (state.renderer === null) {
    throw new Error("the diagram renderer is not ready");
  }
  state.watcher ??= state.renderer.observeDiagrams(state.root, {
    focusable: true,
  });
  await settle(state);
}

export function drawnFigures(state: Scene): Element[] {
  return [
    ...state.root.querySelectorAll(
      'figure.bnest-diagram[data-bnest-diagram-state="drawn"]',
    ),
  ];
}

export function latestFigure(state: Scene): Element {
  const figure = drawnFigures(state).at(-1);
  if (figure === undefined) {
    throw new Error("no drawn diagram is on the page");
  }
  return figure;
}

function bindMarked(prompt: string, index = 0): StepHandler {
  return (context) => {
    const state = ensureScene();
    addReply(state, [markedBlock(sourceOf(prompt, index))]);
    return context;
  };
}

function givenDrawn(prompt: string): StepHandler {
  return async (context) => {
    const state = ensureScene();
    addReply(state, [markedBlock(sourceOf(prompt))]);
    await drawMarked(state);
    state.figure = latestFigure(state);
    return context;
  };
}

export const step = (
  expression: string,
  handler: StepHandler,
): StepDefinition => ({
  expression,
  handler,
});

/**
 * The diagram engine failing to load or start, and hostile diagram text in a reply.
 * @returns {StepDefinition[]} The step bindings.
 */
export function engineAndReplyTextSteps(): StepDefinition[] {
  return [
    step("the diagram engine cannot be loaded", (context) => {
      ensureScene().engineAvailable = false;
      return context;
    }),
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A Codex diagram draws after the diagram engine starts on a later try
    step("the first start of the diagram engine fails", (context) => {
      ensureScene().engineFailuresLeft = 1;
      return context;
    }),
    step(
      "a completed Codex reply marks a flowchart for drawing",
      bindMarked("Show a flowchart"),
    ),
    step(
      "a completed Codex reply marks a flowchart with a syntax error for drawing",
      bindMarked("Show a broken diagram"),
    ),
    step("a completed Codex reply holds hostile diagram text", (context) => {
      const state = ensureScene();
      // Mermaid escapes the diagram text, so this engine stands in for one that let markup through. The renderer's
      // SVG check (the real svgToImage) must refuse the picture, and the text stays as text.
      state.hostileSvg = HOSTILE_SVG;
      // The reply is what the server renders for the hostile fixture: the labels fence marked, the click and the
      // shape-data fences refused with their notes. Removing the shape-data gate on the server changes this output.
      addReply(state, renderedReply("Show hostile diagram text"));
      return context;
    }),
    step(
      "a completed Codex reply shows a drawn flowchart with its source open",
      async (context) => {
        const state = ensureScene();
        await givenDrawn("Show a flowchart")(context);
        latestFigure(state).querySelector("details")?.setAttribute("open", "");
        return context;
      },
    ),
    step(
      "a completed Codex reply shows a drawn flowchart",
      givenDrawn("Show a flowchart"),
    ),
  ];
}

/**
 * A reply with no diagram, and a reply whose marked diagrams the browser draws.
 * @returns {StepDefinition[]} The step bindings.
 */
export function replyDiagramSteps(): StepDefinition[] {
  return [
    step(
      "a completed Codex reply marks a wide flowchart for drawing",
      bindMarked("Show a wide flowchart"),
    ),
    step(
      "a completed Codex reply marks the largest allowed flowchart for drawing",
      (context) => {
        const state = ensureScene();
        const source = sourceOf("Show the largest allowed flowchart");
        state.largest = source;
        addReply(state, [markedBlock(source)]);
        return context;
      },
    ),
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A Codex chat without a diagram does not load the diagram engine
    step("a completed Codex reply has no diagram", (context) => {
      addReply(ensureScene(), [
        paragraph("Here is a plain answer. It has no diagram."),
      ]);
      return context;
    }),

    // When
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A Codex diagram with a syntax error stays visible as source with a note
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A diagram that carries settings is not drawn and shows a note
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The largest allowed Codex flowchart is drawn within the time budget
    step("the browser draws the marked diagrams", async (context) => {
      await drawMarked(ensureScene());
      return context;
    }),
    step("a later reply changes the conversation", async (context) => {
      const state = ensureScene();
      addReply(state, [paragraph("Here is a plain answer.")]);
      await settle(state);
      return context;
    }),
    // @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Clearing the Codex chat removes its diagrams and the next reply draws again
  ];
}
