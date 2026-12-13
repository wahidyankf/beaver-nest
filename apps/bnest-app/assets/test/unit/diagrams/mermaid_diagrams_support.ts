import { vi } from "vitest";
import {
  createDiagramRenderer,
  type RendererDeps,
} from "../../../js/diagrams/mermaid_diagrams.js";

export const SELECTOR = 'pre[data-bnest-diagram="mermaid"]';

export const SOURCE = "flowchart TD\n  A --> B";

export const OK_SVG = '<svg viewBox="0 0 360 418"><g><text>A</text></g></svg>';

export const THEME_A = {
  themeVariables: { primaryColor: "rgb(216, 241, 236)" },
  themeSignature: "primaryColor=rgb(216, 241, 236)",
};

export const THEME_B = {
  themeVariables: { primaryColor: "rgb(0, 0, 0)" },
  themeSignature: "primaryColor=rgb(0, 0, 0)",
};

type Theme = typeof THEME_A;

type Callback = (
  entries: { target: Element; isIntersecting: boolean }[],
) => void;

interface FakeIntersection {
  observe(target: Element): void;
  unobserve(target: Element): void;
  disconnect(): void;
  intersect(target: Element): void;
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
        theme: Record<string, string>,
      ) => Promise<{ svg: string }>
    >
  >;
  importEngine: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  discard: ReturnType<typeof vi.fn<() => void>>;
  yieldTurn: ReturnType<typeof vi.fn<() => Promise<void>>>;
  clock: { now: number };
  theme: { current: Theme };
  fireTimers(): void;
  section(): HTMLElement;
  intersection: FakeIntersection | null;
}

function fakeIntersectionObserver(intersection: boolean): {
  createIntersectionObserver: (callback: Callback) => FakeIntersection | null;
  state: { intersection: FakeIntersection | null };
} {
  const state: { intersection: FakeIntersection | null } = {
    intersection: null,
  };
  const createIntersectionObserver = (
    callback: Callback,
  ): FakeIntersection | null => {
    if (!intersection) return null;
    const observed = new Set<Element>();
    const fake: FakeIntersection = {
      observed,
      disconnected: false,
      observe: (target) => observed.add(target),
      unobserve: (target) => observed.delete(target),
      disconnect() {
        observed.clear();
        this.disconnected = true;
      },
      intersect: (target) => callback([{ target, isIntersecting: true }]),
    };
    state.intersection = fake;
    return fake;
  };
  return { createIntersectionObserver, state };
}

function fakeTimerDeps(
  timers: { callback: () => void; cleared: boolean }[],
): Pick<RendererDeps, "setTimer" | "clearTimer"> & { fireTimers: () => void } {
  // Timer handles are numbers, as in the browser; each maps to its fake timer.
  let nextHandle = 1;
  const handles = new Map<number, { callback: () => void; cleared: boolean }>();
  return {
    setTimer: (callback) => {
      const handle = nextHandle;
      nextHandle += 1;
      const timer = { callback, cleared: false };
      timers.push(timer);
      handles.set(handle, timer);
      return handle;
    },
    clearTimer: (handle) => {
      const timer = handles.get(handle);
      if (timer !== undefined) timer.cleared = true;
    },
    fireTimers() {
      for (const timer of timers.splice(0)) {
        if (!timer.cleared) timer.callback();
      }
    },
  };
}

/** A new container inside the page, so the diagrams in it stay connected. */
function sectionIn(root: HTMLElement): HTMLElement {
  const div = document.createElement("div");
  root.append(div);
  return div;
}

/** A fresh page root and a renderer whose engine, theme, clock and timers the test controls. */
export function harness({
  intersection = false,
}: { intersection?: boolean } = {}): Harness {
  const root = document.createElement("div");
  document.body.append(root);

  const renderDiagram = vi.fn<
    (source: string, theme: Record<string, string>) => Promise<{ svg: string }>
    // eslint-disable-next-line @typescript-eslint/require-await -- the renderer contract returns a Promise
  >(async () => ({ svg: OK_SVG }));
  const discard = vi.fn<() => void>();
  const engine = { ENGINE_API: 1, renderDiagram, discard };
  // eslint-disable-next-line @typescript-eslint/require-await -- the importer contract returns a Promise
  const importEngine = vi.fn<() => Promise<unknown>>(async () => engine);
  const yieldTurn = vi.fn<() => Promise<void>>(async () => {});
  const clock = { now: 0 };
  const theme = { current: THEME_A };
  const timers: { callback: () => void; cleared: boolean }[] = [];

  const { createIntersectionObserver, state } =
    fakeIntersectionObserver(intersection);

  const timerDeps = fakeTimerDeps(timers);
  const deps: RendererDeps = {
    importEngine,
    readTheme: () => theme.current,
    now: () => clock.now,
    setTimer: timerDeps.setTimer,
    clearTimer: timerDeps.clearTimer,
    yieldTurn,
    createIntersectionObserver,
  };

  return {
    renderer: createDiagramRenderer(deps),
    root,
    renderDiagram,
    importEngine,
    discard,
    yieldTurn,
    clock,
    theme,
    get intersection() {
      return state.intersection;
    },
    fireTimers: timerDeps.fireTimers,
    section: () => sectionIn(root),
  };
}

/** A marked diagram exactly as the server writes it: the source is text inside the code element. */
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

export const drawnIn = (root: ParentNode): number =>
  root.querySelectorAll('figure[data-bnest-diagram-state="drawn"]').length;

export const reasonIn = (root: ParentNode): string | null =>
  root.querySelector<HTMLElement>("figure[data-reason]")?.dataset["reason"] ??
  null;

/** An engine error with the name and kind the engine module gives a parse failure. */
export function engineError(
  kind: "syntax" | "limits" | "render",
  message: string,
): Error {
  return Object.assign(new Error(message), { name: "DiagramError", kind });
}
