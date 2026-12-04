#!/usr/bin/env bash
# The remote-dispatch contract check passes on the repository's own rule and fails, naming the missing obligation, when
# any obligation is removed or the retired binding returns. Each case edits a copy in a directory this test creates.
set -euo pipefail

repo=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/remote-dispatch.XXXXXX")
trap 'rm -rf -- "$work"' EXIT HUP INT TERM
failures=0
fail() {
	printf 'FAIL: %s\n' "$1" >&2
	failures=$((failures + 1))
}

module='repo-governance/development/resource-aware-development/003-remote-dispatch.md'
reset_fixture() {
	rm -rf -- "$work/repo"
	mkdir -p "$work/repo/scripts" "$work/repo/${module%/*}"
	cp "$repo/scripts/check-remote-dispatch-refusal.sh" "$work/repo/scripts/"
	cp "$repo/$module" "$work/repo/$module"
	cp "$repo/repo-governance/development/resource-aware-development.md" "$work/repo/repo-governance/development/"
	cp "$repo/${module%/*}/README.md" "$work/repo/${module%/*}/"
}
status=0
run_check() {
	status=0
	bash "$work/repo/scripts/check-remote-dispatch-refusal.sh" >"$work/stdout" 2>"$work/stderr" || status=$?
}
# refused CASE TEXT: the check must fail and name TEXT.
refused() {
	run_check
	[[ $status != 0 ]] || fail "$1: the check passed"
	grep -Fq -- "$2" "$work/stderr" || fail "$1: the failure does not name \`$2\`"
}

reset_fixture
run_check
[[ $status == 0 ]] || fail 'the repository rule does not pass its own check'

# One short phrase per obligation: where targets come from, each refusal, self, pressure, and placement.
# The backticks are literal Markdown.
# shellcheck disable=SC2016
for phrase in 'context list' '`machines`' 'context: none' 'machines: none' 'invalid' 'command is unavailable' \
	'must not happen' 'recorded' 'refusal' 'Never dispatch to' 'non-normal' 'read normal' 'HIPPO boundary' \
	'placed on the target host' 'before remote work' 'delete it last' 'max-worktree' 'never suffices' \
	'public-repository-data-safety.md'; do
	reset_fixture
	content=$(<"$work/repo/$module")
	printf '%s\n' "${content//"$phrase"/removed}" >"$work/repo/$module"
	refused "without \`$phrase\`" "$phrase"
done

reset_fixture
printf '\nSet REMOTE_DISPATCH_HOME to a binding.\n' >>"$work/repo/$module"
refused 'the retired binding returns' 'REMOTE_DISPATCH_HOME'

reset_fixture
rm "$work/repo/$module"
refused 'missing module' 'missing'

if ((failures > 0)); then
	printf 'remote-dispatch check test: %s failure(s)\n' "$failures" >&2
	exit 1
fi
printf 'remote-dispatch check test: all cases pass\n'