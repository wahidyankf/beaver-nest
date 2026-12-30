import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Window } from "happy-dom";
import { createDiagramRenderer } from "../../js/diagrams/mermaid_diagrams.js";
import type { RendererDeps } from "../../js/diagrams/mermaid_diagrams.js";
import { renderDiagram as fakeRender } from "../support/fake_diagram_engine";
import { fromJson } from "../support/boundary";

// oxlint-disable-next-line unicorn/prefer-import-meta-properties -- vitest leaves import.meta.dirname undefined, so the module URL is read here
const here = path.dirname(fileURLToPath(import.meta.url));

const FIXTURE_PATH = path.resolve(
  here,
  "../../../../../libs/ts-test-support/src/codex/codex_fixture_replies.json",
);

// The production rendering of each pinned reply, from `codex_rendered_replies.json`. This binding reads the stored pin,
// so it goes red only after the pin is regenerated. The ExUnit gate (`codex_rendered_replies_test.exs`) is the one
// that detects a change to the server's output, and it fails at once. Regenerate the pin only for an intended change.
const RENDERED_REPLIES = fromJson<Record<string, string>>(
  readFileSync(
    path.resolve(here, "../support/codex_rendered_replies.json"),
    "utf8",
  ),
);

export function renderedReply(prompt: string): Node[] {
  const html = RENDERED_REPLIES[prompt];
  if (html === undefined) {
    throw new Error(`no pinned rendering for ${JSON.stringify(prompt)}`);
  }
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return [...holder.childNodes];
}

export const MARKER = 'pre[data-bnest-diagram="mermaid"]';

const GLOBAL_NAMES = [
  "window",
  "document",
  "Element",
  "HTMLElement",
  "Node",
  "MutationObserver",
] as const;

const FIXTURES = fromJson<Record<string, { text: string }>>(
  readFileSync(FIXTURE_PATH, "utf8"),
);

/**
 * The mermaid fences of one canned reply, in order.
 * @param {string} prompt - The prompt the canned reply answers.
 * @returns {string[]} The mermaid sources.
 */
function diagramsOf(prompt: string): string[] {
  const text = FIXTURES[prompt]?.text;
  if (text === undefined) {
    throw new Error(`no fixture reply for ${JSON.stringify(prompt)}`);
  }
  return [...text.matchAll(/```mermaid\n(?<source>[\s\S]*?)\n```/gu)].map(
    (match) => match[1] ?? "",
  );
}

export function sourceOf(prompt: string, index = 0): string {
  const source = diagramsOf(prompt)[index];
  if (source === undefined) {
    throw new Error(
      `fixture ${JSON.stringify(prompt)} has no diagram ${index}`,
    );
  }
  return source;
}

export const FLOWCHART = "flowchart TD\n  A --> B";

export const SVG_URL_PREFIX = "data:image/svg+xml";

// An attribute or a CSS url that names another origin. A namespace URL (`xmlns="http://..."`) is not a request.
export const EXTERNAL_REFERENCE =
  /\b(?:href|src)\s*=\s*["']?\s*https?:|url\(\s*["']?\s*https?:/iu;

// What a hostile reply would have Mermaid draw if it let markup through: a script, an event handler, a foreign
// object, an external image and a javascript: link. The renderer's SVG check must refuse it.
export const HOSTILE_SVG =
  '<svg viewBox="0 0 10 10" onload="window.__bnestRan = 1"><script>window.__bnestRan = 1</script>' +
  '<foreignObject><img src="https://evil.test/a.png"></foreignObject>' +
  '<image href="https://evil.test/b.png"/><a href="javascript:window.__bnestRan = 1"><text>x</text></a></svg>';

export interface Scene {
  window: Window;
  root: HTMLElement;
  renderer: ReturnType<typeof createDiagramRenderer> | null;
  watcher: { disconnect: () => void } | null;
  engineAvailable: boolean;
  importCount: number;
  renderCount: number;
  nextReply: number;
  figure: Element | null;
  largest: string | null;
  /** When set, the engine answers every draw with this SVG (the hostile scenario). */
  hostileSvg: string | null;
  /** Starts that still fail before the engine loads (the first start in the retry scenario). */
  engineFailuresLeft: number;
  /** Added to the renderer's clock, so the retry window passes without a wait. */
  clockOffset: number;
}

let scene: Scene | null = null;

let saved = new Map<string, unknown>();

function dependencies(state: Scene): RendererDeps {
  const engine = {
    ENGINE_API: 1,
    renderDiagram: async (source: string) => {
      state.renderCount += 1;
      if (state.hostileSvg !== null) {
        return { svg: state.hostileSvg };
      }
      return fakeRender(source);
    },
  };
  return {
    clearTimer: (): void => {
      // This clock schedules no timer, so there is none to clear.
    },
    // No viewport observer: every marked diagram is drawn as soon as it is seen.
    createIntersectionObserver: () => null,
    importEngine: async () => {
      state.importCount += 1;
      if (!state.engineAvailable) {
        throw new Error("the diagram engine could not be fetched");
      }
      if (state.engineFailuresLeft > 0) {
        state.engineFailuresLeft -= 1;
        throw new Error("the diagram engine failed to start");
      }
      return engine;
    },
    now: () => performance.now() + state.clockOffset,
    readTheme: () => ({
      themeSignature: "codex-fixture-theme",
      themeVariables: {},
    }),
    // No draw in these scenarios waits on the timeout, so the timer never needs to fire.
    setTimer: () => 0,
    yieldTurn: async (): Promise<void> =>
      new Promise((resolve) => {
        setTimeout(resolve, 0);
      }),
  };
}

function installGlobals(window: Window): void {
  saved = new Map();
  const values: Record<(typeof GLOBAL_NAMES)[number], unknown> = {
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    MutationObserver: window.MutationObserver,
    Node: window.Node,
    document: window.document,
    window,
  };
  for (const name of GLOBAL_NAMES) {
    saved.set(name, Reflect.get(globalThis, name));
    Reflect.set(globalThis, name, values[name]);
  }
}

function restoreGlobals(): void {
  for (const [name, value] of saved) {
    Reflect.set(globalThis, name, value);
  }
  saved = new Map();
}

export function ensureScene(): Scene {
  if (scene !== null) {
    return scene;
  }
  const window = new Window({ url: "https://bnest.test/chat" });
  installGlobals(window);
  const root = document.createElement("div");
  root.id = "chat-conversation";
  document.body.append(root);
  // The renderer's fake engine reports its calls into this scene, so the scene is built first.
  const state: Scene = {
    clockOffset: 0,
    engineAvailable: true,
    engineFailuresLeft: 0,
    figure: null,
    hostileSvg: null,
    importCount: 0,
    largest: null,
    nextReply: 1,
    renderCount: 0,
    renderer: null,
    root,
    watcher: null,
    window,
  };
  state.renderer = createDiagramRenderer(dependencies(state));
  scene = state;
  return state;
}

/** Stops the watcher and removes the page, so no scenario reaches the next one. */
export function resetCodexDiagram(): void {
  if (scene !== null) {
    scene.watcher?.disconnect();
    scene.window.close();
  }
  scene = null;
  restoreGlobals();
}
