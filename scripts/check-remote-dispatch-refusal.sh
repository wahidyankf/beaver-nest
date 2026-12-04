#!/usr/bin/env bash
# Verify the remote-dispatch target, refusal, and placement contract (RD-A2).
set -euo pipefail

repo_root=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)

module="$repo_root/repo-governance/development/resource-aware-development/003-remote-dispatch.md"
entrypoint="$repo_root/repo-governance/development/resource-aware-development.md"
map="$repo_root/repo-governance/development/resource-aware-development/README.md"

failed() {
	printf 'FAIL: %s\n' "$1" >&2
	exit 1
}
# Assertions use short phrases: proseWrap reflows long lines, so a long phrase can split. Keep each under ~30 characters.
# A line break inside a phrase counts as a space.
requires() {
	local text
	text=$(tr -s '[:space:]' ' ' <"$1")
	[[ $text == *"$2"* ]] || failed "${1#"$repo_root/"} does not state \`$2\`"
}

[[ -r "$module" ]] || failed 'remote-dispatch module is missing or unreadable'

# The environment binding is retired: targets come from the agent context listing.
! grep -Fq 'REMOTE_DISPATCH_HOME' "$module" "$entrypoint" || failed 'the retired REMOTE_DISPATCH_HOME binding is named'

# The backticks are literal Markdown.
# shellcheck disable=SC2016
for phrase in 'context list' '`machines`' 'context: none' 'machines: none' 'invalid' 'command is unavailable' \
	'must not happen' 'recorded' 'refusal' 'Never dispatch to' 'non-normal' 'read normal' 'HIPPO boundary' \
	'placed on the target host' 'before remote work' 'delete it last' 'max-worktree' 'never suffices' \
	'public-repository-data-safety.md'; do
	requires "$module" "$phrase"
done
requires "$entrypoint" '003-remote-dispatch.md'
requires "$entrypoint" 'sits on the target'
requires "$map" '003-remote-dispatch.md'

printf '%s\n' 'Remote-dispatch refusal contract: PASS'
