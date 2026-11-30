#!/usr/bin/env bash
# log-gate-output.sh - keep a copy of a gate entry's output in a file.
#
# RHINO hides every child's output: a failed gate prints only "[gate] <id> failed", so the hosted
# integration job sets GATE_OUTPUT_LOG and this wrapper keeps the output for a later step to print.
# With the variable unset or empty, the command runs unchanged, exactly as before.
#
# Usage: scripts/log-gate-output.sh <command> [args...]
set -euo pipefail

if [ "$#" -eq 0 ]; then
  printf '%s\n' 'log-gate-output.sh: no command given.' \
    'Usage: scripts/log-gate-output.sh <command> [args...]' >&2
  exit 2
fi

if [ -z "${GATE_OUTPUT_LOG:-}" ]; then
  exec "$@"
fi

mkdir -p -- "$(dirname -- "${GATE_OUTPUT_LOG}")"
# The pipeline's status is the command's status (pipefail), not tee's.
"$@" 2>&1 | tee -a -- "${GATE_OUTPUT_LOG}"
