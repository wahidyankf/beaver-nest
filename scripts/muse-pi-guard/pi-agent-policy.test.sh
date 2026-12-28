#!/usr/bin/env bash
# Verify the Pi policy extension: each model tool call is allowed only when the repository policy endpoint allows it,
# protected files and unguarded compute are refused, and a missing or failing endpoint refuses. The fixture is a
# disposable checkout holding copies of the repository's own policy files; the checkout under test is never written.
set -euo pipefail

while IFS= read -r name; do
	unset "$name"
done < <(git rev-parse --local-env-vars)
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_NOSYSTEM=1

repo=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/pi-policy.XXXXXX")
work=$(CDPATH='' cd -- "$work" && pwd -P)
trap 'rm -rf -- "$work"' EXIT HUP INT TERM

git init -q "$work"
mkdir -p "$work/scripts/muse-pi-guard" "$work/.pi/extensions" "$work/docs" "$work/src"
guard="$repo/scripts/muse-pi-guard"
cp "$guard"/agent-policy-hook.sh "$guard"/agent-policy-router.sh "$guard"/agent-policy-router.mjs \
	"$guard"/agent-policy-endpoint.mjs "$guard"/agent-secret-guard.mjs "$guard"/agent-hippo-guard.sh "$work/scripts/muse-pi-guard/"
cp "$guard/agent-policy.json" "$work/scripts/muse-pi-guard/"
cp "$repo/.gitignore" "$work/real.gitignore"
cp "$repo/hippo" "$repo/hippo.lock" "$work/"
# A stale native hook that allows everything. The endpoint must decide compute itself and never defer to it.
mkdir -p "$work/.claude/hooks"
printf '#!/bin/sh\nexit 0\n' >"$work/.claude/hooks/require-hippo-boundary.sh"
printf 'synthetic\n' >"$work/docs/note.md"
printf '{"type":"module"}\n' >"$work/.pi/package.json"
extension="$repo/.pi/extensions/agent-policy.js"
[[ -f $extension ]] || {
	printf 'FAIL: the Pi policy extension is missing\n' >&2
	exit 1
}
cp "$extension" "$work/.pi/extensions/"

node --input-type=module - "$work" <<'JS'
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
const root = process.argv[2];
const { default: register } = await import(join(root, ".pi/extensions/agent-policy.js"));
const handlers = new Map();
register({ on: (event, handler) => handlers.set(event, handler) });
const call = handlers.get("tool_call");
let failures = 0;
async function expect(want, toolName, input, label = JSON.stringify(input)) {
  const result = await call({ type: "tool_call", toolName, input }, { cwd: root });
  const got = result?.block ? "block" : "allow";
  if (got !== want || (got === "block" && !result.reason)) {
    console.error(`FAIL: ${toolName} ${label}: got ${got}, want ${want} with a reason when blocked`);
    failures += 1;
  }
}
const guarded = "./hippo run --class transactional --resource-tier standard --disk-path . -- npm ci";
await expect("allow", "read", { path: "docs/note.md" });
await expect("allow", "read", { path: ".env.example" });
await expect("block", "read", { path: ".env" });
await expect("block", "read", { path: "@.env" });
await expect("block", "read", { path: join(root, "secrets/token") });
await expect("block", "write", { path: ".env.production", content: "x" });
await expect("block", "edit", { path: "credentials/key", edits: [] });
await expect("block", "grep", { pattern: "x", path: ".env" });
async function globs(want, list) {
  for (const glob of list) await expect(want, "grep", { pattern: "x", glob });
}
// grep runs only without an including glob. A glob that starts with ! only excludes.
await expect("allow", "grep", { pattern: "x" });
await globs("allow", ["", "!secrets/**", "!.env*", "!* ", "!**/[]l]", "!{[}],*}", "!\\"]);
await globs("block", [
  ".env*", ".env", ".env.test", ".env.te*", ".env.production", "**/.env.staging", ".e*", ".*", "[.]env*", "?env", "??",
  "*", "**", "**/**", "**/*", "*.*", "*env*", "*.staging", "*.local", "*.test", "{*.md,.env.production}", "*.md", "*.go",
  "**/*.md", "*.{ts,tsx}", "docs/**", "src/**", "docs/*", "secrets/*.txt", "secrets/**", "**/credentials/**", "secrets",
  "sec*", "s*/*.txt", "{docs,secrets}/**", ".env.example", "\\.env", "* ", "** ", "*\t", "*\n", "*\r", "*.local ", " *.md",
  " !x", "*.md\u{a0}", "[].]*", "*[]l]", "{[}],*}", "[!]a]*.local", "#*", "*.{md",
]);
await globs("block", [null, 7, ["!x"]]);
const refused = await call({ type: "tool_call", toolName: "grep", input: { pattern: "x", glob: "*.md" } }, { cwd: root });
if (!/narrow the search with path/i.test(refused?.reason)) {
  console.error("FAIL: the grep refusal does not say to narrow with path");
  failures += 1;
}

