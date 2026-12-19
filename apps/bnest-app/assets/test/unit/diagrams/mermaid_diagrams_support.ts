import { vi } from "vitest";
import { createDiagramRenderer } from "../../../js/diagrams/mermaid_diagrams.js";
import type { RendererDeps } from "../../../js/diagrams/mermaid_diagrams.js";

export const SELECTOR = 'pre[data-bnest-diagram="mermaid"]';

export const SOURCE = "flowchart TD\n  A --> B";

export const OK_SVG = '<svg viewBox="0 0 360 418"><g><text>A</text></g></svg>';

export const THEME_A = {
  themeSignature: "primaryColor=rgb(216, 241, 236)",
  themeVariables: { primaryColor: "rgb(216, 241, 236)" },
};

export const THEME_B = {
  themeSignature: "primaryColor=rgb(0, 0, 0)",
  themeVariables: { primaryColor: "rgb(0, 0, 0)" },
};

type Theme = typeof THEME_A;

// The callback the renderer hands its intersection observer, typed by the renderer's own contract.
type Callback = Parameters<RendererDeps["createIntersectionObserver"]>[0];

interface FakeIntersection {
  observe: (target: Element) => void;
  unobserve: (target: Element) => void;
  disconnect: () => void;
  intersect: (target: Element) => void;
  leave: (target: Element) => void;
  observed: Set<Element>;
  disconnected: boolean;
}

export interface Harness {
  renderer: ReturnType<typeof createDiagramRenderer>;
  root: HTMLElement;
  renderDiagram: ReturnType<
    typeof vi.fn<
      (
        source: string,
        theme: Readonly<Record<string, string>>,
      ) => Promise<{ svg: string }>
    >
  >;
  importEngine: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  discard: ReturnType<typeof vi.fn<() => void>>;
  yieldTurn: ReturnType<typeof vi.fn<() => Promise<void>>>;
  clock: { now: number };
  theme: { current: Theme };
  fireTimers: () => void;
  section: () => HTMLElement;
  intersection: FakeIntersection | null;
}

function fakeIntersectionObserver(intersection: boolean): {
  createIntersectionObserver: (
    onIntersect: Callback,
  ) => FakeIntersection | null;
  state: { intersection: FakeIntersection | null };
} {
  const state: { intersection: FakeIntersection | null } = {
    intersection: null,
  };
  const createIntersectionObserver = (
    onIntersect: Callback,
  ): FakeIntersection | null => {
    if (!intersection) {
      return null;
    }
    const observed = new Set<Element>();
    const fake: FakeIntersection = {
      disconnect() {
        observed.clear();
        this.disconnected = true;
      },
      disconnected: false,
      intersect: (target) => {
        onIntersect([{ isIntersecting: true, target }]);
      },
      leave: (target) => {
        onIntersect([{ isIntersecting: false, target }]);
      },
      observe: (target) => {
        observed.add(target);
      },
      observed,
      unobserve: (target) => {
        observed.delete(target);
      },
    };
    state.intersection = fake;
    return fake;
  };
  return { createIntersectionObserver, state };
}

function fakeTimerDeps(): Pick<RendererDeps, "setTimer" | "clearTimer"> & {
  fireTimers: () => void;
} {
  const timers: { callback: () => void; cleared: boolean }[] = [];
  // Timer handles are numbers, as in the browser; each maps to its fake timer.
  let nextHandle = 1;
  const handles = new Map<number, { callback: () => void; cleared: boolean }>();
  return {
    clearTimer: (handle) => {
      const timer = handles.get(handle);
      if (timer !== undefined) {
        timer.cleared = true;
      }
    },
    fireTimers() {
      for (const timer of timers.splice(0)) {
        if (!timer.cleared) {
          timer.callback();
        }
      }
    },
    setTimer: (fire) => {
      const handle = nextHandle;
      nextHandle += 1;
      const timer = { callback: fire, cleared: false };
      timers.push(timer);
      handles.set(handle, timer);
      return handle;
    },
  };
}

/**
 * A new container inside the page, so the diagrams in it stay connected.
 *
 * @param {HTMLElement} root - The page root that holds the new container.
 * @returns {HTMLElement} The new container.
 */
function sectionIn(root: HTMLElement): HTMLElement {
  const div = document.createElement("div");
  root.append(div);
  return div;
}

/**
 * A fresh page root and a renderer whose engine, theme, clock and timers the test controls.
 *
 * @param {object} [options] - What the fake page offers.
 * @param {boolean} [options.intersection] - Whether the page offers an intersection observer.
 * @returns {Harness} The renderer with the engine, theme, clock and timers the test controls.
 */
export function harness({
  intersection = false,
}: Readonly<{ intersection?: boolean }> = {}): Harness {
  const root = document.createElement("div");
  document.body.append(root);

  const renderDiagram = vi.fn<
    (
      source: string,
      theme: Readonly<Record<string, string>>,
    ) => Promise<{ svg: string }>
  >(async () => ({ svg: OK_SVG }));
  const discard = vi.fn<() => void>();
  const engine = { ENGINE_API: 1, discard, renderDiagram };
  const importEngine = vi.fn<() => Promise<unknown>>(async () => engine);
  const yieldTurn = vi.fn<() => Promise<void>>(async () => {
    // Yields nothing, so the queue runs on at once.
  });
  const clock = { now: 0 };
  const theme = { current: THEME_A };
  const { createIntersectionObserver, state } =
    fakeIntersectionObserver(intersection);

  const timerDeps = fakeTimerDeps();
  const deps: RendererDeps = {
    clearTimer: timerDeps.clearTimer,
    createIntersectionObserver,
    importEngine,
    now: () => clock.now,
    readTheme: () => theme.current,
    setTimer: timerDeps.setTimer,
    yieldTurn,
  };

  return {
    clock,
    discard,
    fireTimers: timerDeps.fireTimers,
    importEngine,
    get intersection() {
      return state.intersection;
    },
    renderDiagram,
    renderer: createDiagramRenderer(deps),
    root,
    section: () => sectionIn(root),
    theme,
    yieldTurn,
  };
}

/**
 * A marked diagram exactly as the server writes it: the source is text inside the code element.
 *
 * @param {string} source - The diagram source.
 * @returns {HTMLPreElement} The marked `pre` element.
 */
export function marked(source: string): HTMLPreElement {
  const pre = document.createElement("pre");
  pre.dataset["bnestDiagram"] = "mermaid";
  const code = document.createElement("code");
  code.textContent = source;
  pre.append(code);
  return pre;
}

/** Lets every queued promise and mutation record run. */
export const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

export const drawnIn = (root: Element): number =>
  root.querySelectorAll('figure[data-bnest-diagram-state="drawn"]').length;

export const reasonIn = (root: Element): string | null =>
  root.querySelector<HTMLElement>("figure[data-reason]")?.dataset["reason"] ??
  null;

/**
 * An engine error with the name and kind the engine module gives a parse failure.
 *
 * @param {"syntax" | "limits" | "render"} kind - The failure kind the engine reports.
 * @param {string} message - The error message.
 * @returns {Error} The error the engine module would throw.
 */
export function engineError(
  kind: "syntax" | "limits" | "render",
  message: string,
): Error {
  return Object.assign(new Error(message), { kind, name: "DiagramError" });
}
