// Transport only: each physical destination owns the decision returned by its endpoint.
import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

/** Upper bound on one batch of invocations or memory descriptors. */
const MAX_BATCH = 4096;
/** Milliseconds a git lookup may take before the destination is treated as unknown. */
const GIT_TIMEOUT_MS = 5000;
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
