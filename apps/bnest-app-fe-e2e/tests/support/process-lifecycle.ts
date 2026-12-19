import type { ChildProcess } from "node:child_process";
import { once } from "node:events";

const isRunning = (process: ChildProcess): boolean =>
  process.exitCode === null && process.signalCode === null;

// How long a process has to exit after SIGTERM, and after SIGKILL.
const TERM_GRACE_MS = 5000;
const KILL_GRACE_MS = 2000;

// Resolves when the process exits; an error while waiting counts as an exit, because the check after it decides.
async function exitOf(child: ChildProcess): Promise<void> {
  try {
    await once(child, "exit");
  } catch {
    // The isRunning check after the wait decides whether the process stopped.
  }
}

const boundedWait = async (milliseconds: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });

export function terminateChildProcesses(
  processes: Readonly<Iterable<ChildProcess>>,
): void {
  for (const process of processes) {
    if (isRunning(process)) {
      process.kill("SIGTERM");
    }
  }
}

export async function stopChildProcesses(
  processes: Readonly<Iterable<ChildProcess>>,
): Promise<void> {
  const running = [...processes].filter((process) => isRunning(process));
  const exited = running.map(async (process) => exitOf(process));
  terminateChildProcesses(running);
  await Promise.race([Promise.all(exited), boundedWait(TERM_GRACE_MS)]);

  const stubborn = running.filter((process) => isRunning(process));
  const forcedExits = stubborn.map(async (process) => exitOf(process));
  for (const process of stubborn) {
    process.kill("SIGKILL");
  }
  await Promise.race([Promise.all(forcedExits), boundedWait(KILL_GRACE_MS)]);
  if (stubborn.some((process) => isRunning(process))) {
    throw new Error("task-owned candidate did not exit after SIGKILL");
  }
}
