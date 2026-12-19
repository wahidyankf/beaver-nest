// Transport only: each physical destination owns the decision returned by its endpoint.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const KIBIBYTE = 1024;
/** Upper bound on one batch of invocations or memory descriptors. */
const MAX_BATCH = 4096;
/** Milliseconds a git lookup may take before the destination is treated as unknown. */
const GIT_TIMEOUT_MS = 5000;
/** Milliseconds a destination's endpoint may run before its decision is refused. */
const ENDPOINT_TIMEOUT_MS = 10_000;
/** Largest output a destination's endpoint may write, in bytes. */
const ENDPOINT_MAX_BUFFER = KIBIBYTE * KIBIBYTE;
/** Number of arguments in one command-line option: the flag and its value. */
const OPTION_WIDTH = 2;
/** Index of the first user argument in process.argv, after the runtime and the script path. */
const ARGV_OFFSET = 2;
/** The envelope version of memory-transport invocations. */
const MEMORY_VERSION = 2;
/** The envelope version of a batch of native invocations. */
const BATCH_VERSION = 1;

/** @typedef {Record<string, unknown>} Dict */
/**
 * One normalized tool invocation, as the router and the endpoint exchange it.
 * @typedef {object} Invocation
 * @property {number} version
 * @property {string} tool_name
 * @property {string} native_tool_name
 * @property {string} session_cwd
 * @property {string | undefined} session_root
 * @property {string | undefined} repo_root
 * @property {string | undefined} requested_path
 * @property {string | undefined} target_path
 * @property {Dict} tool_input
 * @property {string} [transport]
 * @property {string} [target_kind]
 * @property {string} [source_path]
 * @property {Dict} [operation_arguments]
 */
/**
 * A refusal in the shape a harness reads from a PreToolUse hook.
 * @typedef {Dict} Denial
 */

/**
 * @param {unknown} value
 * @returns {value is Dict}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
 * @param {unknown} value
 * @returns {value is unknown[]}
 */
function isList(value) {
  return Array.isArray(value);
}
/**
 * @param {string} text
 * @returns {unknown}
 */
function parseJson(text) {
  /** @type {unknown} */
  const parsed = JSON.parse(text);
  return parsed;
}
/**
 * @param {unknown} value
 * @returns {Dict}
 */
function record(value) {
  if (!isRecord(value)) {
    throw new Error("Invalid object");
  }
  return value;
}
/**
 * @param {string} reason
 * @returns {Denial}
 */
export function denial(reason) {
  return {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
  };
}
/**
 * @param {string} name
 * @returns {boolean}
 */
export function isSerenaTool(name) {
  // Native server keys preserve double separators; installed Serena names have single-underscore words.
  return /^mcp__serena__[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*$/u.test(name);
}
/**
 * Resolves a path through its existing ancestors, so a path that does not exist yet still has a physical location.
 * @param {string} target
 * @returns {string}
 */
export function physicalPath(target) {
  let parent = path.resolve(target);
  /** @type {string[]} */
  const suffix = [];
  while (!existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) {
      throw new Error("Path cannot be resolved");
    }
    // A root ends in a separator, so its child name starts one character later than the root's length.
    const separator = next.endsWith("/") ? 0 : 1;
    suffix.unshift(parent.slice(next.length + separator));
    parent = next;
  }
  return path.resolve(realpathSync(parent), ...suffix);
}
/**
 * @param {string} target
 * @returns {string | undefined}
 */
export function repositoryRoot(target) {
  let directory = physicalPath(target);
  while (!existsSync(directory)) {
    directory = path.dirname(directory);
  }
  if (!statSync(directory).isDirectory()) {
    directory = path.dirname(directory);
  }
  const result = spawnSync("git", ["-C", directory, "rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: GIT_TIMEOUT_MS,
  });
  const top = result.stdout.trim();
  return result.status === 0 && top ? realpathSync(top) : undefined;
}
/**
 * @param {unknown} arg
 * @returns {string}
 */
