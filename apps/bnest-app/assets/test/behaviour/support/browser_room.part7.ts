import { type Page } from "./browser_room.part1";
import { DESKTOP_USER_AGENT, IPHONE_USER_AGENT } from "./browser_room.part6";

// Everything production modules reach for on the ambient global rather than
// through an injected collaborator.
export const WINDOW_GLOBALS = [
  "window",
  "document",
  "location",
  "CSS",
  "Element",
  "Node",
  "Text",
  "DocumentFragment",
  "HTMLElement",
  "HTMLButtonElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLFormElement",
  "HTMLMetaElement",
  "HTMLLIElement",
  "MutationObserver",
  "Event",
  "MouseEvent",
  "PointerEvent",
  "KeyboardEvent",
  "FocusEvent",
  "InputEvent",
  "CustomEvent",
  "getComputedStyle",
  "matchMedia",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  // A scenario that lays out the screen mirrors the room's size here; restoring them keeps it from leaking.
  "innerWidth",
  "innerHeight",
] as const;

function grantPermission(): string {
  return "granted";
}

function PushManager(): void {}

/** The push subscription a page gets from its service worker registration. */
type PushSubscriptionDouble = {
  endpoint: string;
  toJSON: () => { keys: { p256dh: string; auth: string } };
  unsubscribe: () => boolean;
};

/** The registration whose push manager hands out the device's one subscription. */
function pushRegistration(page: Page): {
  pushManager: {
    subscribe: () => PushSubscriptionDouble;
    getSubscription: () => PushSubscriptionDouble;
  };
} {
  const clientDevice = page.device;
  const subscription: PushSubscriptionDouble = {
    endpoint: `https://push.example.test/${page.member.id}`,
    toJSON: () => ({ keys: { p256dh: "test-p256dh", auth: "test-auth" } }),
    unsubscribe: () => {
      clientDevice.pushUnsubscribes += 1;
      return true;
    },
  };
  return {
    pushManager: {
      subscribe: () => subscription,
      getSubscription: () => subscription,
    },
  };
}

/** The navigator a page sees: its user agent, clipboard, and whether it is online. */
function pushNavigator(clientDevice: Page["device"]): Record<string, unknown> {
  const navigator: Record<string, unknown> = {
    userAgent:
      clientDevice.push === "requires installation"
        ? IPHONE_USER_AGENT
        : DESKTOP_USER_AGENT,
    clipboard: {
      writeText: async (text: string): Promise<void> => {
        await Promise.resolve();
        if (clientDevice.clipboard.refuse) {
          throw new Error("clipboard write refused");
        }
        clientDevice.clipboard.writes.push(text);
      },
    },
  };
  Object.defineProperty(navigator, "onLine", {
    enumerable: true,
    get: () => clientDevice.online,
  });
  return navigator;
}

export function pushGlobals(page: Page): Record<string, unknown> {
  const clientDevice = page.device;
  const supported =
    clientDevice.push === "available, not yet decided" ||
    clientDevice.push === "permission denied" ||
    clientDevice.push === "subscription active";
  const permission =
    clientDevice.push === "permission denied"
      ? "denied"
      : clientDevice.push === "subscription active"
        ? "granted"
        : "default";
  const navigator = pushNavigator(clientDevice);
  if (supported) {
    navigator["serviceWorker"] = {
      ready: Promise.resolve(pushRegistration(page)),
    };
  }
  return {
    navigator,
    ...(supported
      ? {
          Notification: {
            permission,
            requestPermission: grantPermission,
          },
          PushManager,
        }
      : {}),
  };
}
