// ADR 004, Decisions 3 and 4: one draw of one diagram. The engine (Mermaid) starts lazily, on the first draw that
// needs it. A failed start is remembered for engineRetryMs, and within that window every draw reports `unavailable`
// without a new start; after the window the next draw starts the engine again, in a new frame. Each draw races the
// render timeout. The page cap counts successful draws.

import { LIMITS } from "./diagram_limits.js";
import { svgToImage } from "./diagram_figure.js";

/**
 * Why a diagram is shown as its source (ADR 004, Decision 3). The note texts are in diagram_figure.js.
 *
 * @typedef {"syntax" | "limits" | "render" | "timeout" | "unavailable" | "unsafe" | "page-limit"} Reason
 */

/**
 * @typedef {{ image: { src: string, width: number, height: number } } | { reason: Reason }} DrawOutcome
 */

/**
 * @typedef {{
 *   ENGINE_API: 1,
 *   renderDiagram: (source: string, themeVariables: Record<string, string>) => Promise<{ svg: string }>,
 *   discard?: () => void
 * }} EngineModule
 */

/**
 * The services a draw needs. A test supplies fakes; the browser supplies the real ones.
 *
 * @typedef {{
 *   importEngine: () => Promise<unknown>,
 *   now: () => number,
 *   setTimer: (callback: () => void, ms: number) => number,
 *   clearTimer: (handle: number) => void
 * }} DrawDeps
 */

/** A failure a draw step raises, carrying the reason the reader is told. */
export class DrawFailureError extends Error {
  /** @type {Reason} */
  reason;

  /** @param {Reason} reason */
  constructor(reason) {
    super(reason);
    this.name = "DrawFailureError";
    this.reason = reason;
  }
}

/**
 * @param {unknown} value
 * @returns {value is EngineModule}
 */
function isEngineModule(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    "ENGINE_API" in value &&
    value.ENGINE_API === 1 &&
    "renderDiagram" in value &&
    typeof value.renderDiagram === "function"
  );
}

/**
 * The `kind` an engine error carries, or null for any other value.
 *
 * @param {unknown} error
 * @returns {unknown}
 */
function engineKindOf(error) {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  return "name" in error && error.name === "DiagramError" && "kind" in error
    ? error.kind
    : null;
}

/**
 * The reason for a draw error: the engine's own kind (`syntax` or `limits`) when it gives one, or `render`
 * for anything else.
 *
 * @param {unknown} error
 * @returns {Reason}
 */
export function reasonOf(error) {
  if (error instanceof DrawFailureError) {
    return error.reason;
  }
  const kind = engineKindOf(error);
  return kind === "syntax" || kind === "limits" ? kind : "render";
}

/**
 * @param {DrawDeps} deps
 * @param {{ module: EngineModule | null, failedAt: number | null }} state
 * @returns {Promise<EngineModule>}
 */
async function loadEngine(deps, state) {
  if (state.module !== null) {
    return state.module;
  }
  if (
    state.failedAt !== null &&
    deps.now() - state.failedAt < LIMITS.engineRetryMs
  ) {
    throw new DrawFailureError("unavailable");
  }
  try {
    const loaded = await deps.importEngine();
    if (!isEngineModule(loaded)) {
      throw new Error("the diagram engine has another API version");
    }
    state.module = loaded;
    state.failedAt = null;
    return loaded;
  } catch {
    state.failedAt = deps.now();
    throw new DrawFailureError("unavailable");
  }
}

/**
 * Races the work against the render timeout. The work is not cancelled; a late result is ignored.
 *
 * @template T - what the work resolves to
 * @param {DrawDeps} deps
 * @param {Promise<T>} work
 * @returns {Promise<T>}
 */
async function withTimeout(deps, work) {
  /** @type {{handle: number, fired: boolean}} */
  const timer = { fired: false, handle: 0 };
  /** @type {Promise<never>} */
  const timeout = new Promise((_resolve, reject) => {
    timer.handle = deps.setTimer(() => {
      timer.fired = true;
      reject(new DrawFailureError("timeout"));
    }, LIMITS.renderTimeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    // A timer that fired needs no clearing; the work settling first clears it.
    if (!timer.fired) {
      deps.clearTimer(timer.handle);
    }
  }
}

/**
 * The picture of a successful draw. A picture the SVG check refuses is an `unsafe` failure.
 *
 * @param {{ svg: string }} result
 * @returns {{ src: string, width: number, height: number }}
 */
function pictureOf(result) {
  try {
    return svgToImage(result.svg);
  } catch {
    throw new DrawFailureError("unsafe");
  }
}

/**
 * Drops an engine whose draw timed out: its frame goes, and the next draw starts the engine again. The draw may be
 * stuck in the engine's own queue, so the engine cannot be trusted with the next draw.
 *
 * @param {{ module: EngineModule | null }} state
 * @param {EngineModule} engine
 */
function discardTimedOut(state, engine) {
  if (state.module === engine) {
    state.module = null;
  }
  engine.discard?.();
}

/**
 * Renders on the engine within the render timeout, dropping the engine when the timeout wins.
 *
 * @param {DrawDeps} deps
 * @param {{ module: EngineModule | null }} state
 * @param {EngineModule} engine
 * @param {{ source: string, themeVariables: Record<string, string> }} diagram
 * @returns {Promise<{ svg: string }>}
 */
async function renderInTime(deps, state, engine, { source, themeVariables }) {
  try {
    return await withTimeout(
      deps,
      engine.renderDiagram(source, themeVariables),
    );
  } catch (error) {
    if (reasonOf(error) === "timeout") {
      discardTimedOut(state, engine);
    }
    throw error;
  }
}

/**
 * @param {DrawDeps} deps
 * @param {{ module: EngineModule | null, failedAt: number | null, drawn: number }} state
 * @param {string} source
 * @param {Record<string, string>} themeVariables
 * @returns {Promise<DrawOutcome>}
 */
async function drawSource(deps, state, source, themeVariables) {
  if (state.drawn >= LIMITS.maxPerPage) {
    return { reason: "page-limit" };
  }
  try {
    const loaded = await loadEngine(deps, state);
    const result = await renderInTime(deps, state, loaded, {
      source,
      themeVariables,
    });
    const image = pictureOf(result);
    state.drawn += 1;
    return { image };
  } catch (error) {
    return { reason: reasonOf(error) };
  }
}

/**
 * One drawer per page: the engine, the failed-load window and the page count are shared by every draw.
 *
 * @param {DrawDeps} deps
 * @returns {{ draw: (source: string, themeVariables: Record<string, string>) => Promise<DrawOutcome> }}
 */
export function createDrawer(deps) {
  /** @type {{ module: EngineModule | null, failedAt: number | null, drawn: number }} */
  const state = { drawn: 0, failedAt: null, module: null };
  return {
    draw: (source, themeVariables) =>
      drawSource(deps, state, source, themeVariables),
  };
}
