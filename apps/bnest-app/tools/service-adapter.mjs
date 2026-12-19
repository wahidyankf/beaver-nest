// Picks the service-manager adapter for the platform the release tool runs on.
// Any platform other than darwin or linux fails closed with a named
// error; it writes nothing, because the caller stops before any work.

// The adapter is the module namespace itself: the platform scenarios pin that the
// selected adapter is the launchd or systemd module.
// oxlint-disable-next-line import/no-namespace -- the adapter is the launchd module namespace, which the platform tests pin by identity
import * as launchd from "./launchd.mjs";
// oxlint-disable-next-line import/no-namespace -- the adapter is the systemd module namespace, which the platform tests pin by identity
import * as systemd from "./systemd.mjs";

/**
 * @param {string} platform
 * @returns {import("./deployment-context.mjs").ServiceAdapter}
 */
export function serviceAdapter(platform) {
  if (platform === "darwin") {
    return launchd;
  }
  if (platform === "linux") {
    return systemd;
  }
  throw new Error(
    `unsupported platform "${platform}": the release tool supports darwin (launchd) and linux (systemd) only.`,
  );
}
