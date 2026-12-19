// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/scroll_follow.js`: a scrolling region that stays on its newest content while the
// reader is at its bottom, and leaves a reader who scrolled up where they are (the Codex conversation and the Family
// Chat history share it). happy-dom has no layout, so the region's metrics are modelled here the way a browser clamps
// them: a scroll position can never pass `scrollHeight - clientHeight`.

import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import { createBottomFollower } from "../../js/scroll_follow.js";
import { scrollToBottom } from "../../js/family_chat/message_render.js";
import { asDouble } from "../support/boundary";

interface Metrics {
  content: number;
  box: number;
  top: number;
}

/**
 * A region of `box` pixels showing `content` pixels of messages, with its scroll position clamped as a browser does.
 *
 * @param {number} content - The height of the messages, in pixels.
 * @param {number} box - The height of the region, in pixels.
 * @returns {{ el: HTMLElement, metrics: Metrics, grow: (pixels: number) => void }} The region element, its
 * measurements, and a way to grow its content.
 */
function regionOf(
  content: number,
  box: number,
): { el: HTMLElement; metrics: Metrics; grow: (pixels: number) => void } {
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  const metrics: Metrics = { box, content, top: 0 };
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    get: () => metrics.content,
  });
  Object.defineProperty(el, "clientHeight", {
    configurable: true,
    get: () => metrics.box,
  });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => metrics.top,
    set: (value: number) => {
      metrics.top = Math.max(0, Math.min(value, metrics.content - metrics.box));
    },
  });
  const grow = (pixels: number): void => {
    metrics.content += pixels;
  };
  return { el, grow, metrics };
}

/**
 * A reply arrives: a message is added below and the content grows by `pixels`.
 *
 * @param {HTMLElement} el - The scroll region.
 * @param {(pixels: number) => void} grow - Grows the region's content.
 * @param {number} pixels - How much the content grows, in pixels.
 */
function reply(
  el: HTMLElement,
  grow: (pixels: number) => void,
  pixels: number,
): void {
  grow(pixels);
  el.append(document.createElement("p"));
}

/** Lets the observers' queued callbacks run. */
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

/**
 * The reader scrolls to `top` and the browser reports it.
 *
 * @param {HTMLElement} el - The scroll region.
 * @param {number} top - The scroll position the reader moves to.
 */
function scrollTo(el: HTMLElement, top: number): void {
  el.scrollTop = top;
  el.dispatchEvent(new Event("scroll"));
}

// The usual region: 1000 px of messages in a 300 px window, so its bottom is at 700.
const CONTENT = 1000;
const BOX = 300;
const BOTTOM = CONTENT - BOX;
// A reply, a picture that loads, and two places a reader scrolls up to.
const REPLY = 200;
const PICTURE = 400;
const SCROLLED_UP = 100;
const READER_POSITION = 400;
// The region loses height: to 240 px, or to 180 px within one frame.
const SHRUNK_BOX = 240;
const SAME_FRAME_BOX = 180;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createBottomFollower: a reader at the bottom", () => {
  it("opens at the newest content", () => {
    const { el, metrics } = regionOf(CONTENT, BOX);
    createBottomFollower(el);
    expect(metrics.top).toBe(BOTTOM);
  });

  it("follows a reply that arrives while the reader is at the bottom", async () => {
    const { el, grow, metrics } = regionOf(CONTENT, BOX);
    createBottomFollower(el);
    reply(el, grow, REPLY);
    await settle();
    expect(metrics.top).toBe(BOTTOM + REPLY);
  });

  it("follows again once a picture that grew the content has loaded", async () => {
    const { el, metrics } = regionOf(CONTENT, BOX);
    createBottomFollower(el);
    const image = document.createElement("img");
    el.append(image);
    metrics.content += PICTURE;
    image.dispatchEvent(new Event("load"));
    await settle();
    expect(metrics.top).toBe(BOTTOM + PICTURE);
  });
});

describe("createBottomFollower: a reader who scrolled up", () => {
  it("is not pulled to the bottom by a new reply", async () => {
    const { el, grow, metrics } = regionOf(CONTENT, BOX);
    const follower = createBottomFollower(el);
    scrollTo(el, SCROLLED_UP);
    expect(follower.pinned()).toBe(false);
    reply(el, grow, REPLY);
    await settle();
    expect(metrics.top).toBe(SCROLLED_UP);
  });

  it("follows again once the reader scrolls back to the bottom", async () => {
    const { el, grow, metrics } = regionOf(CONTENT, BOX);
    const follower = createBottomFollower(el);
    scrollTo(el, SCROLLED_UP);
    scrollTo(el, metrics.content - metrics.box);
    expect(follower.pinned()).toBe(true);
    reply(el, grow, REPLY);
    await settle();
    expect(metrics.top).toBe(BOTTOM + REPLY);
  });

  it("jumps to the newest content when the room asks it to pin, such as after the reader sends a message", () => {
    const { el, metrics } = regionOf(CONTENT, BOX);
    const follower = createBottomFollower(el);
    scrollTo(el, SCROLLED_UP);
    follower.pin();
    expect(follower.pinned()).toBe(true);
    expect(metrics.top).toBe(BOTTOM);
  });
});

