// Generate this machine's agent adapters when OpenCode loads this project and when it creates a session here. The script
// bounds its own wait, reports its failure as one warning, and exits 0, so nothing here waits for it.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const script = fileURLToPath(new URL("../../scripts/generate-local-adapters.sh", import.meta.url));
// oxlint-disable-next-line typescript/strict-void-return -- promisify(execFile) yields a promise by design
const execFileAsync = promisify(execFile);

interface Events {
  readonly subscribe: (filter: { readonly types: readonly string[] }) => AsyncIterable<unknown>;
}

// Writes one warning line to the host's error stream.
function warn(message: string): void {
  process.stderr.write(`${message}\n`);
}

// The text a failed run reports: its standard error when it has one, otherwise its failure message.
function failureText(failure: unknown): string | undefined {
  if (
    failure instanceof Error &&
    "stderr" in failure &&
    typeof failure.stderr === "string" &&
    failure.stderr.trim() !== ""
  ) {
    return failure.stderr.trim();
  }
  return failure instanceof Error ? failure.message : undefined;
}

const generateAdaptersPlugin = {
  id: "generate-adapters",
  setup: async ({ event }: { readonly event: Events }): Promise<void> => {
    let running = false;
    const generateOnce = async (): Promise<void> => {
      let warning: string | undefined;
      try {
        const { stderr } = await execFileAsync("bash", [script]);
        warning = stderr.trim();
      } catch (error: unknown) {
        warning = failureText(error);
      } finally {
        running = false;
      }
      if (warning !== undefined && warning !== "") {
        warn(warning);
      }
    };
    // A request that arrives while one run is active is dropped, because that run reads the same files.
    const generate = async (): Promise<void> => {
      if (running) {
        return;
      }
      running = true;
      try {
        await generateOnce();
      } catch (error: unknown) {
        warn(`warning: adapter generation failed: ${String(error)}`);
      }
    };
    // OpenCode can create a project's first session before it loads the project's plugins, so loading generates too.
    // oxlint-disable-next-line eslint/no-void -- the run is detached; generate reports its own failures
    void generate();
    const watch = async (): Promise<void> => {
      try {
        for await (const _ of event.subscribe({ types: ["session.created"] })) {
          // oxlint-disable-next-line eslint/no-void -- the run is detached; generate reports its own failures
          void generate();
        }
      } catch (error: unknown) {
        warn(`warning: adapter generation stopped watching: ${String(error)}`);
      }
    };
    // oxlint-disable-next-line eslint/no-void -- the run is detached; generate reports its own failures
    void watch();
  },
};

export default generateAdaptersPlugin;
