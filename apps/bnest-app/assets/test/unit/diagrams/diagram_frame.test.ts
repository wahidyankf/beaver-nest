// @vitest-environment happy-dom
// ADR 004, Decision 3: the engine runs in a hidden same-origin frame, so Mermaid draws in a document with none of
// the page's style sheets (60 edges took about 6 s in the page, because its `:has()` rules are matched again for
// every measurement). A real frame needs a browser; the end-to-end suite proves the draw. Here the frame is a
// stand-in whose document, load and script events are played by hand, to prove the steps the module takes.

import type { Mock } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FRAME_POLICY,
  HOST_PROPERTY,
  loadEngineInFrame,
  removeEngineFrame,
} from "../../../js/diagrams/diagram_frame.js";
import { LIMITS } from "../../../js/diagrams/diagram_limits.js";
import { asDom, asDouble } from "../../support/boundary";

import { attributeOrEmpty } from "../../support/guards";

const ADDRESS = "/assets/js/diagrams/engine.js";
// The handle the fake timer hands out, so a test can see it cleared.
const TIMER_HANDLE = 7;

interface Host {
  resolve: (engine: unknown) => void;
  reject: (error: unknown) => void;
}

/** The timers of a load, as fakes: the callback of the one timer set is kept so a test can fire it. */
interface FakeTimersResult {
  callback: (() => void) | null;
  cleared: number[];
  setTimer: Mock<(callback: () => void, _ms: number) => number>;
  clearTimer: Mock<(handle: number) => void>;
}

function fakeTimers(): FakeTimersResult {
  const timers = {
    callback: asDouble<(() => void) | null>(null),
    clearTimer: vi.fn<(handle: number) => void>((handle: number) => {
      timers.cleared.push(handle);
    }),
    cleared: asDouble<number[]>([]),
    setTimer: vi.fn<(callback: () => void, _ms: number) => number>(
      (callback: () => void, _ms: number) => {
        timers.callback = callback;
        return TIMER_HANDLE;
      },
    ),
  };
  return timers;
}

/** A page whose frame the tests drive: happy-dom's own frame loading is replaced by a document made by hand. */
interface StartLoadResult {
  loaded: Promise<unknown>;
  frame: HTMLIFrameElement;
  frameDoc: {
    createElement: (tag: string) => HTMLElement;
    head: HTMLHeadElement;
  };
  timers: {
    callback: (() => void) | null;
    cleared: number[];
    setTimer: Mock<(callback: () => void, _ms: number) => number>;
    clearTimer: Mock<(handle: number) => void>;
  };
}

function startLoad(
  timers = fakeTimers(),
  accept: (api: unknown) => boolean = () => true,
): StartLoadResult {
  // The frame's document is a stand-in with a detached head, so happy-dom does not try to fetch the script.
  const frameDoc = {
    createElement: (tag: string) => document.createElement(tag),
    head: document.createElement("head"),
  };
  const created = vi.spyOn(document, "createElement");
  const loaded = loadEngineInFrame(document, ADDRESS, timers, accept);
  const frame = created.mock.results
    .map((result) => asDom<Element>(result.value))
    .find(
      (element): element is HTMLIFrameElement =>
        element instanceof HTMLIFrameElement,
    );
  created.mockRestore();
  if (frame === undefined) {
    throw new Error("the module created no frame");
  }
  Object.defineProperty(frame, "contentDocument", {
    configurable: true,
    value: frameDoc,
  });
  return { frame, frameDoc, loaded, timers };
}

function hostOf(frame: HTMLElement): Host {
  return asDouble<Host>(Reflect.get(frame, HOST_PROPERTY));
}

describe("removeEngineFrame", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("removes the frame of a started engine, so a draw in it can no longer run", async () => {
    const { loaded, frame } = startLoad();
    const engine = {
      renderDiagram: () => {
        // The engine double renders nothing.
      },
    };
    hostOf(frame).resolve(engine);
    await loaded;
    expect(frame.isConnected).toBe(true);

    removeEngineFrame(engine);

    expect(frame.isConnected).toBe(false);
  });

  it("does nothing for a value no frame started", () => {
    expect(() => {
      removeEngineFrame({});
    }).not.toThrow();
  });

  it("does nothing for a value that is not an object", () => {
    expect(() => {
      removeEngineFrame(null);
    }).not.toThrow();
  });
});

