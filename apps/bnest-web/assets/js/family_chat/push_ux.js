// Push permission UX: what this device supports, the GraphQL calls that
// bind or release this session's subscription, and the header controls that
// run them -- split out of
// `family_chat.js` purely to stay under this project's max-lines lint
// budget. Each GraphQL call takes the room's `request`.

import { request as graphqlRequest } from "./graphql.js";
import {
  COMPACT_TEXT,
  CONTROL_STATE,
  CONTROL_TEXT,
  DISABLE_COMPACT_TEXT,
  DISABLE_TEXT,
  urlBase64ToUint8Array,
} from "./push.js";
import {
  WEB_PUSH_CONFIGURATION_QUERY,
  CURRENT_WEB_PUSH_SUBSCRIPTION_QUERY,
  UPSERT_WEB_PUSH_SUBSCRIPTION_MUTATION,
  DISABLE_CURRENT_WEB_PUSH_SUBSCRIPTION_MUTATION,
} from "./operations.js";

/**
 * One field of a value the server sent; a value that is not an object, or lacks the field, reads as null.
 * @param {unknown} value
 * @param {string} key
 * @returns {unknown}
 */
function fieldOf(value, key) {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  /** @type {unknown} */
  const field = Reflect.get(value, key);
  return field ?? null;
}

/**
 * @typedef {"unsupported" | "requires installation" | "permission denied" | "available, not yet decided"} DevicePushState
 */

/** @returns {DevicePushState} */
function detectUnsupportedPushState() {
  const isIOSDevice = /iPad|iPhone|iPod/u.test(navigator.userAgent);
  // `navigator.standalone` is a non-standard iOS Safari extension absent
  // from the DOM lib's `Navigator` type, so it is read as a plain field.
  const isStandalone =
    fieldOf(navigator, "standalone") === true ||
    (typeof globalThis.window.matchMedia === "function" &&
      globalThis.window.matchMedia("(display-mode: standalone)").matches);
  return isIOSDevice && !isStandalone ? "requires installation" : "unsupported";
}

/**
 * Feature-detects which of `push.js`'s five device states currently applies.
 * iOS/iPadOS Safari lacks `Notification`/`PushManager` entirely until
 * installed as a Home Screen web app (tech-doc 004, citing WebKit's "Web
 * Push for Web Apps on iOS and iPadOS"), so a non-standalone session on that
 * platform is asked to install first -- installing resolves the gap --
 * rather than told push is simply unsupported.
 * @returns {DevicePushState}
 */
export function detectDevicePushState() {
  const supported =
    typeof Notification !== "undefined" &&
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    typeof PushManager !== "undefined";

  if (!supported) {
    return detectUnsupportedPushState();
  }

  if (Notification.permission === "denied") {
    return "permission denied";
  }
  return "available, not yet decided";
}

/** Real read of whether this authenticated session already has a binding,
 * used only to set the control's initial rendered state on room load.
 * @param {import("./graphql.js").GraphqlRequest} [request]
 * @returns {Promise<boolean>}
 */
export async function fetchCurrentSubscriptionActive(request = graphqlRequest) {
  try {
    const result = await request(CURRENT_WEB_PUSH_SUBSCRIPTION_QUERY, {});
    return Boolean(
      fieldOf(fieldOf(result.data, "currentWebPushSubscription"), "enabled"),
    );
  } catch {
    return false;
  }
}

/**
 * The one real subscribe attempt: reads the public VAPID key, requests
 * permission (must run inside this function's own caller, a click handler,
 * so the browser recognizes the required user gesture -- page load never
 * calls this), subscribes through the real Push API, and binds the result
 * server-side. Returns whether the session ends up genuinely enabled.
 * @param {import("./graphql.js").GraphqlRequest} [request]
 * @returns {Promise<boolean>}
 */
