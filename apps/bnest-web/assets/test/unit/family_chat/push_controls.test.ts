// @vitest-environment happy-dom
//
// Plain Vitest unit coverage for the header push controls `wirePushControls` binds in
// `js/family_chat/push_ux.js`: a click on the control subscribes only from the off state and redraws the control with
// the result. The room's push state, its request, and the Push API are doubles.

import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTROL_TEXT } from "../../../js/family_chat/push.js";
import { wirePushControls } from "../../../js/family_chat/push_ux.js";
import { asDouble } from "../../support/boundary";

type ControlText = (typeof CONTROL_TEXT)[keyof typeof CONTROL_TEXT];

interface PushRoom {
  push: {
    controlText: () => ControlText;
    enable: () => void;
    select: () => Promise<void>;
  };
  request: (query: string) => Promise<unknown>;
}

/**
 * A room whose push state starts at `start`, and whose server grants an enabled subscription.
 *
 * @param {ControlText} start - The push state the room starts in.
 * @returns {{room: PushRoom, requests: string[]}} The room and the queries it sent.
 */
function roomIn(start: ControlText): { room: PushRoom; requests: string[] } {
  let text = start;
  const requests: string[] = [];
  const room: PushRoom = {
    push: {
      controlText: () => text,
      enable: () => {
        text = CONTROL_TEXT.ON;
      },
      select: async () => {
        text = CONTROL_TEXT.OFF;
      },
    },
    request: async (query: string) => {
      requests.push(query);
      if (query.includes("webPushConfiguration")) {
        return {
          data: {
            webPushConfiguration: { available: true, publicKey: "BDd-key" },
          },
        };
      }
      if (query.includes("upsertWebPushSubscription")) {
        return { data: { upsertWebPushSubscription: { enabled: true } } };
      }
      return { data: {} };
    },
  };
  return { requests, room };
}

/**
 * The two header buttons the controls are bound to.
 *
 * @returns {{pushControl: HTMLButtonElement, pushDisable: HTMLButtonElement}} The buttons.
 */
function controls(): {
  pushControl: HTMLButtonElement;
  pushDisable: HTMLButtonElement;
} {
  return {
    pushControl: document.createElement("button"),
    pushDisable: document.createElement("button"),
  };
}

/** Stubs a device that grants permission and subscribes with keys. */
function grantingDevice(): void {
  const subscription = {
    endpoint: "https://push.example/e1",
    toJSON: () => ({ keys: { auth: "a", p256dh: "p" } }),
  };
  Object.defineProperty(globalThis.navigator, "serviceWorker", {
    configurable: true,
    value: {
      ready: Promise.resolve({
        pushManager: { subscribe: async () => subscription },
      }),
    },
  });
  vi.stubGlobal("Notification", { requestPermission: async () => "granted" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("wirePushControls: the enable control", () => {
  it("subscribes from the off state and redraws the control as on", async () => {
    grantingDevice();
    const { room } = roomIn(CONTROL_TEXT.OFF);
    const elements = controls();
    wirePushControls(asDouble<never>(room), asDouble<never>(elements));

    elements.pushControl.click();
    await vi.waitFor(() => {
      expect(elements.pushControl.getAttribute("aria-label")).toBe(
        CONTROL_TEXT.ON,
      );
    });

    expect(elements.pushDisable.hidden).toBe(false);
  });
  it("keeps the control as it is when the subscribe is refused", async () => {
    const { room, requests } = roomIn(CONTROL_TEXT.OFF);
    room.request = async (query: string) => {
      requests.push(query);
      return { data: {} };
    };
    const elements = controls();
    wirePushControls(asDouble<never>(room), asDouble<never>(elements));

    elements.pushControl.click();
    await vi.waitFor(() => {
      expect(
        requests.filter((query) => query.includes("webPushConfiguration")),
      ).toHaveLength(1);
    });

    expect(elements.pushControl.getAttribute("aria-label")).toBe(
      CONTROL_TEXT.OFF,
    );
  });
  it("never prompts again from an informational state", () => {
    const { room, requests } = roomIn(CONTROL_TEXT.OFF);
    const elements = controls();
    wirePushControls(asDouble<never>(room), asDouble<never>(elements));
    room.push.controlText = () => CONTROL_TEXT.DENIED;
    const before = requests.length;

    elements.pushControl.click();

    expect(requests).toHaveLength(before);
  });
});

describe("wirePushControls: the state each control is marked with", () => {
  it.each([
    [CONTROL_TEXT.OFF, "off"],
    [CONTROL_TEXT.ON, "on"],
    [CONTROL_TEXT.DENIED, "denied"],
    [CONTROL_TEXT.REQUIRES_INSTALL, "requires-install"],
    [CONTROL_TEXT.UNSUPPORTED, "unsupported"],
  ])("marks a control showing %s with the state %s", (text, state) => {
    const { room } = roomIn(text);
    const elements = controls();
    wirePushControls(asDouble<never>(room), asDouble<never>(elements));

    expect(elements.pushControl.dataset["pushState"]).toBe(state);
  });
});
