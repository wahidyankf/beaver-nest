#!/usr/bin/env bash
# test-integration-denied.sh — run the bnest-app integration suite with the
# network denied under bubblewrap.
#
# The project compiles before the denial, outside bwrap. On a cold checkout the
# first compile downloads precompiled NIFs (lazy_html, exqlite), which needs the
# network, so a compile inside the denial fails. Compiling is not running tests:
# the suite itself still runs entirely under the denial. The compile before the
# denial also runs the dependencies' compile hooks with network access, so the
# denial covers only the suite.
#
# Under denial the suite runs inside `bwrap --unshare-net` with the host root
# re-bound, so any test that needs real egress fails instead of silently
# reaching the network. The script fails closed: when bwrap is missing, or the
# host refuses to unshare the network, it prints DENIAL-UNAVAILABLE and runs
# nothing, not even the compile, so a passing run always had its network denied.
#
# Where the denial is documented: apps/bnest-app-fe-e2e/README.md
set -euo pipefail

suite_args=(
  --warnings-as-errors
  --exclude integration-exempt
  --exclude ci-exempt
  --max-cases 1
  test/integration
)

export BNEST_TEST_LAYER=integration
export MIX_ENV=test

if ! command -v bwrap >/dev/null 2>&1 ||
  ! bwrap --unshare-net --bind / / --proc /proc --dev /dev true >/dev/null 2>&1; then
  printf '%s\n' 'DENIAL-UNAVAILABLE: bwrap is missing or cannot unshare the network.' \
    '  Install bubblewrap and allow unprivileged user namespaces, then rerun.' >&2
  exit 1
fi

# Compile before the denial, so the dependencies' precompiled NIFs are fetched with the network.
mix compile --warnings-as-errors

exec bwrap --unshare-net --bind / / --proc /proc --dev /dev \
  mix "do" compile --warnings-as-errors + test "${suite_args[@]}" "$@"
