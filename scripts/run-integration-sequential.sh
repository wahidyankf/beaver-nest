#!/usr/bin/env bash
# run-integration-sequential.sh - run each test:integration suite one after another.
#
# The three suites must not overlap. They carry hard wall-clock gates —
# SpawnTimingTest (ADR 001 section 4: the p95 spawn time over 20 spawns must stay
# at or under 500 ms) and the Playwright per-test timeouts and retry-backoff
# upper bounds in bnest-app-fe-e2e — so under parallel CPU contention they
# measure the contention, not the product, and fail on a healthy tree. The
# pull-request `test-integration` gate (repo-config.yml) therefore runs
# rhino-consumer, bnest-app and bnest-app-fe-e2e in this order, one at a time,
# and stops at the first failure. Same suites, same thresholds; only the
# overlap is removed.
set -euo pipefail

if [ "$#" -ne 0 ]; then
  printf '%s\n' 'run-integration-sequential.sh: takes no arguments.' >&2
  exit 2
fi

repo_root=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
cd -- "${repo_root}"

projects=(rhino-consumer bnest-app bnest-app-fe-e2e)
for project in "${projects[@]}"; do
  npm exec --no -- nx run -p "${project}" -t test:integration
done
