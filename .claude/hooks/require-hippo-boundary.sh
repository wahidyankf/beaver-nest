#!/usr/bin/env bash
# PreToolUse guard: resource-aware-development. A compute-bearing Bash command must pass through an outer HIPPO
# boundary. The rules live in one place, scripts/agent-hippo-guard.sh, the portable copy synced from ose-rules, which
# covers npm, npx, pnpm, nx, dotnet, cargo, and mix. This file keeps the native path the policy endpoint looks for and
# hands the payload on unchanged, so the two can never drift apart.
set -euo pipefail
exec /bin/bash "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)/scripts/agent-hippo-guard.sh"
