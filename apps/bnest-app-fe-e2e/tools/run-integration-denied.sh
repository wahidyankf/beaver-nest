#!/usr/bin/env bash
# run-integration-denied.sh — run a command with the network denied under bubblewrap.
#
# Under denial the command runs inside `bwrap --unshare-net` with the host root re-bound. Only the loopback
# interface remains, so the primary server and the Playwright browser keep working over loopback, while any
# scenario that needs real egress fails instead of silently reaching the network.
#
# The script fails closed. When bwrap is missing, or the host refuses to unshare the network, it prints
# DENIAL-UNAVAILABLE and runs nothing, so a passing run always had its network denied.
#
# With arguments, the arguments are the command to run under the denial, which the network tests use with a probe.
# Without arguments, it runs tools/run-integration.mts.
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$repository_root"

if [ "$#" -eq 0 ]; then
  set -- node apps/bnest-app-fe-e2e/tools/run-integration.mts
fi

if ! command -v bwrap >/dev/null 2>&1 ||
  ! bwrap --unshare-net --bind / / --proc /proc --dev /dev true >/dev/null 2>&1; then
  printf '%s\n' 'DENIAL-UNAVAILABLE: bwrap is missing or cannot unshare the network.' \
    '  Install bubblewrap and allow unprivileged user namespaces, then rerun.' >&2
  exit 1
fi

# Tells the suite that the network is denied, so the browser reports online over loopback (see network-state.mts).
export BNEST_NETWORK_DENIED=1
exec bwrap --unshare-net --bind / / --proc /proc --dev /dev "$@"