function quote(arg) {
  if (typeof arg !== "string") {
    // oxlint-disable-next-line unicorn/prefer-type-error -- a plain Error, as the router always throws
    throw new Error("Invalid argv");
  }
  return /^[A-Za-z0-9_@%+=:,./-]+$/u.test(arg) ? arg : `'${arg.replaceAll("'", String.raw`'\''`)}'`;
}
/** @type {Record<string, string>} */
const names = {
  apply_patch: "Edit",
  bash: "Bash",
  edit: "Edit",
  edit_file: "Edit",
  exec_command: "Bash",
  glob: "Glob",
  grep: "Grep",
  multiedit: "MultiEdit",
  read: "Read",
  read_directory: "Read",
  read_file: "Read",
  read_multiple_files: "Read",
  shell: "Bash",
  shell_command: "Bash",
  write: "Write",
  write_file: "Write",
};
/**
 * The first value that is neither null nor undefined, as the `??` chains of a payload read them.
 * @param {...unknown} values
 * @returns {unknown}
 */
function firstPresent(...values) {
  return values.find((value) => value !== undefined && value !== null);
}
/**
 * The destination keys a tool names its paths under, in the order the router reads them.
 * @type {string[]}
 */
const destinationKeys = [
  "absolute_path",
  "absolutePath",
  "file_path",
  "filePath",
  "paths",
  "file_paths",
  "files",
  "path",
  "relative_path",
];
/**
 * The raw input of a native invocation, with an apply_patch string wrapped as its patch.
 * @param {Dict} source
 * @param {string} nativeName
 * @returns {Dict}
 */
function inputOf(source, nativeName) {
  const rawInput = firstPresent(source.tool_input, source.input, source.arguments) ?? {};
  if (nativeName === "apply_patch" && typeof rawInput === "string") {
    return { patch: rawInput };
  }
  return record(rawInput);
}
/**
 * The directory a session starts in, from the payload or the startup directory.
 * @param {Dict} source
 * @param {string} startupCwd
 * @returns {string}
 */
function sessionOf(source, startupCwd) {
  const sessionSource = firstPresent(source.session_cwd, source.cwd, startupCwd);
  if (typeof sessionSource !== "string") {
    // oxlint-disable-next-line unicorn/prefer-type-error -- a plain Error, as the router always throws
    throw new Error("Invalid session directory");
  }
  return physicalPath(sessionSource);
}
/**
 * The directory the invocation names before any command is read.
 * @param {Dict} input
 * @param {string} tool
 * @param {string} session
 * @returns {string}
 */
function requestedDirectory(input, tool, session) {
  const requested = firstPresent(input.cwd, input.workdir, tool === "Bash" ? input.directory : undefined, session);
  if (typeof requested !== "string" || !requested) {
    throw new Error("Invalid working directory");
  }
  return requested;
}
/**
 * The directory a command runs in, after one literal absolute `cd` at its start, the only form supported.
 * @param {string} command
 * @param {string} cwd
 * @returns {string}
 */
