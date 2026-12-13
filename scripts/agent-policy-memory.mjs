// Serena memory transport: validates each envelope and rebuilds every canonical destination from its declared path.
import { basename, dirname, isAbsolute, join } from "node:path";
import {
  normalize,
  physicalPath,
  record,
  repositoryRoot,
} from "./agent-policy-normalize.mjs";

/** @typedef {Record<string, unknown>} Dict */

/** @type {Set<unknown>} */
const memoryNames = new Set([
  "read_memory",
  "write_memory",
  "edit_memory",
  "delete_memory",
  "rename_memory",
  "list_memories",
]);

/** @type {Set<unknown>} */
const memoryKinds = new Set(["namespace", "dereference"]);

/** @type {Set<unknown>} */
const namespaceTools = new Set(["delete_memory", "rename_memory"]);

/**
 * @param {Dict} entry
 * @param {unknown} tool
 * @returns {string}
 */
function effectPath(entry, tool) {
  const kind = entry["kind"];
  const path = entry["path"];
  if (
    Object.keys(entry).toSorted().join(",") !== "kind,path" ||
    typeof path !== "string" ||
    !isAbsolute(path) ||
    path.includes("\0") ||
    !memoryKinds.has(kind) ||
    (kind === "namespace" && !namespaceTools.has(tool)) ||
    (tool === "delete_memory" && kind !== "namespace")
  )
    throw new Error("Invalid memory effect");
  return path;
}

/**
 * @param {unknown} project
 * @param {unknown} tool
 * @param {unknown} args
 * @param {unknown} descriptors
 * @returns {Dict[]}
 */
export function normalizeMemoryTargets(project, tool, args, descriptors) {
  // HEAD threw a TypeError from isAbsolute for a non-string project; keep that class.
  if (typeof project !== "string")
    throw new TypeError("The memory project path must be a string");
  if (
    !isAbsolute(project) ||
    !memoryNames.has(tool) ||
    !Array.isArray(descriptors) ||
    descriptors.length === 0 ||
    descriptors.length > 4096
  )
    throw new Error("Invalid memory transport");
  const operationArguments = record(args);
  const session = physicalPath(project);
  const sessionRoot = repositoryRoot(session);
  if (session !== sessionRoot) throw new Error("Invalid memory project");
  return descriptors.map((descriptor) => {
    const entry = record(descriptor);
    const path = effectPath(entry, tool);
    const kind = entry["kind"];
    /** @type {string | undefined} */
    const directory =
      kind === "namespace" ? physicalPath(dirname(path)) : undefined;
    const target =
      kind === "namespace"
        ? join(directory ?? "", basename(path))
        : physicalPath(path);
    return {
      version: 2,
      transport: "serena-memory",
      tool_name: tool,
      native_tool_name: tool,
      session_cwd: session,
      session_root: sessionRoot,
      repo_root: repositoryRoot(directory ?? target),
      target_kind: kind,
      source_path: path,
      requested_path: target,
      target_path: target,
      operation_arguments: operationArguments,
      tool_input: {
        ...operationArguments,
        workdir: session,
        file_path: target,
      },
    };
  });
}

/**
 * @param {unknown} payload
 * @returns {Dict[]}
 */
export function normalizeEndpointInvocation(payload) {
  const envelope = record(payload);
  if (envelope["version"] === 2 || envelope["transport"] !== undefined) {
    const invocations = envelope["invocations"];
    if (
      envelope["version"] !== 2 ||
      envelope["transport"] !== "serena-memory" ||
      !Array.isArray(invocations) ||
      invocations.length === 0 ||
      invocations.length > 4096
    )
      throw new Error("Invalid memory envelope");
    return invocations.map((invocation) => {
      const entry = record(invocation);
      if (
        entry["version"] !== 2 ||
        entry["transport"] !== "serena-memory" ||
        entry["native_tool_name"] !== entry["tool_name"]
      )
        throw new Error("Invalid memory invocation");
      const canonical = normalizeMemoryTargets(
        entry["session_cwd"],
        entry["tool_name"],
        entry["operation_arguments"],
        [{ kind: entry["target_kind"], path: entry["source_path"] }],
      )[0];
      if (canonical === undefined)
        throw new Error("Invalid memory destination");
      for (const key of [
        "session_root",
        "repo_root",
        "requested_path",
        "target_path",
      ])
        if (entry[key] !== canonical[key])
          throw new Error("Forged memory destination");
      return canonical;
    });
  }
  const invocations = envelope["invocations"];
  return envelope["version"] === 1 && Array.isArray(invocations)
    ? invocations.flatMap((invocation) => normalize(invocation))
    : normalize(payload);
}
