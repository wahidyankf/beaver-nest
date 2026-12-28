#!/usr/bin/env bash
# Regression: the router reads the multi-file directory with ?? semantics, as origin/main does. A null or numeric
# targetDirectory is refused, and must not fall back to the session directory.
set -u

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export ROUTER="$root/scripts/muse-pi-guard/agent-policy-router.mjs"
failures=0

# probe NAME PAYLOAD EXPECTED: EXPECTED is 'ok' when normalize accepts the call, or 'threw: <message>' when it refuses it.
probe() {
  local name="$1" payload="$2" expected="$3" actual
  actual="$(PAYLOAD="$payload" node --input-type=module - <<'JS' 2>&1
import { pathToFileURL } from "node:url";
const mod = await import(pathToFileURL(process.env.ROUTER).href);
try {
  mod.normalize(JSON.parse(process.env.PAYLOAD), process.cwd());
  console.log("ok");
} catch (error) {
  console.log("threw: " + error.message);
}
JS
)"
  if [ "$actual" != "$expected" ]; then
    echo "FAIL: $name: expected '$expected', got '$actual'"
    failures=$((failures + 1))
  else
    echo "ok: $name"
  fi
}

bad='threw: Invalid multi-file directory'
probe 'null targetDirectory is refused' '{"tool_name":"read_multiple_files","tool_input":{"targetDirectory":null}}' "$bad"
probe 'numeric targetDirectory is refused' '{"tool_name":"read_multiple_files","tool_input":{"targetDirectory":5}}' "$bad"
probe 'string targetDirectory is accepted' '{"tool_name":"read_multiple_files","tool_input":{"targetDirectory":"."}}' 'ok'
probe 'null target_directory without targetDirectory is accepted' '{"tool_name":"read_multiple_files","tool_input":{"target_directory":null}}' 'ok'

# Tracking either guard path would make the machine-wide router stay silent in this checkout, so neither may be tracked.
for guard_path in scripts/agent-policy-hook.sh .agents/agent-policy.json; do
  if [ -n "$(git -C "$root" ls-files -- "$guard_path")" ]; then
    echo "FAIL: the checkout tracks $guard_path, which silences the machine-wide router"
    failures=$((failures + 1))
  fi
done
if [ "$failures" -ne 0 ]; then
  echo "agent-policy-router regression: $failures failure(s)"
  exit 1
fi
echo "agent-policy-router regression: all cases pass"
