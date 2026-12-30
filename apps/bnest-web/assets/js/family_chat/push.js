// Web Push permission UX (tech-doc 005's control-text table), and the
// notification payload rules the service worker keeps a copy of. The device
// state itself is read from the browser by `push_ux.js`.

export const CONTROL_TEXT = Object.freeze({
  DENIED: "Notifications blocked",
  OFF: "Enable notifications",
  ON: "Notifications on",
  REQUIRES_INSTALL: "Install Beaver Nest first",
  UNSUPPORTED: "Notifications unavailable in this browser",
});

/** @typedef {(typeof CONTROL_TEXT)[keyof typeof CONTROL_TEXT]} ControlText */

// The short labels the compact header actually shows, keyed by the full
// text each one keeps as its accessible name, so the two can never drift
// apart: the header is one row at every width, and the full pill texts
// would crush the room title on a narrow phone.
export const COMPACT_TEXT = Object.freeze({
  [CONTROL_TEXT.UNSUPPORTED]: "Unavailable",
  [CONTROL_TEXT.REQUIRES_INSTALL]: "Install",
  [CONTROL_TEXT.DENIED]: "Blocked",
  [CONTROL_TEXT.ON]: "On",
  [CONTROL_TEXT.OFF]: "Enable",
});

// The stable key of each control text, set on the control as `data-push-state`. The stylesheet reads the key, so a
// reworded label never changes which state the rules see.
export const CONTROL_STATE = Object.freeze({
  [CONTROL_TEXT.DENIED]: "denied",
  [CONTROL_TEXT.OFF]: "off",
  [CONTROL_TEXT.ON]: "on",
  [CONTROL_TEXT.REQUIRES_INSTALL]: "requires-install",
  [CONTROL_TEXT.UNSUPPORTED]: "unsupported",
});

// The second push action's full name and its short header label, kept next
// to CONTROL_TEXT so the same compact/full contract covers both controls.
export const DISABLE_TEXT = "Turn off";
export const DISABLE_COMPACT_TEXT = "Off";

// The one room this plan seeds; tech-doc 004 fixes both the payload's `url`
// and the generic fallback notification to this exact same-origin path.
const ROOM_PATH = "/family-chat/ruang-keluarga";

const GENERIC_NOTIFICATION_PAYLOAD = Object.freeze({
  body: "",
  tag: "family-chat-message",
  title: "New family message",
  url: ROOM_PATH,
});

/** @typedef {{body: string, tag: string, title: string, url: string}} NotificationPayload */

/**
 * Parses a service worker `push` event's decoded JSON data into the bounded
 * notification payload tech-doc 004 specifies, ignoring unknown keys and
 * never throwing. Anything that is not exactly the expected
 * `family-chat-message` shape (including no data at all, non-object data,
 * or a mismatched `url`) resolves to the generic same-room fallback rather
 * than displaying unvalidated content.
 *
 * `priv/static/service-worker.js` is a classic (non-module) worker script
 * and cannot `import` this function -- it keeps its own literal copy of
 * this exact logic. Keep both copies in sync when either changes.
 *
 * @param {unknown} rawData
 * @returns {Readonly<NotificationPayload>}
 */
export function resolveNotificationPayload(rawData) {
  if (rawData === null || typeof rawData !== "object") {
    return GENERIC_NOTIFICATION_PAYLOAD;
  }

  if (
    "type" in rawData &&
    rawData.type === "family-chat-message" &&
    "title" in rawData &&
    typeof rawData.title === "string" &&
    "body" in rawData &&
    typeof rawData.body === "string" &&
    "tag" in rawData &&
    typeof rawData.tag === "string" &&
    "url" in rawData &&
    rawData.url === ROOM_PATH
  ) {
    return {
      body: rawData.body,
      tag: rawData.tag,
      title: rawData.title,
      url: ROOM_PATH,
    };
  }

  return GENERIC_NOTIFICATION_PAYLOAD;
}

/**
 * @param {unknown} rawData
 * @returns {unknown}
 */
function readUrlField(rawData) {
  if (rawData === null || typeof rawData !== "object" || !("url" in rawData)) {
    return;
  }
  return rawData.url;
}

/**
 * Validates a `notificationclick` event's stored `notification.data` against
 * the one same-origin fixed room path this plan supports. Never trusts
 * arbitrary stored data as a navigation target -- anything that is not
 * exactly the known room path resolves to that same fixed path. See
 * `resolveNotificationPayload`'s comment for why the service worker keeps
 * its own literal copy of this logic instead of importing it.
 *
 * @param {unknown} rawData
 * @returns {string}
 */
export function resolveNotificationClickTarget(rawData) {
  const allowedPaths =
    /** @type {ReadonlySet<string>} */
    (new Set([ROOM_PATH]));
  const url = readUrlField(rawData);

  // V1 seeds exactly one room, so `allowedPaths` has exactly one member
  // today; this still validates against the allowlist itself (not a
  // hardcoded equality check) so a future additional room's path does not
  // require rewriting this function's logic, only extending the set.
  return typeof url === "string" && allowedPaths.has(url) ? url : ROOM_PATH;
}

/** Base64 encodes in groups of four characters, so a padded string's length is a multiple of four. */
const BASE64_QUANTUM = 4;

/**
 * Converts a VAPID public key (URL-safe base64, as returned by
 * `webPushConfiguration`) into the raw `Uint8Array` shape
 * `PushManager.subscribe`'s `applicationServerKey` option requires. Pure and
 * side-effect-free -- unit-tested directly (`atob` is available in both a
 * real browser and Vitest's Node environment).
 *
 * @param {string} base64String
 * @returns {Uint8Array<ArrayBuffer>}
 */
export function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat(
    (BASE64_QUANTUM - (base64String.length % BASE64_QUANTUM)) % BASE64_QUANTUM,
  );
  const base64 = (base64String + padding)
    .replaceAll("-", "+")
    .replaceAll("_", "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let index = 0; index < rawData.length; index += 1) {
    outputArray[index] = rawData.codePointAt(index) ?? 0;
  }
  return outputArray;
}

/**
 * The room's push control: what it says for this device, and whether this
 * session is subscribed. Only the server decides the latter -- `enable` is
 * called once it confirms a binding -- while the device state decides
 * whether there is anything to enable at all.
 * @param {{devicePushState?: string | undefined}} options
 * @returns {{controlText: () => ControlText, enable: () => void, select: (control: string) => Promise<void>}}
 */
export function createPush({ devicePushState } = {}) {
  const state = { enabled: false };

  return {
    controlText() {
      if (devicePushState === "unsupported") {
        return CONTROL_TEXT.UNSUPPORTED;
      }
      if (devicePushState === "requires installation") {
        return CONTROL_TEXT.REQUIRES_INSTALL;
      }
      if (devicePushState === "permission denied") {
        return CONTROL_TEXT.DENIED;
      }
      return state.enabled ? CONTROL_TEXT.ON : CONTROL_TEXT.OFF;
    },

    // Called only after a real `upsertWebPushSubscription` mutation (or an
    // initial `currentWebPushSubscription` read) confirms this session
    // genuinely has an active binding -- never optimistically, before the
    // server has agreed.
    enable() {
      state.enabled = true;
    },

    /** @param {string} control */
    async select(control) {
      await Promise.resolve();
      if (control === DISABLE_TEXT) {
        state.enabled = false;
      }
    },
  };
}
