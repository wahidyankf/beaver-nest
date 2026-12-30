export interface CleanupOptions {
  roots?: readonly string[];
  legacyParents?: readonly string[];
  olderThanHours?: number;
  now?: number;
}

export function cleanupStaleTestData(options?: Readonly<CleanupOptions>): {
  removed: number;
  retained: number;
};

export function parseOlderThanHours(
  commandArguments: readonly string[],
): number;
