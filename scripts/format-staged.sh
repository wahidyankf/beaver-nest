#!/usr/bin/env bash
# Format only the paths the gate selected from the index or the immutable
# review range. This is the one kind of work the pre-commit surface holds (C6):
# a formatter rewrites the staged file and the gate restages it, which a hosted
# job cannot do, so the same formatter also replays at pull-request.
set -euo pipefail

for file in "$@"; do
	# A selected path can be a deletion. It has no working-tree bytes to format,
	# and asking the formatter to read it turns a valid removal into a false
	# failure.
	[[ -e "$file" || -L "$file" ]] || continue
	case "$file" in
	*.md | *.json | *.jsonc | *.yml | *.yaml | *.toml | *.css | *.js | *.mjs | *.cjs | *.ts | *.mts | *.cts | *.tsx | *.jsx)
		# Paths under .oxfmtrc.json ignorePatterns are skipped by oxfmt itself, so the
		# generated adapter bytes, the byte-identical fixtures, and the lock file stay
		# untouched. The gate runs this in a snapshot of the index or a detached worktree,
		# where there is no node_modules, so oxfmt comes from PATH. The hook and the
		# hosted job both put this checkout's node_modules/.bin on PATH, and a missing
		# oxfmt fails closed with exit 127.
		# A path the .oxfmtrc.json ignore list names is skipped, not an error: a staged generated
		# adapter or fixture is a valid change, and the formatter must not fail the commit for it.
		oxfmt --write --no-error-on-unmatched-pattern "$file"
		;;
	*) ;;
	esac
done