describe("createBottomFollower: disposing", () => {
  it("stops following once it is disposed", async () => {
    const { el, grow, metrics } = regionOf(CONTENT, BOX);
    const follower = createBottomFollower(el);
    follower.dispose();
    reply(el, grow, REPLY);
    await settle();
    expect(metrics.top).toBe(BOTTOM);
  });

  it("reports each stick through its onStick callback", () => {
    const { el } = regionOf(CONTENT, BOX);
    let sticks = 0;
    createBottomFollower(el, {
      onStick: () => {
        sticks += 1;
      },
    });
    expect(sticks).toBe(1);
  });
});

// The region's size changes when a sibling grows (the Family Chat composer), so the follower's resize observer is the
// only thing that sees it. The stub keeps each observer's callback and runs it when the test resizes the region.
const resizes: (() => void)[] = [];

// Every size observer the code under test made: what it observes, and whether it was disconnected.
const sizeObservers: StubResizeObserver[] = [];

class StubResizeObserver {
  public readonly targets = new Set<Element>();
  public disconnected = false;
  private readonly callback: () => void;
  public constructor(onResize: () => void) {
    this.callback = onResize;
    sizeObservers.push(this);
    resizes.push(() => {
      this.callback();
    });
  }
  public observe(target: Element): void {
    this.targets.add(target);
  }
  public unobserve(target: Element): void {
    this.targets.delete(target);
  }
  public disconnect(): void {
    this.disconnected = true;
    this.targets.clear();
  }
}

describe("createBottomFollower: a region that gets shorter: the reader", () => {
  afterEach(() => {
    resizes.length = 0;
    sizeObservers.length = 0;
    vi.unstubAllGlobals();
  });
  it("keeps a reader at the bottom when the region loses height", async () => {
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    const { el, metrics } = regionOf(CONTENT, BOX);
    createBottomFollower(el, { startAtBottom: true });
    metrics.box = SHRUNK_BOX;
    for (const resize of resizes) {
      resize();
    }
    await settle();
    expect(metrics.top).toBe(CONTENT - SHRUNK_BOX);
  });
  // A browser fires the scroll event for a frame in which the region also shrank, before the resize observer runs. The
  // reader did not move, but the geometry already reads 120 pixels from the bottom, so a reader who is judged by it
  // would be unpinned and left under the composer.
  it("keeps a reader at the bottom when a scroll event arrives in the same frame as the shrink", async () => {
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    const { el, metrics } = regionOf(CONTENT, BOX);
    createBottomFollower(el, { startAtBottom: true });
    expect(metrics.top).toBe(BOTTOM);
    metrics.box = SAME_FRAME_BOX;
    el.dispatchEvent(new Event("scroll"));
    for (const resize of resizes) {
      resize();
    }
    await settle();
    expect(metrics.top).toBe(CONTENT - SAME_FRAME_BOX);
  });
  it("keeps the newest page in view when a viewport reflow precedes the initial scroll event", async () => {
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    const { el, metrics } = regionOf(CONTENT, BOX);
    createBottomFollower(el, { startAtBottom: false });
    scrollToBottom(asDouble({ history: el }));
    expect(metrics.top).toBe(BOTTOM);
    // Narrower message rows grow while the region changes height. The browser reports the initial placement's
    // scroll only after these metrics have changed, before delivering its resize observation.
    metrics.content += REPLY;
    metrics.box = SAME_FRAME_BOX;
    el.dispatchEvent(new Event("scroll"));
    for (const resize of resizes) {
      resize();
    }
    await settle();
    expect(metrics.top).toBe(metrics.content - metrics.box);
  });
  it("leaves a reader who scrolled up where they are when the region loses height", async () => {
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    const { el, metrics } = regionOf(CONTENT, BOX);
    createBottomFollower(el, { startAtBottom: false });
    scrollTo(el, READER_POSITION);
    metrics.box = SHRUNK_BOX;
    for (const resize of resizes) {
      resize();
    }
    await settle();
    expect(metrics.top).toBe(READER_POSITION);
  });
});

describe("createBottomFollower: a region that gets shorter: observing and disposing", () => {
  afterEach(() => {
    resizes.length = 0;
    sizeObservers.length = 0;
    vi.unstubAllGlobals();
  });
  it("stops observing the region's size once disposed", () => {
    vi.stubGlobal("ResizeObserver", StubResizeObserver);
    const { el } = regionOf(CONTENT, BOX);
    const follower = createBottomFollower(el, { startAtBottom: true });
    expect(sizeObservers).toHaveLength(1);
    expect(
      sizeObservers[0]?.targets.has(el),
      "the region is not observed",
    ).toBe(true);
    follower.dispose();
    expect(
      sizeObservers[0]?.disconnected,
      "the size observer is still connected after dispose",
    ).toBe(true);
    expect(
      sizeObservers[0]?.targets.size,
      "the size observer still watches the region",
    ).toBe(0);
  });
});
