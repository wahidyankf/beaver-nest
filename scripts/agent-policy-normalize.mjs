// Normalizes one native or Serena tool call into the destination records the endpoint decides on.
import { existsSync, realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";

/** @typedef {Record<string, unknown>} Dict */

/** @param {unknown} value @returns {Dict} */
export function record(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid object");
  // oxlint-disable-next-line eslint/no-inline-comments -- the value was checked to be a plain object above, which TypeScript cannot narrow to Record
  return /** @type {Dict} */ (value);
}

/** @param {string} path @returns {string} */
export function physicalPath(path) {
  let parent = resolve(path);
  /** @type {string[]} */
  const suffix = [];
  while (!existsSync(parent)) {
    const next = dirname(parent);
    if (next === parent) throw new Error("Path cannot be resolved");
    suffix.unshift(parent.slice(next.length + (next.endsWith("/") ? 0 : 1)));
    parent = next;
  }
  return resolve(realpathSync(parent), ...suffix);
}

/** @param {string} path @returns {string | undefined} */
export function repositoryRoot(path) {
  let directory = physicalPath(path);
  while (!existsSync(directory)) directory = dirname(directory);
  if (!statSync(directory).isDirectory()) directory = dirname(directory);
  const result = spawnSync(
    "git",
    ["-C", directory, "rev-parse", "--show-toplevel"],
    {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  return result.status === 0 && result.stdout.trim()
    ? realpathSync(result.stdout.trim())
    : undefined;
}

/** @param {unknown} arg @returns {string} */
function quote(arg) {
  if (typeof arg !== "string") throw new Error("Invalid argv");
  return /^[A-Za-z0-9_@%+=:,./-]+$/u.test(arg)
    ? arg
    : `'${arg.replaceAll("'", "'\\''")}'`;
}

/** @type {Record<string, string>} */
const names = {
  exec_command: "Bash",
  shell_command: "Bash",
  bash: "Bash",
  shell: "Bash",
  read_file: "Read",
  read_multiple_files: "Read",
  read_directory: "Read",
  read: "Read",
  write_file: "Write",
  write: "Write",
  edit_file: "Edit",
  edit: "Edit",
  grep: "Grep",
  glob: "Glob",
  multiedit: "MultiEdit",
  apply_patch: "Edit",
};

/** @param {Dict} source @returns {{ native: string, nativeName: string }} */
function nativeToolOf(source) {
  const native = source["tool_name"] ?? source["toolName"] ?? source["tool"];
  if (typeof native !== "string" || !native) throw new Error("Missing tool");
  return { native, nativeName: native.split(".").at(-1) ?? "" };
}

/** @param {Dict} source @param {string} nativeName @returns {Dict} */
function toolInputOf(source, nativeName) {
  const rawInput =
    source["tool_input"] ?? source["input"] ?? source["arguments"] ?? {};
  return nativeName === "apply_patch" && typeof rawInput === "string"
    ? { patch: rawInput }
    : record(rawInput);
}

/** @param {Dict} input @param {string} tool @param {string} session @returns {string} */
function workingDirectory(input, tool, session) {
  const cwd =
    input["cwd"] ??
    input["workdir"] ??
    (tool === "Bash" ? input["directory"] : undefined) ??
    session;
  if (typeof cwd !== "string" || !cwd)
    throw new Error("Invalid working directory");
  return physicalPath(resolve(session, cwd));
}

/**
 * A literal leading cd moves the working directory; the command text keeps the argv tail.
 * @param {Dict} source
 * @param {Dict} input
 * @param {unknown} command
 * @param {string} cwd
 * @returns {{ command: string, cwd: string }}
 */
function bashInvocation(source, input, command, cwd) {
  if (typeof command !== "string" || !command)
    throw new Error("Missing command");
  let text = command;
  const args = input["args"];
  if (args !== undefined) {
    if (!Array.isArray(args)) throw new Error("Invalid argv");
    const canonical =
      source["version"] === 1 &&
      source["tool_name"] === "Bash" &&
      typeof source["native_tool_name"] === "string";
    if (args.length > 0 && !canonical)
      text += ` ${args.map((arg) => quote(arg)).join(" ")}`;
  }
  // One literal absolute cd is supported; subsequent cd syntax is deliberately outside this contract.
  const cd = text.match(
    /^\s*cd\s+(?:"(\/[^"$`\\]+)"|'(\/[^']+)'|(\/[-/._\w]+))\s*&&/u,
  );
  if (
    /^\s*cd\s+/u.test(text) &&
    (!cd || /(^|[\s;|&()])cd\s+/u.test(text.slice(cd[0].length)))
  ) {
    throw new Error("Unsupported leading directory change");
  }
  const next = cd ? physicalPath(cd[1] ?? cd[2] ?? cd[3] ?? "") : cwd;
  if (!existsSync(next) || !statSync(next).isDirectory())
    throw new Error("Working directory unavailable");
  return { command: text, cwd: next };
}

/** @param {Dict} input @param {string} tool @returns {unknown} */
function pathValue(input, tool) {
  return (
    input["absolute_path"] ??
    input["absolutePath"] ??
    input["file_path"] ??
    input["filePath"] ??
    input["paths"] ??
    input["file_paths"] ??
    input["files"] ??
    input["path"] ??
    input["relative_path"] ??
    (tool === "Bash" ? undefined : input["directory"])
  );
}

/**
 * Installed Command Code combines both entry families, including JSON array strings.
 * @param {Dict} input
 * @returns {string[]}
 */
function nativeReadEntries(input) {
  return [
    input["file_path"] ?? input["path"],
    input["paths"] ?? input["include"],
  ]
    .flatMap((entry) => {
      if (Array.isArray(entry)) return entry;
      if (typeof entry === "string" && entry.trim().startsWith("[")) {
        try {
          const parsed = JSON.parse(entry);
          if (Array.isArray(parsed)) return parsed;
        } catch {
          // A non-array string remains a native path or glob entry.
        }
      }
      return [entry];
    })
    .filter((entry) => typeof entry === "string" && entry.trim().length > 0);
}

/**
 * Codex's native PreToolUse wire payload carries apply_patch text as command.
 * @param {Dict} input
 * @returns {string[]}
 */
function patchDestinations(input) {
  const patch =
    input["patch"] ?? input["patchText"] ?? input["input"] ?? input["command"];
  if (typeof patch !== "string") throw new Error("Missing patch");
  const destinations = [
    ...patch.matchAll(
      /^\*\*\* (?:(?:Update|Add|Delete) File|Move to): (.+)$/gmu,
    ),
  ].map((match) => match[1] ?? "");
  if (destinations.length === 0) throw new Error("Patch has no destinations");
  return destinations;
}

/** @param {{ native: string, tool: string, session: string, cwd: string, input: Dict, command: unknown }} context @param {unknown} path */
function destinationFor(context, path) {
  const { native, tool, session, cwd, input, command } = context;
  if (path !== undefined && typeof path !== "string")
    throw new Error("Invalid path");
  const requested = path === undefined ? undefined : resolve(cwd, path);
  const target = requested === undefined ? cwd : physicalPath(requested);
  return {
    version: 1,
    tool_name: tool,
    native_tool_name: native,
    session_cwd: session,
    session_root: repositoryRoot(session),
    repo_root: repositoryRoot(target),
    requested_path: requested,
    target_path: requested === undefined ? undefined : target,
    tool_input: {
      ...input,
      ...(tool === "Bash" ? { command } : {}),
      workdir: cwd,
      ...(requested === undefined ? {} : { file_path: target }),
    },
  };
}

/**
 * @param {unknown} payload
 * @param {string} [startupCwd]
 */
export function normalize(payload, startupCwd = process.cwd()) {
  const source = record(payload);
  const { native, nativeName } = nativeToolOf(source);
  const input = toolInputOf(source, nativeName);
  const tool = names[nativeName] ?? native;
  const session = physicalPath(
    // oxlint-disable-next-line eslint/no-inline-comments -- the fallback chain is a path string by the session contract; TypeScript cannot narrow unknown JSON values
    /** @type {string} */ (
      source["session_cwd"] ?? source["cwd"] ?? startupCwd
    ),
  );
  let cwd = workingDirectory(input, tool, session);
  let command = input["command"] ?? input["cmd"];
  if (tool === "Bash") {
    ({ command, cwd } = bashInvocation(source, input, command, cwd));
  }
  const multiRoot = input["target_directory"] ?? input["targetDirectory"];
  const nativeRead =
    nativeName === "read_file" &&
    [input["file_path"], input["path"], input["paths"], input["include"]].some(
      (entry) => entry !== undefined,
    );
  const entries = nativeRead ? nativeReadEntries(input) : undefined;
  const nativeBatch =
    entries !== undefined &&
    (entries.length > 1 || /[*?[{]/u.test(entries[0] ?? ""));
  let value = entries ?? pathValue(input, tool);
  if (
    (nativeName === "read_multiple_files" || nativeBatch) &&
    multiRoot !== undefined
  ) {
    if (typeof multiRoot !== "string")
      throw new Error("Invalid multi-file directory");
    cwd = physicalPath(resolve(cwd, multiRoot));
  }
  if (nativeName === "read_multiple_files")
    value ??= input["include"] ?? (multiRoot === undefined ? undefined : cwd);
  if (nativeName === "apply_patch") value = patchDestinations(input);
  const paths =
    value === undefined || value === ""
      ? [undefined]
      : Array.isArray(value)
        ? value
        : [value];
  if (paths.length === 0) throw new Error("Empty paths");
  return paths.map((path) =>
    destinationFor({ native, tool, session, cwd, input, command }, path),
  );
}
