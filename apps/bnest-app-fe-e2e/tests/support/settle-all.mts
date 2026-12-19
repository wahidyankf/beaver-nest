// Runs every cleanup step, even after one fails, so a failed page close cannot keep the instance from being
// deleted. The steps run one after another, each once the previous one has settled. The failures are
// rethrown afterwards.
// Runs the first step, then the rest once it has settled, and collects each failure in step order.
async function failuresOf(
  steps: readonly (() => Promise<void>)[],
): Promise<unknown[]> {
  const [step, ...rest] = steps;
  if (step === undefined) {
    return [];
  }
  let failed: unknown[] = [];
  try {
    await step();
  } catch (error: unknown) {
    failed = [error];
  }
  return [...failed, ...(await failuresOf(rest))];
}

export async function settleAll(
  steps: readonly (() => Promise<void>)[],
): Promise<void> {
  const failures = await failuresOf(steps);
  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    throw new AggregateError(failures, "several cleanup steps failed");
  }
}
