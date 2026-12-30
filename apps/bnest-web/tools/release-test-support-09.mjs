import { settled } from "./release-errors.mjs";
import { revision } from "./release-test-support-01.mjs";

/**
 * Checks that a double carries its call log and every host method executeRelease reaches.
 * @param {unknown} value
 * @param {readonly string[]} methodNames
 * @returns {value is import("./release-host.mjs").MachineHost & { calls: string[] }}
 */
function isHostDouble(value, methodNames) {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray(Reflect.get(value, "calls")) &&
    methodNames.every((name) => typeof Reflect.get(value, name) === "function")
  );
}

/**
 * @param {Record<string, (...args: string[]) => unknown>} [overrides]
 * @returns {import("./release-host.mjs").MachineHost & { calls: string[] }}
 */
export function fakeHost(overrides = {}) {
  /** @type {string[]} */
  const calls = [];
  /** @type {Record<string, (...args: string[]) => unknown>} */
  const methods = {
    activate: (slot) => settled(() => calls.push(`activate:${slot}`)),
    build: () => settled(() => calls.push("build")),
    convergeAfterDrain: (rev) => settled(() => calls.push(`converge:${rev}`)),
    discardArtifact: () => settled(() => calls.push("discard-artifact")),
    discardCandidate: (slot) => settled(() => calls.push(`discard:${slot}`)),
    drainAndCleanup: (slot) => settled(() => calls.push(`cleanup:${slot}`)),
    preflight: () =>
      settled(() => {
        calls.push("preflight");
        return { activeSlot: "blue", revision };
      }),
    prepareCandidate: (slot) => settled(() => calls.push(`candidate:${slot}`)),
    proveMigration: () =>
      settled(() => {
        calls.push("migration");
        return "not-required";
      }),
    proveRouted: () => settled(() => calls.push("routed")),
    recoverActivation: () =>
      settled(() => {
        calls.push("recover-activation");
        return "candidate-cleanup";
      }),
    releaseLock: () => settled(() => calls.push("unlock")),
    rollback: () => settled(() => calls.push("rollback")),
    runGates: () => settled(() => calls.push("gates")),
    ...overrides,
  };
  const host = { calls, ...methods };
  if (!isHostDouble(host, Object.keys(methods))) {
    throw new TypeError("the fake host lacks a release method");
  }
  return host;
}
