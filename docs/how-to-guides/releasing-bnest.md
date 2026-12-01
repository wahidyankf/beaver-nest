# Releasing Bnest

This guide runs a no-downtime Bnest release on a provisioned host. The
[Caddy deployment workflow](../../repo-governance/workflows/maintenance/development-caddy-deployment.md) is the
authoritative rule; this page is the procedure that satisfies it.

The managed `release:run` target is transactional. A single invocation runs the release gates, builds an immutable
artifact from a temporary worktree, proves the migration set, prepares the inactive slot, promotes it, proves the routed
revision and a connected LiveView, then drains and retires the previous slot. Do not decompose it into `release:build`,
`deploy:prepare`, and `deploy:promote` for a routine release.

A human runs this release, never an agent, because it writes to the production store; see
[production data access](../../repo-governance/conventions/production-data-access.md#production-release). An agent runs
only section 1 and prepares the rest. For a revision the user approved under
[release authorization](../../repo-governance/conventions/release-authorization.md), it hands the human the commands of
sections 2 to 5, each with one line saying what it does and what result to paste back. The human runs them on the
production host.

## 1. Confirm the source is releasable

`release:run` re-asserts that the branch is `main`, that the working tree is clean, and that `HEAD` equals `origin/main`
before and after **every** gate, and again at build. Any edit during the run aborts it. It reads the checkout it was
invoked from, so release from the primary checkout; a `worktrees/` checkout is refused even when its branch already
points at the released revision.

Land documentation, rule, and code changes first, then release the resulting revision:

```sh
git fetch origin main
git branch --show-current        # must be main
git rev-parse HEAD origin/main   # must match
git status --porcelain           # must be empty
./hippo status                   # must report state=normal
```

The gates run in the primary checkout, so it needs its own dependencies. After a merge that changes `mix.exs`, run
`mix deps.get` in `apps/bnest-app` under `./hippo run --class transactional --resource-tier light` first; otherwise
`test:quick` fails on an unavailable dependency before anything is built. `main` also moves while a release is retried,
because other work lands in parallel. `release:run` refuses a `--revision` that is not the current `origin/main`, so
fast-forward and re-check what changed before releasing a newer revision, and treat a revision the owner did not
authorize as needing its own confirmation.

A release also needs the inactive slot free. Production uses `4000` and `4001`; Caddy routes on `4100`:

```sh
lsof -nP -iTCP:4000 -iTCP:4001 -iTCP:4100 -sTCP:LISTEN
```

## 2. Derive the machine-local configuration

`BNEST_DEPLOY_ROOT`, `BNEST_RUNTIME_ROOT`, `BNEST_DEPLOY_COOKIE_FILE`, `BNEST_DEPLOY_SECRET_KEY_BASE_FILE`,
`BNEST_PRODUCTION_ORIGIN`, and `HIPPO_BIN` are machine-local. An unset shell does not mean they are unavailable: a
provisioned host keeps them outside the repository between sessions, and the running blue or green launchd unit already
names every one of them.

`config/runtime.exs` also requires three Web Push variables unconditionally in `:prod` — a release slot fails
to boot without them:

| Variable                                 | Meaning                                                           |
| ---------------------------------------- | ----------------------------------------------------------------- |
| `BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE`  | Path to the VAPID public key file (protected deployment input)    |
| `BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE` | Path to the VAPID private key file (secret; never commit or echo) |
| `BNEST_WEB_PUSH_SUBJECT`                 | A `mailto:` or `https:` contact required by the Web Push protocol |

Both key files must exist, be non-empty, and be machine-local like the cookie and secret-key-base files above; the
runtime raises immediately in `:prod` if either is missing or empty, or if the subject does not match
`mailto:`/`https:`. Add their paths to the same machine-local `deploy-env.sh` file below.

On Linux the slot unit is a systemd user unit, not a plist; read the same values from it, as the
[Linux hosts](#linux-hosts-systemd-user-units) section shows.

Derive them rather than recalling them. The unit's `EnvironmentVariables` supply the runtime root and the served host;
its `ProgramArguments` release path supplies the deploy root:

```sh
plist="$HOME/Library/LaunchAgents/com.bnest.app.blue.plist"
/usr/libexec/PlistBuddy -c "Print :EnvironmentVariables:BNEST_RUNTIME_ROOT" "$plist"
/usr/libexec/PlistBuddy -c "Print :EnvironmentVariables:PHX_HOST" "$plist"
/usr/libexec/PlistBuddy -c "Print :ProgramArguments:0" "$plist"
```

Write the exports to a file outside the repository, mode `600`, and source it. Export a secret's **path**, never its
contents, and never echo one. Sourcing a file also keeps the values out of shell history and process listings, which a
long inline assignment does not.

```sh
# <machine-local>/deploy-env.sh — mode 600, outside every checkout.
bnest_load_deploy_env() {
  plist="$HOME/Library/LaunchAgents/com.bnest.app.blue.plist"
  pb() { /usr/libexec/PlistBuddy -c "Print $1" "$plist"; }

  BNEST_RUNTIME_ROOT=$(pb ":EnvironmentVariables:BNEST_RUNTIME_ROOT") || return 78
  host=$(pb ":EnvironmentVariables:PHX_HOST") || return 78
  binary=$(pb ":ProgramArguments:0") || return 78
  # <deploy-root>/releases/<sha>/bin/bnest_app -> <deploy-root>
  BNEST_DEPLOY_ROOT=$(dirname "$(dirname "$(dirname "$(dirname "$binary")")")")

  BNEST_DEPLOY_COOKIE_FILE="$BNEST_DEPLOY_ROOT/release.cookie"
  BNEST_DEPLOY_SECRET_KEY_BASE_FILE="$BNEST_DEPLOY_ROOT/secret_key_base"
  BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE="$BNEST_DEPLOY_ROOT/web_push_public_key"
  BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE="$BNEST_DEPLOY_ROOT/web_push_private_key"
  BNEST_WEB_PUSH_SUBJECT="mailto:<contact-address>"
  BNEST_PRODUCTION_ORIGIN="https://$host"
  HIPPO_BIN="<repository-root>/hippo"

  for required in "$BNEST_DEPLOY_COOKIE_FILE" "$BNEST_DEPLOY_SECRET_KEY_BASE_FILE" \
    "$BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE" "$BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE" "$HIPPO_BIN"; do
    [ -f "$required" ] || { echo "missing file: $required" >&2; return 78; }
  done

  export BNEST_DEPLOY_ROOT BNEST_RUNTIME_ROOT BNEST_DEPLOY_COOKIE_FILE
  export BNEST_DEPLOY_SECRET_KEY_BASE_FILE BNEST_PRODUCTION_ORIGIN HIPPO_BIN
  export BNEST_DEPLOY_WEB_PUSH_PUBLIC_KEY_FILE BNEST_DEPLOY_WEB_PUSH_PRIVATE_KEY_FILE BNEST_WEB_PUSH_SUBJECT
  unset plist host binary required
}
bnest_load_deploy_env
```

Two traps are worth naming. `HIPPO_BIN` is required by the release host and is easy to miss because no other target
needs it. And under zsh, `path` is tied to `PATH`, so a scratch variable of that name silently destroys the search path
of the shell that sources the file; the loop above uses `required` instead.

`BNEST_DEPLOY_WORKTREE` needs no value. `release:run` creates and removes its own temporary worktree.

## 3. Record the pre-release baseline

Capture the routed slot and revision so the cutover can be shown to have changed them. These requests reach the
production service, so they are
[production probes](../../repo-governance/conventions/production-data-access.md#production-probes): the agent hands
them over and the human runs them.

```sh
. <machine-local>/deploy-env.sh
npm exec -- nx run -p bnest-app -t proxy:status
curl -fsS http://127.0.0.1:4100/health/ready
curl -fsS "$BNEST_PRODUCTION_ORIGIN/health/ready"
```

## 4. Run the release

```sh
. <machine-local>/deploy-env.sh
rtk ./hippo run --class transactional --resource-tier standard --disk-path . -- \
  npm exec -- nx run -p bnest-app -t release:run -- --revision <sha>
```

The repository's shell guard refuses `npm exec` without an outer `./hippo run`, so the target is wrapped even though it
is self-guarded; the nested admission works and does not stall.

The run takes tens of minutes because it executes the full gate manifest before building. Expect it to be long-running
rather than hung. It prints one JSON result. `outcome` is `passed` on success; `queued` means another release owns the
host lock and `deferred` means HIPPO withheld capacity — neither is a failure, and neither leaves a partial cutover. Any
other outcome sets a non-zero exit status. A `failed` outcome with `errorCategory: gate` and
`evidenceIds: ["preflight"]` stopped in the gates, before any build or cutover, so production is unchanged: read
`<deploy-root>/logs/release-<sha>.log` for the failing check. `rolled-back` means the candidate was promoted and then
reverted by the release's own monitor; production is back on the previous slot, and the routed-journey sample that
tripped it is in `<deploy-root>/metrics/`. Gates that depend on load, such as the browser reconnect scenarios, can fail
differently on consecutive attempts on a busy host; diagnose each failure instead of repeating blindly.

Every release ships the whole feature set: the room and its replies go live at promotion, with no second
step. A stale script passing `--mode experience` (or any `--mode`) stops with an error naming the removal —
run `release:run` without `--mode`.

Rollout and rollback floor, per [ADR 008](../explanation/decisions/008-single-stage-release-no-family-chat-flags.md):

- The routed slot stays flag-gated until the first single-stage release promotes. A revision built before that change
  is a flag-gated artifact; never promote it with ad-hoc flags.
- Rolling back past the change lands on a flag-gated revision whose environment omits the flags, so the room answers
  `404` again. Once one single-stage release is routed, treat it as the rollback floor; before that, rollback
  restores the old behaviour.

## 5. Verify the routed cutover

The routed backend, not only the candidate, must serve the intended revision. The human runs these production probes
and pastes the results back:

```sh
npm exec -- nx run -p bnest-app -t proxy:status
curl -fsS http://127.0.0.1:4100/health/ready
curl -fsS "$BNEST_PRODUCTION_ORIGIN/health/ready"
lsof -nP -iTCP:4000 -iTCP:4001 -sTCP:LISTEN   # exactly one slot listens
git worktree list                              # no release worktree remains
```

Both readiness probes must report the released revision. Sample the exact origin repeatedly against the
[continuity budget](../../repo-governance/development/live-service-continuity.md), and confirm a connected LiveView at
the exact served origin for a UI or LiveView change.

## Linux hosts (systemd user units)

On Linux the same transaction runs through systemd user units, and the macOS commands above stay for macOS hosts. The
units are `bnest-caddy.service` for Caddy, and `bnest-app-blue.service` and `bnest-app-green.service` for the two slots.
The tool writes each unit, and each `<slot>.env` file that holds the release cookie and secret key base, at mode `600`
under `~/.config/systemd/user/` and `<deploy-root>/slots/`. Unit files hold no secret value; secrets arrive through the
`EnvironmentFile`. Commands run over SSH need the user manager's socket first:

```sh
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
```

The Linux path runs on `x64` hosts only (`x86_64`), because it installs the pinned linux amd64 Caddy build. On any other
architecture the tool stops with a named error before it downloads Caddy, so run this path on an amd64 host.

Derive the configuration from the blue unit. These lines replace the `plist` and `PlistBuddy` reads in
`bnest_load_deploy_env`; the rest of that function is unchanged:

```sh
unit="$HOME/.config/systemd/user/bnest-app-blue.service"
BNEST_RUNTIME_ROOT=$(sed -n 's/^Environment="BNEST_RUNTIME_ROOT=\(.*\)"$/\1/p' "$unit")
host=$(sed -n 's/^Environment="PHX_HOST=\(.*\)"$/\1/p' "$unit")
release=$(sed -n 's|^ExecStart=\(.*\)/bin/bnest_app start$|\1|p' "$unit")
# <deploy-root>/releases/<sha> -> <deploy-root>; the Linux release path has no bin/bnest_app
BNEST_DEPLOY_ROOT=$(dirname "$(dirname "$release")")
```

Check these before the first `release:run` on a Linux host:

- `lsof` must be installed, from the `lsof` package. The release tool reads the listening ports with it during
  preflight. Without it, preflight stops with `The active production port has no listener`, before any gate or cutover.
  On a host that lacks both tools, the run stops on `flock` first, because the capacity check, which calls the HIPPO
  wrapper, runs before the port check.
- `flock` must be installed, from the `util-linux` package. Every `./hippo run` takes HIPPO's install guard with `flock`
  on Linux, so without it each run stops with exit `125` before it starts anything. Check with `command -v flock`.
- The release's end-to-end gates and its routed proof launch Chromium through `@playwright/test`. `npm ci` does not
  download that browser, so install the pinned Chromium once per host, from the repository root:

  ```sh
  ./hippo run --class transactional --resource-tier standard --disk-path . -- \
    npm exec -- playwright install --with-deps chromium
  ```

  This is the command CI runs, under the same HIPPO wrapper. `--with-deps` also installs the browser's system libraries
  through the distribution's package manager, which needs root.

- `BNEST_RUNTIME_ROOT` must name an existing directory whose path ends in `/data/prod`. Any other root stops the app
  with `invalid runtime root: unsupported_root`. The value above comes from the blue unit, so check it there.
- `BNEST_DEPLOY_COOKIE_FILE` names the release cookie file, and the tool reads that file. Do not export `RELEASE_COOKIE`
  as a substitute: the tool does not read it, and the release gates remove it from their environment.
- Leave `BNEST_DEPLOY_WORKTREE` unset for `release:run`. The tool creates its own temporary worktree and sets this
  variable itself, so an exported value is overridden. A manual `release:build` needs it, and it must name a separate
  worktree, never the checkout the release tool runs from. Keep that checkout clean: `release:run` refuses any source
  that is not clean `origin/main`.
- Tailscale Serve must already route `BNEST_PRODUCTION_ORIGIN` to Caddy on port `4100` before `release:run`. Run
  `npm exec -- nx run -p bnest-app -t tailnet:up` once, and confirm it with `tailnet:status`. The routed proof opens a
  browser against `BNEST_PRODUCTION_ORIGIN` after promotion. Without the route, that proof fails, and the release rolls
  the route back.

Check the services with `systemctl`, and read the slot logs from files. Each unit appends its output to
`<deploy-root>/logs/`, so `blue.log`, `blue.error.log`, `green.log`, `green.error.log`, `caddy.log`, and
`caddy.error.log` are the record; the journal is not used for them:

```sh
systemctl --user is-active bnest-caddy.service bnest-app-blue.service bnest-app-green.service
systemctl --user show bnest-app-blue.service -p ActiveState -p NRestarts
tail -n 50 "$BNEST_DEPLOY_ROOT/logs/blue.error.log"
```

The slot and Caddy units restart on failure (`Restart=always`, after `RestartSec=5`), where launchd used `KeepAlive`.
They set `StartLimitIntervalSec=0`, so systemd's default start limit cannot leave a unit `failed` after a crash loop.
Each install runs `systemctl --user reset-failed` on its unit before it starts the unit, which clears a `failed` state
left by an earlier unit file. To clear one by hand, run `systemctl --user reset-failed <unit>`. The slot units keep the
same open-file limits as the macOS plists: 4096 soft and 8192 hard. The unit `PATH` begins with the directory of the
node that runs the release tool, so a slot finds the same `node` as the release does.

Both units set `WorkingDirectory` to `<deploy-root>`. That directory exists before either unit starts and is never
retired. Erlang writes `erl_crash.dump` to the working directory, so a crash dump lands under `<deploy-root>` and not in
the home directory. A release directory is not used for this: retirement removes old release directories, and systemd
cannot start a unit whose working directory is missing.

User units stop when the last login session of the user ends, unless lingering is enabled. Enable it once per host, as
the owner: `loginctl enable-linger "$USER"`.

A changed `PHX_HOST` for a revision that is already built needs no new gate run, because the served host is read when a
slot starts, not when the artifact is built. Changing the served origin therefore does not repeat the release gates.

## Recovery

Never stop Caddy to change its configuration. If candidate health, routing, or LiveView verification fails, leave the
previous backend running and have the human use `deploy:rollback` before diagnosis. Do not retry a failed candidate
until its health failure is understood.