// Every spelling of a protected path is refused. The stand-ins exist, so that the links resolve.
mkdirSync(join(root, "secrets"));
for (const path of [".env", "secrets/token"]) writeFileSync(join(root, path), "synthetic\n");
symlinkSync(".env", join(root, "link-file"));
symlinkSync("secrets", join(root, "link-dir"));
symlinkSync(root, join(root, "docs/checkout"));
for (const path of [
  ".ENV", "SECRETS/token", "@.env", `@${join(root, ".env")}`, join(root, ".env"), "docs/../.env",
  pathToFileURL(join(root, ".env")).href, "link-file", "link-dir/token", "docs/checkout/.env",
]) {
  await expect("block", "grep", { pattern: "x", path });
  await expect("block", "read", { path });
}

// A call to a Pi built-in tool that carries an argument the tool does not declare is refused.
const elsewhere = "/dev/null";
for (const name of ["cwd", "workdir", "file_path", "filePath", "absolute_path", "absolutePath", "files", "include"]) {
  await expect("block", "read", { path: ".env", [name]: elsewhere });
  await expect("block", "grep", { pattern: "x", path: ".env", [name]: elsewhere });
}
await expect("block", "write", { path: ".env", content: "x", workdir: "/" });
await expect("block", "ls", { path: "secrets", paths: [elsewhere] });
await expect("block", "find", { pattern: "x", path: "secrets", file_paths: [elsewhere] });
await expect("block", "bash", { command: "cat .env", cwd: "/" });
await expect("block", "bash", { command: "npm ci", directory: "/" });
await expect("block", "powershell", { command: "cat .env", relative_path: elsewhere });
// Every argument Pi's tools do declare still passes.
await expect("allow", "read", { path: "docs/note.md", offset: 1, limit: 1 });
await expect("allow", "write", { path: "docs/new.md", content: "x" });
await expect("allow", "edit", { path: "docs/note.md", edits: [] });
await expect("allow", "grep", {
  pattern: "x", path: "docs", glob: "!x", ignoreCase: true, literal: true, context: 1, limit: 1,
});
await expect("allow", "find", { pattern: "*.md", path: "docs", limit: 1 });
await expect("allow", "ls", { path: "docs", limit: 1 });
await expect("allow", "bash", { command: "git status", timeout: 1 });
await expect("allow", "powershell", { command: "git status", timeout: 1 });

await expect("allow", "ls", { path: "docs" });
await expect("allow", "bash", { command: "git status" });
await expect("block", "bash", { command: "cat .env" });
await expect("block", "bash", { command: "npm ci" });
// The carve-out for git status and ls-files reads no path only when nothing follows it; a pipe or xargs still reads one.
await expect("block", "bash", { command: "git status | cat secrets/token" });
await expect("block", "bash", { command: "git ls-files | xargs cat secrets/token" });
await expect("block", "bash", { command: "git check-ignore -q x; cat secrets/token" });
await expect("allow", "bash", { command: guarded });
await expect("block", "powershell", { command: "cat .env" });
await expect("block", "custom_reader", { path: ".env" });

