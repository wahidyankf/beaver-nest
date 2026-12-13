// The context the deployment commands run in: the seams createDeploymentTool
// resolves, the bound service adapter, and the state each command reads. Each
// command module takes it as its first argument and reads only what it uses.

import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import type { Slot } from "./caddy-config.mjs";

export type DeploymentState = {
  activeSlot: Slot;
  activeRevision: string | null;
  previousSlot: Slot | null;
  previousRevision: string | null;
  healthChecked: boolean;
};

export type SlotServiceOptions = {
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
};

export type SpawnFn = (
  command: string,
  args: string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => { status: number | null; stdout: string; error?: Error };

export type ServiceAdapter = {
  caddyBinary: () => string;
  ensureCaddy: () => void;
  installCaddyService: () => void;
  installSlotService: (slot: Slot, options: SlotServiceOptions) => void;
  copyRelease: (source: string, destination: string) => void;
  retireSlot: (slot: Slot) => void;
};

export type DeploymentContext = {
  commandArguments: string[];
  deploymentRoot: string;
  repositoryRoot: string;
  fail: (message: string) => never;
  now: () => number;
  output: (command: string, args: string[], options?: object) => string;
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
  run: (
    command: string,
    args: string[],
    options?: {
      cwd?: string;
      env?: Record<string, string | undefined>;
      category?: string;
    },
  ) => void;
  sleep: () => void;
  spawnSync: SpawnFn;
  state: () => DeploymentState;
  service: ServiceAdapter;
  caddyBinary: () => string;
};