export async function attemptPushSubscribe(request = graphqlRequest) {
  const configResult = await request(WEB_PUSH_CONFIGURATION_QUERY, {});
  const config = fieldOf(configResult.data, "webPushConfiguration");
  const available = fieldOf(config, "available");
  const publicKey = fieldOf(config, "publicKey");
  if (!available || typeof publicKey !== "string" || !publicKey) {
    return false;
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return false;
  }

  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({
    applicationServerKey: urlBase64ToUint8Array(publicKey),
    userVisibleOnly: true,
  });
  const keys = subscription.toJSON().keys ?? {};
  if (!keys["p256dh"] || !keys["auth"]) {
    return false;
  }

  const upsertResult = await request(UPSERT_WEB_PUSH_SUBSCRIPTION_MUTATION, {
    auth: keys["auth"],
    endpoint: subscription.endpoint,
    p256dh: keys["p256dh"],
  });
  return Boolean(
    fieldOf(fieldOf(upsertResult.data, "upsertWebPushSubscription"), "enabled"),
  );
}

/** The one real disable attempt: server-side first (the source of truth for
 * whether delivery continues), then a best-effort browser-side unsubscribe
 * so a stale local subscription is not left registered either.
 * @param {import("./graphql.js").GraphqlRequest} [request]
 */
export async function attemptPushDisable(request = graphqlRequest) {
  try {
    await request(DISABLE_CURRENT_WEB_PUSH_SUBSCRIPTION_MUTATION, {});
  } finally {
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await subscription.unsubscribe();
      }
    } catch {
      // Best-effort only; the server-side disable above already governs
      // whether delivery continues regardless of local cleanup success.
    }
  }
}

/**
 * @param {import("./mount_browser.js").MountableRoom} room
 * @param {() => void} render - redraws the push controls
 * @returns {Promise<void>}
 */
async function subscribeThenRender(room, render) {
  const enabled = await attemptPushSubscribe(room.request);
  if (enabled) {
    room.push.enable();
  }
  render();
}

/**
 * The control turns off at once; the server-side disable runs behind it.
 * @param {import("./mount_browser.js").MountableRoom} room
 * @param {() => void} render - redraws the push controls
 * @returns {Promise<void>}
 */
async function disableThenRender(room, render) {
  await room.push.select(DISABLE_TEXT);
  render();
  void attemptPushDisable(room.request);
}

/**
 * @param {import("./mount_browser.js").MountableRoom} room
 * @param {() => void} render - redraws the push controls
 * @returns {Promise<void>}
 */
async function renderWhenAlreadyActive(room, render) {
  const active = await fetchCurrentSubscriptionActive(room.request);
  if (active) {
    room.push.enable();
    render();
  }
}

/**
 * Binds the room header's two push controls: their labels follow the room's
 * push state, and each click runs the matching real subscribe or disable.
 * @param {import("./mount_browser.js").MountableRoom} room
 * @param {import("./elements.js").FamilyChatElements} elements
 */
export function wirePushControls(room, elements) {
  function renderPushControl() {
    // The header shows the short label and keeps the full text as the
    // accessible name, so both push states fit the header's one row.
    const text = room.push.controlText();
    elements.pushControl.textContent = COMPACT_TEXT[text];
    elements.pushControl.setAttribute("aria-label", text);
    elements.pushControl.dataset["pushState"] = CONTROL_STATE[text];
    elements.pushControl.disabled = text !== CONTROL_TEXT.OFF;
    elements.pushDisable.textContent = DISABLE_COMPACT_TEXT;
    elements.pushDisable.setAttribute("aria-label", DISABLE_TEXT);
    elements.pushDisable.hidden = text !== CONTROL_TEXT.ON;
  }

  elements.pushControl.addEventListener("click", () => {
    // Informational states never re-prompt.
    if (room.push.controlText() !== CONTROL_TEXT.OFF) {
      return;
    }
    void subscribeThenRender(room, renderPushControl);
  });

  elements.pushDisable.addEventListener("click", () => {
    void disableThenRender(room, renderPushControl);
  });

  renderPushControl();
  void renderWhenAlreadyActive(room, renderPushControl);
}