function commandDirectory(command, cwd) {
  const cd = /^\s*cd\s+(?:"(?<double>\/[^"$`\\]+)"|'(?<single>\/[^']+)'|(?<bare>\/[-/._\w]+))\s*&&/u.exec(command);
  if (/^\s*cd\s+/u.test(command) && (!cd || /(?:^|[\s;|&()])cd\s+/u.test(command.slice(cd[0].length)))) {
    throw new Error("Unsupported leading directory change");
  }
  if (!cd?.groups) {
    return cwd;
  }
  return physicalPath(cd.groups.double ?? cd.groups.single ?? cd.groups.bare ?? "");
}
/**
 * The shell command text, with any argv appended to it, for a Bash invocation.
 * @param {Dict} input
 * @param {Dict} source
 * @param {string} command
 * @returns {string}
 */
function bashCommand(input, source, command) {
  if (input.args === undefined) {
    return command;
  }
  if (!isList(input.args)) {
    throw new Error("Invalid argv");
  }
  const canonical = source.version === 1 && source.tool_name === "Bash" && typeof source.native_tool_name === "string";
  if (input.args.length === 0 || canonical) {
    return command;
  }
  return `${command} ${input.args.map((arg) => quote(arg)).join(" ")}`;
}
/**
 * The command and directory of a Bash invocation, checked to name a real directory.
 * @param {Dict} input
 * @param {Dict} source
 * @param {unknown} command
 * @param {string} cwd
 * @returns {{ command: string, cwd: string }}
 */
function bashInvocation(input, source, command, cwd) {
  if (typeof command !== "string" || !command) {
    throw new Error("Missing command");
  }
  const full = bashCommand(input, source, command);
  const directory = commandDirectory(full, cwd);
  if (!existsSync(directory) || !statSync(directory).isDirectory()) {
    throw new Error("Working directory unavailable");
  }
  return { command: full, cwd: directory };
}
/**
 * Entries a native read names, including Command Code's JSON array strings.
 * @param {Dict} input
 * @returns {unknown[]}
 */
function nativeReadEntries(input) {
  return [input.file_path ?? input.path, input.paths ?? input.include]
    .flatMap((entry) => {
      if (isList(entry)) {
        return entry;
      }
      if (typeof entry === "string" && entry.trim().startsWith("[")) {
        try {
          const parsed = parseJson(entry);
          if (isList(parsed)) {
            return parsed;
          }
        } catch {
          // A non-array string remains a native path or glob entry.
        }
      }
      return [entry];
    })
    .filter((entry) => typeof entry === "string" && entry.trim().length > 0);
}
/**
 * The destination paths a patch names, in the order the patch lists them.
 * @param {Dict} input
 * @returns {string[]}
 */
function patchDestinations(input) {
  // Codex's native PreToolUse wire payload carries apply_patch text as command.
  const patch = input.patch ?? input.patchText ?? input.input ?? input.command;
  if (typeof patch !== "string") {
    // oxlint-disable-next-line unicorn/prefer-type-error -- a plain Error, as the router always throws
    throw new Error("Missing patch");
  }
  const destinations = [
    ...patch.matchAll(/^\*\*\* (?:(?:Update|Add|Delete) File|Move to): (?<destination>.+)$/gmu),
  ].map((match) => match.groups?.destination ?? "");
  if (destinations.length === 0) {
    throw new Error("Patch has no destinations");
  }
  return destinations;
}
/**
 * The first destination a tool names, under any of its path keys, or the directory a non-Bash tool names.
 * @param {Dict} input
 * @param {string} tool
 * @returns {unknown}
 */
function destinationValue(input, tool) {
  const named = firstPresent(...destinationKeys.map((key) => input[key]));
  return named ?? (tool === "Bash" ? undefined : input.directory);
}
/**
 * The list a value stands for: one undefined destination for none, the array itself, or the single value.
 * @param {unknown} value
 * @returns {unknown[]}
 */
function destinationList(value) {
  if (value === undefined || value === "") {
    return [undefined];
  }
  return isList(value) ? value : [value];
}
/**
 * Whether a native read names its files under any of the read entry keys.
 * @param {string} nativeName
 * @param {Dict} input
 * @returns {boolean}
 */
function isNativeRead(nativeName, input) {
  return (
    nativeName === "read_file" &&
    [input.file_path, input.path, input.paths, input.include].some((entry) => entry !== undefined)
  );
}
/**
 * The directory a batch of paths resolves under, when the invocation names one.
 * @param {string} cwd
 * @param {unknown} multiRoot
 * @param {boolean} applies
 * @returns {string}
 */
function batchDirectory(cwd, multiRoot, applies) {
  if (!applies || multiRoot === undefined) {
    return cwd;
  }
  if (typeof multiRoot !== "string") {
    // oxlint-disable-next-line unicorn/prefer-type-error -- a plain Error, as the router always throws
    throw new Error("Invalid multi-file directory");
  }
  return physicalPath(path.resolve(cwd, multiRoot));
}
/**
 * @param {unknown} payload
 * @param {string} [startupCwd]
 * @returns {Invocation[]}
 */
export function normalize(payload, startupCwd = process.cwd()) {
  const source = record(payload);
  const native = firstPresent(source.tool_name, source.toolName, source.tool);
  if (typeof native !== "string" || !native) {
    throw new Error("Missing tool");
  }
  const nativeName = native.split(".").at(-1) ?? native;
  const input = inputOf(source, nativeName);
  const tool = names[nativeName] ?? native;
  const session = sessionOf(source, startupCwd);
  let cwd = physicalPath(path.resolve(session, requestedDirectory(input, tool, session)));
  let command = firstPresent(input.command, input.cmd);
  if (tool === "Bash") {
    ({ command, cwd } = bashInvocation(input, source, command, cwd));
  }
  let value = destinationValue(input, tool);
  const multiRoot = input.target_directory ?? input.targetDirectory;
  const nativeRead = isNativeRead(nativeName, input);
  if (nativeRead) {
    value = nativeReadEntries(input);
  }
  const entries = isList(value) ? value : [];
  // oxlint-disable-next-line typescript/no-base-to-string -- the coercion origin/main applies to each entry
  const nativeBatch = nativeRead && (entries.length > 1 || /[*?[{]/u.test(String(entries[0] ?? "")));
  cwd = batchDirectory(cwd, multiRoot, nativeName === "read_multiple_files" || nativeBatch);
  if (nativeName === "read_multiple_files") {
    value ??= firstPresent(input.include, multiRoot === undefined ? multiRoot : cwd);
  }
  if (nativeName === "apply_patch") {
    value = patchDestinations(input);
  }
  const paths = destinationList(value);
  if (paths.length === 0) {
    throw new Error("Empty paths");
  }
  return paths.map((entry) => {
    if (entry !== undefined && typeof entry !== "string") {
      throw new Error("Invalid path");
    }
    const requested = entry === undefined ? undefined : path.resolve(cwd, entry);
    const target = requested === undefined ? cwd : physicalPath(requested);
    return {
      native_tool_name: native,
      repo_root: repositoryRoot(target),
      requested_path: requested,
      session_cwd: session,
      session_root: repositoryRoot(session),
      target_path: requested === undefined ? undefined : target,
      tool_input: {
        ...input,
        ...(tool === "Bash" ? { command } : {}),
        workdir: cwd,
        ...(requested === undefined ? {} : { file_path: target }),
      },
      tool_name: tool,
      version: 1,
    };
  });
}
/** Memory tools whose targets the router normalizes as destinations. */
const memoryNames = new Set([
  "read_memory",
  "write_memory",
  "edit_memory",
  "delete_memory",
  "rename_memory",
  "list_memories",
]);
/** The keys a memory invocation's canonical destination must reproduce exactly. */
/** @type {readonly ("session_root" | "repo_root" | "requested_path" | "target_path")[]} */
const memoryDestinationKeys = ["session_root", "repo_root", "requested_path", "target_path"];
/**
 * Node's own absolute-path test, called with the raw value so a non-string throws the argument error it always did.
 * @param {unknown} value
 * @returns {value is string}
 */
function isAbsoluteValue(value) {
  return Boolean(Reflect.apply(path.isAbsolute.bind(path), path, [value]));
}
/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isMemoryTool(value) {
  return typeof value === "string" && memoryNames.has(value);
}
/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isDecision(value) {
  return typeof value === "string" && ["deny", "allow", "ask"].includes(value);
}
/**
 * @param {unknown} project
 * @param {unknown} tool
 * @param {unknown} args
 * @param {unknown} descriptors
 * @returns {Invocation[]}
 */
export function normalizeMemoryTargets(project, tool, args, descriptors) {
  if (
    !isAbsoluteValue(project) ||
    !isMemoryTool(tool) ||
    !isList(descriptors) ||
    descriptors.length === 0 ||
    descriptors.length > MAX_BATCH
  ) {
    throw new Error("Invalid memory transport");
  }
  const operation = record(args);
  const session = physicalPath(project);
  const sessionRoot = repositoryRoot(session);
  if (session !== sessionRoot) {
    throw new Error("Invalid memory project");
  }
  return descriptors.map((descriptor) => {
    const entry = record(descriptor);
    const { kind, path: source } = entry;
    if (
      Object.keys(entry).toSorted().join(",") !== "kind,path" ||
      typeof source !== "string" ||
      !path.isAbsolute(source) ||
      source.includes("\0") ||
      typeof kind !== "string" ||
      !["namespace", "dereference"].includes(kind) ||
      (kind === "namespace" && !["delete_memory", "rename_memory"].includes(tool)) ||
      (tool === "delete_memory" && kind !== "namespace")
    ) {
      throw new Error("Invalid memory effect");
    }
    const directory = kind === "namespace" ? physicalPath(path.dirname(source)) : undefined;
    const target = directory === undefined ? physicalPath(source) : path.join(directory, path.basename(source));
    return {
      native_tool_name: tool,
      operation_arguments: operation,
      repo_root: repositoryRoot(directory ?? target),
      requested_path: target,
      session_cwd: session,
      session_root: sessionRoot,
      source_path: source,
      target_kind: kind,
      target_path: target,
      tool_input: { ...operation, file_path: target, workdir: session },
      tool_name: tool,
      transport: "serena-memory",
      version: MEMORY_VERSION,
    };
  });
}
/**
 * @param {unknown} payload
 * @returns {Invocation[]}
 */
export function normalizeEndpointInvocation(payload) {
  const envelope = record(payload);
  if (envelope.version === MEMORY_VERSION || envelope.transport !== undefined) {
    if (
      envelope.version !== MEMORY_VERSION ||
      envelope.transport !== "serena-memory" ||
      !isList(envelope.invocations) ||
      envelope.invocations.length === 0 ||
      envelope.invocations.length > MAX_BATCH
    ) {
      throw new Error("Invalid memory envelope");
    }
    return envelope.invocations.map((item) => {
      const invocation = record(item);
      if (
        invocation.version !== MEMORY_VERSION ||
        invocation.transport !== "serena-memory" ||
        invocation.native_tool_name !== invocation.tool_name
      ) {
        throw new Error("Invalid memory invocation");
      }
      const [canonical] = normalizeMemoryTargets(
        invocation.session_cwd,
        invocation.tool_name,
        invocation.operation_arguments,
        [{ kind: invocation.target_kind, path: invocation.source_path }]
      );
      if (canonical === undefined) {
        throw new Error("Invalid memory invocation");
      }
      for (const key of memoryDestinationKeys) {
        if (invocation[key] !== canonical[key]) {
          throw new Error("Forged memory destination");
        }
      }
      return canonical;
    });
  }
  return envelope.version === BATCH_VERSION && isList(envelope.invocations)
    ? envelope.invocations.flatMap((invocation) => normalize(invocation))
    : normalize(payload);
}
/**
 * Command Code's native shell and file families defer to the local binding; MCP uses the global mod.
 * @type {Set<string>}
 */
const commandCodeLocalTools = new Set([
  "shell_command",
  "read_file",
  "read_multiple_files",
  "read_directory",
  "write_file",
  "edit_file",
  "grep",
  "glob",
]);
/**
 * @param {string | undefined} root
 * @param {string | undefined} harness
 * @param {string} nativeTool
 * @returns {boolean}
 */
export function hasLocalBinding(root, harness, nativeTool) {
  if (!root || !existsSync(path.join(root, "scripts/agent-policy-hook.sh"))) {
    return false;
  }
  if (harness === "commandcode" && !commandCodeLocalTools.has(nativeTool)) {
    return false;
  }
  /** @type {Record<string, string[]>} */
  const bindings = {
    claude: [".claude/settings.json"],
    codex: [".codex/hooks.json"],
    commandcode: [".commandcode/settings.json"],
    opencode: [".opencode/plugins/agent-policy.ts"],
  };
  return (bindings[harness ?? ""] ?? []).some((file) => {
    try {
      const text = readFileSync(path.join(root, file), "utf8");
      if (file.endsWith(".json")) {
        parseJson(text);
      }
      return (
        /agent-policy-(?:router|hook)|run-policy-hook\.sh[^\n]*agent-policy/u.test(text) ||
        (harness === "opencode" && /agent-policy-client\.ts/u.test(text))
      );
    } catch {
      return false;
    }
  });
}
/**
 * @param {string} root
 * @param {unknown} payload
 * @param {{ harness?: string }} [options]
 * @returns {Promise<Denial | undefined>}
 */
export async function evaluateEndpoint(root, payload, { harness } = {}) {
  const endpoint = path.join(root, "scripts/agent-policy-hook.sh");
  if (!existsSync(endpoint)) {
    if (existsSync(path.join(root, ".agents/agent-policy.json"))) {
      return denial("Destination policy endpoint is unavailable; tool refused.");
    }
    return;
  }
  const result = spawnSync("bash", [endpoint, ...(harness === undefined ? [] : ["--harness", harness])], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    input: JSON.stringify(payload),
    maxBuffer: ENDPOINT_MAX_BUFFER,
    stdio: ["pipe", "pipe", "ignore"],
    timeout: ENDPOINT_TIMEOUT_MS,
  });
  if (result.error || result.status !== 0) {
    return denial("Destination policy endpoint failed; tool refused.");
  }
  if (!result.stdout.trim()) {
    return;
  }
  try {
    const decision = record(parseJson(result.stdout));
    const output = record(decision.hookSpecificOutput);
    if (output.hookEventName !== "PreToolUse" || !isDecision(output.permissionDecision)) {
      throw new Error("Invalid decision");
    }
    if (output.permissionDecision === "deny" || output.permissionDecision === "ask") {
      return decision;
    }
  } catch {
    return denial("Destination policy returned an invalid decision; tool refused.");
  }
}
/**
 * One destination's payload: a single invocation on its own, or the batch wrapped in a version 1 envelope.
 * @param {Invocation[]} targets
 * @returns {Invocation | { version: number, invocations: Invocation[] }}
 */
function payloadFor(targets) {
  const [only] = targets;
  if (targets.length === 1 && only !== undefined) {
    return only;
  }
  return { invocations: targets, version: BATCH_VERSION };
}
/**
 * @param {Invocation[]} calls
 * @param {{ harness?: string }} [options]
 * @returns {Promise<Denial | undefined>}
 */
export async function evaluateDestinations(calls, { harness } = {}) {
  const memory = calls.some((call) => call.version === MEMORY_VERSION);
  if (memory && calls.some((call) => call.version !== MEMORY_VERSION || call.transport !== "serena-memory")) {
    return denial("Invalid mixed memory invocation batch; tool refused.");
  }
  /** @type {Map<string, Invocation[]>} */
  const roots = new Map();
  const seen = new Set();
  for (const call of calls) {
    if (!call.repo_root) {
      continue;
    }
    const key = `${call.repo_root}\0${call.target_kind ?? ""}\0${call.target_path ?? ""}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const bucket = roots.get(call.repo_root) ?? [];
    bucket.push(call);
    roots.set(call.repo_root, bucket);
  }
  for (const [root, targets] of roots) {
    const payload = memory
      ? { invocations: targets, transport: "serena-memory", version: MEMORY_VERSION }
      : payloadFor(targets);
    // Destinations are evaluated in order and the first refusal ends the batch, so each waits for the last.
    // oxlint-disable-next-line eslint/no-await-in-loop -- sequential evaluation is the contract; a parallel run would lose the first-refusal stop
    const result = await evaluateEndpoint(root, payload, { harness });
    if (result) {
      return result;
    }
  }
}
/**
 * @param {unknown} payload
 * @param {{ scope?: string, harness?: string, startupCwd?: string }} [options]
 * @returns {Promise<Denial | undefined>}
 */