const { decide } = await import(pathToFileURL(join(root, "scripts/muse-pi-guard/agent-secret-guard.mjs")).href);
const literalInvocation = (command) => ({ tool_name: "Bash", tool_input: { command } });
const fixturePolicy = {
  allowed_paths: ["public.fixture"],
  protected_paths: ["restricted.fixture", "public.fixture", String.raw`literal\name.fixture`],
};
const spelling = String.raw`re\stricted.fixture`;
const args = spawnSync("/bin/sh", ["-c", `set -- ${spelling}; printf '%s' "$1"`], {
  cwd: root,
  encoding: "utf8",
});
assert.equal(args.status, 0, args.stderr);
assert.equal(args.stdout, "restricted.fixture");
for (const command of [
  `cat ${spelling}`,
  `TARGET=${spelling}`,
  String.raw`cat 'literal\name.fixture'`,
]) {
  const result = decide(literalInvocation(command), fixturePolicy, root);
  assert.equal(result?.hookSpecificOutput?.permissionDecision, "deny", command);
}
assert.equal(decide(literalInvocation(String.raw`cat pu\blic.fixture`), fixturePolicy, root), undefined);
// Only syntactic shell line continuations can join a metadata command.
const metadataPolicy = { protected_paths: ["sample.fixture"], allowed_paths: [] };
const continuation = "\\\n";
for (const [command, subcommand] of [
  [`git status -- ${continuation} sample.fixture`, "status"],
  [`git ls-files ${continuation} -- sample.fixture`, "ls-files"],
  [`git ${continuation} status -- sample.fixture`, "status"],
  [`git status -- "sam${continuation}ple.fixture"`, "status"],
]) {
  const args = spawnSync("/bin/sh", ["-c", `set -- ${command}; printf '%s\\0' "$@"`], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(args.status, 0, args.stderr);
  assert.deepEqual(args.stdout.split("\0"), ["git", subcommand, "--", "sample.fixture", ""]);
  assert.equal(decide(literalInvocation(command), metadataPolicy, root), undefined, command);
}
for (const command of [
  "git status\n sample.fixture",
  "git\nstatus -- sample.fixture",
  "git status -- \\\\\n sample.fixture",
  `git status -- '${continuation} sample.fixture'`,
  `git status # comment${continuation} sample.fixture`,
  `git status -- ${continuation} sample.fixture; true`,
  `git status -- ${continuation} sample.fixture > output`,
]) {
  const result = decide(literalInvocation(command), metadataPolicy, root);
  assert.equal(result?.hookSpecificOutput?.permissionDecision, "deny", command);
}

const endpoint = join(root, "scripts/muse-pi-guard/agent-policy-hook.sh");
writeFileSync(endpoint, "#!/usr/bin/env bash\nexit 1\n");
await expect("block", "read", { path: "docs/note.md" }, "failing endpoint");
writeFileSync(endpoint, "#!/usr/bin/env bash\necho not-json\n");
await expect("block", "read", { path: "docs/note.md" }, "unreadable decision");
rmSync(endpoint);
await expect("block", "read", { path: "docs/note.md" }, "missing endpoint");

// Precondition of the extension: Git ignores every path the policy protects, in any letter case, except the templates it
// allows. The stand-ins come from the repository's own policy patterns and are judged by its own .gitignore.
const policy = JSON.parse(readFileSync(join(root, "scripts/muse-pi-guard/agent-policy.json"), "utf8"));
function standIns(glob) {
  const names = [];
  for (const [prefix, bare] of [["", glob.replace(/^\*\*\//, "")], ["apps/web/", glob.replace(/^\*\*\//, "")]]) {
    const tails = bare.endsWith("/**") ? ["", "/token", "/deep/key"] : [""];
    const stems = bare.includes("*") && !bare.endsWith("/**") ? ["", "rc", ".production"] : [""];
    for (const tail of tails)
      for (const stem of stems) names.push(prefix + bare.replace(/\/\*\*$/, "").replace(/\*$/, stem) + tail);
  }
  return names;
}
const hidden = policy.protected_paths.flatMap(standIns);
const templates = policy.allowed_paths.flatMap(standIns);
const upper = hidden.map((path) => path.toUpperCase());
// tree makes a repository with the real .gitignore and a synthetic file at each path.
function tree(name, paths) {
  const top = join(root, name);
  for (const path of [...paths, "docs/note.md"]) {
    mkdirSync(dirname(join(top, path)), { recursive: true });
    writeFileSync(join(top, path), "synthetic\n");
  }
  copyFileSync(join(root, "real.gitignore"), join(top, ".gitignore"));
  spawnSync("git", ["init", "-q", top]);
  return top;
}
function ignored(top, path) {
  const args = ["-c", "core.excludesFile=/dev/null", "-c", "core.ignoreCase=false", "check-ignore", "--no-index", "-q"];
  return spawnSync("git", [...args, "--", path], { cwd: top }).status;
}
const rules = tree("rules", []);
for (const path of [...hidden, ...upper])
  if (ignored(rules, path) !== 0) {
    console.error(`FAIL: .gitignore does not ignore the protected path ${path}`);
    failures += 1;
  }
for (const path of [...templates, "docs/note.md"])
  if (ignored(rules, path) !== 1) {
    console.error(`FAIL: .gitignore ignores ${path}`);
    failures += 1;
  }

// grep without a glob, or with a negated one, lists no protected stand-in.
function searchProbe() {
  const files = ["secrets/token", "apps/web/credentials/key", ".env", "apps/web/.env.production", "apps/api/Secrets/key"];
  const top = tree("search", [...files, "apps/web/.env.example"]);
  for (const glob of ["", "!x", "!secrets/**", "!.env*", "!*", "!!*", "!* ", "!**/[]l]", "!{[}],*}", "!\\"]) {
    const args = ["--no-config", "--no-ignore-global", "--files", "--null", "--hidden", ...(glob ? ["--glob", glob] : [])];
    const listed = spawnSync("rg", args, { cwd: top, encoding: "utf8" }).stdout.split("\0");
    const found = files.filter((path) => listed.includes(path));
    if (found.length || (!glob && !listed.includes("docs/note.md"))) {
      console.error(`FAIL: a search with the glob ${JSON.stringify(glob)} listed ${JSON.stringify(found)}`);
      failures += 1;
    }
  }
}
if (spawnSync("rg", ["--version"]).error) console.log("SKIP: rg is not installed; the search probe did not run");
else searchProbe();
if (failures) process.exit(1);
console.log("pi policy extension: all cases pass");
JS
