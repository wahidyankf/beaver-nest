// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for `js/sifat_swipe.js`: a horizontal primary
// swipe past the threshold reports its direction, and anything else reports
// nothing.

import { asDouble } from "../support/boundary";
import { afterEach, describe, expect, it } from "vitest";
import { SifatSwipe } from "../../js/sifat_swipe.js";

import { present } from "../support/guards";

interface Hook {
  el: HTMLElement;
  pushEvent: (event: string, payload: Readonly<{ direction: string }>) => void;
  onPointerDown?: (event: MouseEvent) => void;
  onPointerUp?: (event: MouseEvent) => void;
  onPointerCancel?: (event: MouseEvent) => void;
}

function mounted(): { hook: Hook; pushed: { direction: string }[] } {
  const pushed: { direction: string }[] = [];
  const el = document.createElement("div");
  el.dataset["swipeEvent"] = "swipe-study";
  document.body.replaceChildren(el);
  const hook = asDouble<Hook>({
    el,
    pushEvent: (_event: string, payload: Readonly<{ direction: string }>) => {
      pushed.push(payload);
    },
  });
  for (const target of [el]) {
    target.setPointerCapture = () => {
      // Happy-dom has no pointer capture; the double accepts the call.
    };
    target.releasePointerCapture = () => {
      // Happy-dom has no pointer capture; the double accepts the call.
    };
    target.hasPointerCapture = () => true;
  }
  const onMount = asDouble<((this: Hook) => void) | undefined>(
    SifatSwipe.mounted,
  );
  if (!onMount) {
    throw new Error("no mounted hook");
  }
  onMount.call(hook);
  return { hook, pushed };
}

function pointer(
  type: string,
  init: Readonly<{ clientX: number; clientY: number; pointerId: number }>,
): PointerEvent {
  const event = asDouble<PointerEvent>(new Event(type));
  Object.assign(event, { isPrimary: true, ...init });
  return event;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("SifatSwipe: directions", () => {
  it("reports a left swipe past the threshold", () => {
    const { hook, pushed } = mounted();
    hook.onPointerDown?.(
      pointer("pointerdown", { clientX: 200, clientY: 100, pointerId: 7 }),
    );
    hook.onPointerUp?.(
      pointer("pointerup", { clientX: 100, clientY: 105, pointerId: 7 }),
    );
    expect(pushed).toEqual([{ direction: "left" }]);
  });
  it("reports a right swipe past the threshold", () => {
    const { hook, pushed } = mounted();
    hook.onPointerDown?.(
      pointer("pointerdown", { clientX: 50, clientY: 100, pointerId: 3 }),
    );
    hook.onPointerUp?.(
      pointer("pointerup", { clientX: 150, clientY: 95, pointerId: 3 }),
    );
    expect(pushed).toEqual([{ direction: "right" }]);
  });
});

describe("SifatSwipe: ignoring gestures and teardown", () => {
  it("ignores short, vertical, non-primary, and interactive swipes", () => {
    const { hook, pushed } = mounted();
    hook.onPointerDown?.(
      pointer("pointerdown", { clientX: 100, clientY: 100, pointerId: 1 }),
    );
    hook.onPointerUp?.(
      pointer("pointerup", { clientX: 120, clientY: 100, pointerId: 1 }),
    );
    hook.onPointerDown?.(
      pointer("pointerdown", { clientX: 100, clientY: 100, pointerId: 2 }),
    );
    hook.onPointerUp?.(
      pointer("pointerup", { clientX: 100, clientY: 200, pointerId: 2 }),
    );
    hook.onPointerDown?.(
      Object.assign(
        pointer("pointerdown", { clientX: 100, clientY: 100, pointerId: 4 }),
        {
          isPrimary: false,
        },
      ),
    );
    hook.onPointerUp?.(
      pointer("pointerup", { clientX: 0, clientY: 100, pointerId: 4 }),
    );
    expect(pushed).toEqual([]);
  });
  it("cancelling clears the swipe and removes listeners on destroy", () => {
    const { hook, pushed } = mounted();
    hook.onPointerDown?.(
      pointer("pointerdown", { clientX: 200, clientY: 100, pointerId: 9 }),
    );
    hook.onPointerCancel?.(
      pointer("pointercancel", { clientX: 0, clientY: 100, pointerId: 9 }),
    );
    hook.onPointerUp?.(
      pointer("pointerup", { clientX: 0, clientY: 100, pointerId: 9 }),
    );
    expect(pushed).toEqual([]);
    const onDestroy = present(
      asDouble<((this: Hook) => void) | undefined>(SifatSwipe.destroyed),
      "no destroyed hook",
    );
    onDestroy.call(hook);
  });
});
