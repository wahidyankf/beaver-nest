import { settled } from "./release-errors.mjs";
import { revision } from "./release-test-support-01.mjs";

/**
 * @param {Record<string, (...args: string[]) => unknown>} [overrides]
 */
export function fakeHost(overrides = {}) {
  /** @type {string[]} */
  const calls = [];
  /** @type {Record<string, (...args: string[]) => unknown>} */
  const methods = {
    preflight: () =>
      settled(() => {
        calls.push("preflight");
        return { revision, activeSlot: "blue" };
      }),
    runGates: () => settled(() => calls.push("gates")),
    build: () => settled(() => calls.push("build")),
    proveMigration: () =>
      settled(() => {
        calls.push("migration");
        return "not-required";
      }),
    prepareCandidate: (slot) => settled(() => calls.push(`candidate:${slot}`)),
    discardCandidate: (slot) => settled(() => calls.push(`discard:${slot}`)),
    discardArtifact: () => settled(() => calls.push("discard-artifact")),
    recoverActivation: () =>
      settled(() => {
        calls.push("recover-activation");
        return "candidate-cleanup";
      }),
    activate: (slot) => settled(() => calls.push(`activate:${slot}`)),
    proveRouted: () => settled(() => calls.push("routed")),
    drainAndCleanup: (slot) => settled(() => calls.push(`cleanup:${slot}`)),
    convergeAfterDrain: (rev) => settled(() => calls.push(`converge:${rev}`)),
    rollback: () => settled(() => calls.push("rollback")),
    releaseLock: () => settled(() => calls.push("unlock")),
    ...overrides,
  };
  /** @type {unknown} */
  const loose = { calls, ...methods };
  return (
    /** @type {import("./release-host.mjs").MachineHost & { calls: string[] }} */
    (loose)
  );
}