describe("loadEngineInFrame: the frame", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("puts one hidden, inert frame in standards mode in the body and nothing else", () => {
    const { frame } = startLoad();

    expect(document.body.children).toHaveLength(1);
    expect(document.body.firstElementChild).toBe(frame);
    expect(frame.getAttribute("aria-hidden")).toBe("true");
    expect(frame.getAttribute("tabindex")).toBe("-1");
    expect(frame.inert).toBe(true);
    expect(frame.getAttribute("style")).toContain("visibility:hidden");
    expect(frame.getAttribute("srcdoc")).toBe(
      "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:\">",
    );
    expect(frame.hasAttribute("src")).toBe(false);
  });
  // ADR 004, Decision 3: a draw in the frame must not reach the network. The frame's own policy refuses every request
  // except the engine's script from this origin, and the picture's own data address, so a diagram that names an outside
  // picture or stylesheet cannot make the browser fetch it. The policy sits in the frame's first markup, before any script.
  it("gives the frame a policy that refuses every request but its own script and data pictures", () => {
    const { frame } = startLoad();
    const srcdoc = attributeOrEmpty(frame, "srcdoc");
    const policy =
      /<meta http-equiv="Content-Security-Policy" content="(?<policy>[^"]*)">/u.exec(
        srcdoc,
      )?.[1];

    expect(policy).toBe(FRAME_POLICY);
    // The policy is the first markup after the doctype, so it is in force before the engine's script is appended.
    expect(
      srcdoc.startsWith(
        '<!doctype html><meta http-equiv="Content-Security-Policy"',
      ),
    ).toBe(true);
    expect(FRAME_POLICY.split(";").map((part) => part.trim())).toEqual([
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'unsafe-inline'",
      "img-src data:",
    ]);
  });
});

describe("loadEngineInFrame: the script and the hand-over", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("starts the timer with the engine start timeout, which is longer than a draw's timeout", () => {
    const { timers } = startLoad();

    expect(timers.setTimer).toHaveBeenCalledWith(
      expect.any(Function),
      LIMITS.engineStartTimeoutMs,
    );
    // The first start also fetches the engine's chunks (about 1.4 MB), so it may take longer than one draw.
    expect(LIMITS.engineStartTimeoutMs).toBeGreaterThan(LIMITS.renderTimeoutMs);
  });
  it("adds the module as a script with an absolute address when the frame has loaded", () => {
    const { frame, frameDoc } = startLoad();

    frame.dispatchEvent(new Event("load"));

    const script = frameDoc.head.querySelector("script");
    expect(script?.getAttribute("type")).toBe("module");
    expect(script?.getAttribute("src")).toBe(
      new URL(ADDRESS, document.baseURI).href,
    );
  });
  it("resolves to the API the module hands to the frame's host, and keeps the frame", async () => {
    const { loaded, frame, timers } = startLoad();
    frame.dispatchEvent(new Event("load"));
    const api = {
      renderDiagram: vi.fn<(...args: readonly unknown[]) => unknown>(),
    };

    hostOf(frame).resolve(api);

    await expect(loaded).resolves.toBe(api);
    expect(timers.cleared).toEqual([TIMER_HANDLE]);
    expect(document.body.contains(frame)).toBe(true);
  });
});

describe("loadEngineInFrame: failures of the frame", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("rejects with the error the module hands to the frame's host, and removes the frame", async () => {
    const { loaded, frame } = startLoad();
    const error = new Error("the engine chunk failed");

    hostOf(frame).reject(error);

    await expect(loaded).rejects.toBe(error);
    expect(document.body.contains(frame)).toBe(false);
  });
  it("rejects and removes the frame when the script fails to load", async () => {
    const { loaded, frame, frameDoc, timers } = startLoad();
    frame.dispatchEvent(new Event("load"));

    frameDoc.head.querySelector("script")?.dispatchEvent(new Event("error"));

    await expect(loaded).rejects.toThrow("did not load");
    expect(document.body.contains(frame)).toBe(false);
    expect(timers.cleared).toEqual([TIMER_HANDLE]);
  });
  it("rejects and removes the frame when the frame has no document", async () => {
    const { loaded, frame } = startLoad();
    Object.defineProperty(frame, "contentDocument", { value: null });

    frame.dispatchEvent(new Event("load"));

    await expect(loaded).rejects.toThrow("no document");
    expect(document.body.contains(frame)).toBe(false);
  });
});

describe("loadEngineInFrame: failures of the hand-over", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });
  afterEach(() => {
    document.body.innerHTML = "";
  });
  it("rejects and removes the frame when the hand-over is not accepted, so a later start gets a new frame", async () => {
    const { loaded, frame, timers } = startLoad(fakeTimers(), () => false);

    hostOf(frame).resolve({ renderDiagram: "not a function" });

    await expect(loaded).rejects.toThrow("gave no engine");
    expect(document.body.contains(frame)).toBe(false);
    expect(timers.cleared).toEqual([TIMER_HANDLE]);
  });
  it("rejects and removes the frame when the module does not start in time", async () => {
    const { loaded, frame, timers } = startLoad();

    timers.callback?.();

    await expect(loaded).rejects.toThrow("did not start");
    expect(document.body.contains(frame)).toBe(false);
  });
});
