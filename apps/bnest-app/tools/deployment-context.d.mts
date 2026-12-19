// The context the deployment commands run in: the seams createDeploymentTool
// resolves, the bound service adapter, and the state each command reads. Each
// command module takes it as its first argument and reads only what it uses.

import type { Slot } from "./caddy-config.mjs";

export interface DeploymentState {
  activeSlot: Slot;
  activeRevision: string | null;
  previousSlot: Slot | null;
  previousRevision: string | null;
  healthChecked: boolean;
}

export interface SlotServiceOptions {
  release: string;
  runtimeRoot: string;
  cookieFile: string;
  secretKeyBaseFile: string;
  webPushPublicKeyFile: string;
  webPushPrivateKeyFile: string;
  webPushSubject: string;
  productionHost: string;
  revision: string;
  logPath: string;
  errorPath: string;
}

// The spawn seam reads text output, so every caller asks for UTF-8.
export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: Readonly<{ encoding: "utf8" }>,
) => { status: number | null; stdout: string; error?: Error };

export type RunOptions = Readonly<{
  cwd?: string;
  env?: Readonly<Record<string, string | undefined>>;
  category?: string;
}>;

export interface ServiceAdapter {
  caddyBinary: () => string;
  ensureCaddy: () => void;
  installCaddyService: () => void;
  installSlotService: (
    slot: Slot,
    options: Readonly<SlotServiceOptions>,
  ) => void;
  copyRelease: (source: string, destination: string) => void;
  retireSlot: (slot: Slot) => void;
}

export interface DeploymentContext {
  commandArguments: readonly string[];
  deploymentRoot: string;
  repositoryRoot: string;
  fail: (message: string) => never;
  now: () => number;
  output: (
    command: string,
    args: readonly string[],
    options?: object,
  ) => string;
  paths: {
    config: string;
    state: string;
    launchAgents: string;
    logs: string;
    releases: string;
    slots: string;
  };
  readFileSync: (path: string, encoding: BufferEncoding) => string;
  requiredEnvironment: (name: string) => string;
  run: (command: string, args: readonly string[], options?: RunOptions) => void;
  sleep: () => void;
  spawnSync: SpawnFn;
  state: () => DeploymentState;
  service: ServiceAdapter;
  caddyBinary: () => string;
}

// The commands createDeploymentTool binds to one context.
export interface DeploymentTool {
  awaitReady: (slot: Slot, revision: string) => void;
  buildRelease: () => void;
  checkRoot: () => void;
  convergeRelease: () => void;
  dispatch: (command: string | undefined) => void;
  installProxy: () => void;
  migrateRelease: () => void;
  prepareSlot: (slot: Slot) => void;
  printStatus: () => void;
  promoteSlot: (slot: Slot) => void;
  requiredSlot: () => Slot;
  rollback: () => void;
}
