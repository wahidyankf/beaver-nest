#!/usr/bin/env bash
# Tests for agent-policy-endpoint.mjs, the policy endpoint the Muse and Pi adapters reach through the router. A batch is
# guarded when any call in it is not a Serena tool, wherever that call sits, so a Serena call first cannot exempt a later
# Bash call. The OpenCode harness guards every batch. An allowed batch prints nothing; a refusal prints one PreToolUse
# deny payload. Both directions are asserted, because an endpoint that refuses everything would pass a denial-only suite.
set -uo pipefail

# Git hooks export selectors; drop them before any fixture Git operation.
git_local_env_vars=$(git rev-parse --local-env-vars) || exit 1
while IFS= read -r git_local_env_var; do
	unset "$git_local_env_var"
done <<<"$git_local_env_vars"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_NOSYSTEM=1

repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P) || exit 1
scratch=$(mktemp -d "${TMPDIR:-/tmp}/policy-endpoint.XXXXXX") || exit 1
scratch=$(cd "$scratch" && pwd -P) || exit 1
trap 'rm -rf -- "$scratch"' EXIT HUP INT TERM

# A checkout holding a copy of the endpoint and its modules. The compute guard acts only in a checkout with a ./hippo
# and a hippo.lock, so the fixture ships both.
root="$scratch/checkout"
mkdir -p "$root/scripts"
cp -R "$repo/scripts/muse-pi-guard" "$root/scripts/"
git init -q "$root" || exit 1
printf '#!/bin/sh\n' >"$root/hippo"
chmod +x "$root/hippo"
: >"$root/hippo.lock"
endpoint="$root/scripts/muse-pi-guard/agent-policy-endpoint.mjs"

bash_call() { jq -nc --arg command "$1" --arg cwd "$root" '{tool_name: "Bash", tool_input: {command: $command}, cwd: $cwd}'; }
serena_call() { jq -nc --arg cwd "$root" '{tool_name: "mcp__serena__get_current_config", tool_input: {}, cwd: $cwd}'; }
batch() { jq -nc --argjson calls "$1" '{version: 1, invocations: $calls}'; }

pass=0
fail=0
# expect LABEL deny|allow PAYLOAD [HARNESS]: runs the endpoint once and checks the shape of its answer.
expect() {
	local label="$1" want="$2" payload="$3" harness="${4:-}" out code
	if [ -n "$harness" ]; then
		out="$(printf '%s' "$payload" | node "$endpoint" --harness "$harness" 2>/dev/null)"
	else
		out="$(printf '%s' "$payload" | node "$endpoint" 2>/dev/null)"
	fi
	code=$?
	if [ "$code" -ne 0 ]; then
		echo "FAIL: $label — exited $code, the endpoint must always exit 0"
		fail=$((fail + 1))
		return
	fi
	if [ "$want" = deny ]; then
		if ! printf '%s' "$out" | jq -e '.hookSpecificOutput.hookEventName == "PreToolUse" and .hookSpecificOutput.permissionDecision == "deny"' >/dev/null 2>&1; then
			echo "FAIL: $label — expected a deny payload, got: ${out:-<empty>}"
			fail=$((fail + 1))
			return
		fi
	elif [ -n "$out" ]; then
		echo "FAIL: $label — expected silence, got: $out"
		fail=$((fail + 1))
		return
	fi
	pass=$((pass + 1))
}

guarded_bash="$(bash_call './hippo run --class ephemeral --resource-tier standard --disk-path . -- npm ci')"
serena_first="$(batch "[$(serena_call), $(bash_call 'npm ci')]")"
bash_first="$(batch "[$(bash_call 'npm ci'), $(serena_call)]")"

expect "a lone unguarded Bash call is refused" deny "$(batch "[$(bash_call 'npm ci')]")"
expect "an unguarded Bash call after a guarded one is refused" deny "$(batch "[$guarded_bash, $(bash_call 'npm ci')]")"
expect "an unguarded Bash call after a Serena call is refused" deny "$serena_first"
expect "an unguarded Bash call before a Serena call is refused" deny "$bash_first"
expect "a guarded Bash call after a Serena call is allowed" allow "$(batch "[$(serena_call), $guarded_bash]")"
expect "a Serena-only batch stays with the proxy" allow "$(batch "[$(serena_call)]")"
expect "OpenCode refuses an unguarded Bash call after a Serena call" deny "$serena_first" opencode
expect "OpenCode allows a guarded Bash call" allow "$(batch "[$guarded_bash]")" opencode
expect "an unknown harness is refused" deny "$(batch "[$(bash_call 'echo ok')]")" bogus
expect "an unreadable invocation is refused" deny 'not json'

echo "passed=$pass failed=$fail"
[ "$fail" -eq 0 ]