export async function route(payload, { scope = "global", harness, startupCwd = process.cwd() } = {}) {
  try {
    if (!["global", "external", "local"].includes(scope)) {
      throw new Error("Invalid scope");
    }
    if (harness !== undefined && !["claude", "codex", "opencode", "commandcode"].includes(harness)) {
      throw new Error("Invalid harness");
    }
    const calls = normalize(payload, startupCwd);
    const [first] = calls;
    if (first === undefined) {
      throw new Error("Empty invocation batch");
    }
    if (harness !== "opencode" && isSerenaTool(first.native_tool_name)) {
      return;
    }
    const owner = first.session_root;
    const selected = calls.filter((call) => {
      if (!call.repo_root) {
        return false;
      }
      // A native local binding owns only its physical checkout; the global transport handles B.
      if (scope === "local" && call.repo_root !== owner) {
        return false;
      }
      if (scope === "external" && call.repo_root === owner && hasLocalBinding(owner, harness, call.native_tool_name)) {
        return false;
      }
      return true;
    });
    return await evaluateDestinations(selected, { harness });
  } catch {
    return denial("Policy router could not normalize this invocation; tool refused.");
  }
}
/**
 * Runs the router as a command: reads one payload on standard input and writes at most one refusal.
 * @returns {Promise<void>}
 */
async function main() {
  /** @type {Denial | undefined} */
  let result;
  try {
    const args = process.argv.slice(ARGV_OFFSET);
    /** @type {Record<string, string>} */
    const options = {};
    for (let i = 0; i < args.length; i += OPTION_WIDTH) {
      const flag = args[i] ?? "";
      const value = args[i + 1];
      if (!["--scope", "--harness", "--session-cwd"].includes(flag) || !value) {
        throw new Error("Invalid option");
      }
      options[flag === "--session-cwd" ? "startupCwd" : flag.slice("--".length)] = value;
    }
    result = await route(parseJson(readFileSync(0, "utf8")), options);
  } catch {
    result = denial("Policy router received invalid input; tool refused.");
  }
  if (result) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
