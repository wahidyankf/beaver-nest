# Beaver Nest

Beaver Nest is a private, always-available family application and a focused constituent project of
[Open Sharia Enterprise (OSE Public)](https://github.com/wahidyankf/ose-public), the broader initiative for trustworthy,
Sharia-compliant products. This separate repository gives Beaver Nest a focused development boundary while keeping its
purpose and direction connected to OSE Public. The application uses Phoenix LiveView and Nx for rapid, safe iteration
with Codex, Claude Code, OpenCode, Command Code, Muse, or Pi under one
[repository coding-harness contract](docs/how-to-guides/coding-harnesses.md).

<p align="center">
  <img src="./apps/bnest-app/priv/static/images/beaver-nest-512.png" alt="Beaver Nest logo" width="220">
</p>

## Part of the `ose-projects` repositories

Beaver Nest is one of the eight repositories Open Sharia Enterprise is built and maintained in:

- **[`hippo`](https://github.com/wahidyankf/hippo)**
  - Visibility, license: Public, MIT
  - What it does: Host resource coordination
  - Relationship to Beaver Nest: Upstream consumption: pinned through `./hippo`
- **[`ose-public`](https://github.com/wahidyankf/ose-public)**
  - Visibility, license: Public, MIT
  - What it does: The OSE product platform and its research
  - Relationship to Beaver Nest: Knowledge sharing
- **[`ose-private`](https://github.com/wahidyankf/ose-private)**
  - Visibility, license: Private
  - What it does: Authorized operations
  - Relationship to Beaver Nest: None beyond navigation
- **[`rhino`](https://github.com/wahidyankf/rhino)**
  - Visibility, license: Public, MIT
  - What it does: Repository hygiene validation
  - Relationship to Beaver Nest: Upstream consumption: pinned through `./rhino`
- **[`beaver-nest`](https://github.com/wahidyankf/beaver-nest)**
  - Visibility, license: Public, MIT
  - What it does: This repository
  - Relationship to Beaver Nest: —
- **[`ose-rules`](https://github.com/wahidyankf/ose-rules)**
  - Visibility, license: Public, MIT
  - What it does: Portable governance, agent, and skill catalog
  - Relationship to Beaver Nest: Knowledge sharing: selected artifacts adopted by explicit copy
- **[`py-typekit`](https://github.com/wahidyankf/py-typekit)**
  - Visibility, license: Public, MIT
  - What it does: Typed functional primitives for Python
  - Relationship to Beaver Nest: None beyond navigation
- **[`ex-bdd`](https://github.com/wahidyankf/ex-bdd)**
  - Visibility, license: Public, MIT
  - What it does: Behaviour-driven development testing for Elixir
  - Relationship to Beaver Nest: Upstream consumption: `ex_bdd` Hex dependency in test only

That name is navigation, not coupling: it is not an organization, a parent repository, a parity group, or a shared
release. The eight are developed, versioned, and released independently — no shared version number, no shared release
cadence, and no monorepo. Beaver Nest consumes HIPPO and RHINO as checksum-pinned tools through the tracked `./hippo`
and `./rhino` bootstraps, and copies selected ose-rules artifacts only on explicit request; beyond that, nothing
propagates in either direction. Start in the repository that owns the work. See the
[vision](repo-governance/vision/README.md#ose-public-relationship) for what membership does and does not oblige.

## Status

Beaver Nest is in its first implementation stage.

- A Phoenix LiveView chat streams local Codex responses through the official SDK, discovers the models available to the
  local Codex installation, and can switch models without discarding the current thread.
- Isolated, non-routed local development can opt into hot reload.
- A persistent Tailscale Serve route reaches a stable loopback Caddy proxy, which promotes immutable Phoenix releases
  without a manual browser refresh. Bnest now has one-time family-account setup, persistent per-browser login,
  centralized chat/learning/theme records, and recoverable browser import.
- Centralized records move from flat files into a private local SQLite database through a headless, checksum-verified
  migration
  (`./hippo run --class transactional --resource-tier standard --disk-path . -- pnpm exec nx run -p bnest-app -t
  storage:migrate -- --activate`).
  The stable pointer remains configuration at `~/.config/bnest/storage.json`, production data defaults to
  `~/bnest/data/prod/bnest.sqlite3`, and verified legacy flat files are retired only after the routed service proves the
  relocated database generation.
- A persistent OTP scheduler stores daily claims, retries, and safe results in SQLite. The never-expiring production
  backup schedule verifies an independent `VACUUM INTO` snapshot before publishing an owned artifact/receipt pair to the
  ignored `data/backup/` default; admins manage its WIB time and private destination from **Admin settings → Schedules &
  backups**.
- A family chat room feature is built and tested end-to-end: an authenticated GraphQL schema and subscription, a
  GraphQL-driven room route (not a LiveView), an IndexedDB send outbox with reconnect/backoff, and Web Push delivery
  with a retry/retention job on a second scheduler handler. Inside that room a member can answer one earlier message by
  quoting it: the reply carries a bounded preview of the message it answers and renders a quote card that returns the
  reader to the original. Earlier releases gated the room and its replies behind two flags so a slot could ship the room
  reply-aware and stay reply-free; both flags are removed, and every release serves the room and its replies live from
  its first promotion.

## Run locally

Prerequisites:

- [mise](https://mise.jdx.dev), which installs the Node.js and pnpm versions that `.mise.toml` pins
- `curl` and `tar` on macOS or Linux for the pinned HIPPO bootstrap
- Codex authentication for the local account (`codex login`)
- Elixir and Erlang/OTP, including Mix
- .NET 10 SDK
- CMake, when a Phoenix dependency must compile from source
- Tailscale, when private HTTPS access from other tailnet devices is required

Install dependencies and start the development server:

```sh
mise install
pnpm install
pnpm start
```

Coding-harness agent adapters are generated on each machine and ignored by Git. `pnpm install`, a merge, a branch
checkout, and a harness session start generate them, and only warn when they cannot. By hand:
`./hippo run --class ephemeral --resource-tier standard --disk-path . -- ./rhino harness adapters generate`. To choose
your own models or declare machine facts, copy [repo-config.local.example.yml](repo-config.local.example.yml) or
[agent-context.local.example.yml](agent-context.local.example.yml) to its `*.local.yml` name; see
[the harness guide](docs/how-to-guides/coding-harnesses.md).

Open [http://localhost:4020](http://localhost:4020). Development leases `4020`–`4029`; production remains on
`4000`/`4001`, browser E2E on `4010`–`4019`, and Caddy on `4100`.

The stable development server enters **HIPPO** — **H**ost **I**nfrastructure **P**ressure & **P**rocess **O**rchestrator
— automatically. Inspect current host state with `./hippo status --json --disk-path .`, or monitor transitions with
`./hippo monitor --disk-path .`. Run compute-bearing Nx work through
`./hippo run --class ephemeral --resource-tier standard --disk-path . -- pnpm exec nx ...`. Independent work may
overlap only after HIPPO grants fixed CPU-and-memory allocations in FIFO order. Exit `124` means a limit stopped the
work, so wait and retry only that same command; exit `125` means HIPPO started nothing and retrying unchanged will not
help. The tracked bootstrap installs the checksum-pinned release from the public
[`hippo`](https://github.com/wahidyankf/hippo) repository before Node starts. HIPPO controls only its own child process
group and keeps bounded private evidence in the platform state directory.

To keep private HTTPS routing available independently from Phoenix, install Caddy once, then expose its stable loopback
endpoint through Tailscale without storing the machine-derived URL in the repository:

```sh
BNEST_DEPLOY_ROOT=/machine-local/path pnpm exec nx run -p bnest-app -t proxy:install
pnpm run tailnet:up
pnpm run tailnet:status
```

Use `pnpm exec nx run -p bnest-app -t release:run -- --revision <sha>` for a routine deterministic release, following
the [release how-to guide](docs/how-to-guides/releasing-bnest.md); do not stop Caddy or reconfigure Tailscale for normal
deploys. Caddy stays bound to loopback while accepting the Host header forwarded by Tailscale Serve. Run
`pnpm run tailnet:down` when private HTTPS access should be removed. The first `tailnet:up` may require tailnet approval
for HTTPS certificates; see the
[Caddy deployment workflow](repo-governance/workflows/maintenance/development-caddy-deployment.md).

An explicitly isolated `BNEST_STABLE=false` server may recompile normal Elixir and HEEx changes and run asset watchers.
The default stable server and configuration, dependency, or supervision changes follow the
[development-server restart workflow](repo-governance/workflows/maintenance/development-server-restart.md).

## Install on a phone or tablet

Open Beaver Nest through its private Tailscale HTTPS address, then use the browser's **Install app** command. In Chrome
and other Chromium browsers, this is usually in the browser menu; in Safari on iPhone or iPad, choose **Share → Add to
Home Screen**. The installed app opens in its own window and uses the Beaver Nest home-and-nest logo. It caches the
application shell for temporary connection loss, but a live Codex chat still needs connectivity to the home host.

The chat starts with `gpt-6.1-terra` at medium reasoning effort in a read-only sandbox. An administrator without the
`children` role may explicitly enable repository writes for the current connected chat; reload, reconnect, logout, and
**Clear chat** restore read-only mode. Any account containing `children` remains read-only even when it also has
`admin`, and parent-only accounts remain read-only. Admins can choose the latest Luna, Terra and Sol models
(`gpt-6-luna`, `gpt-6.1-terra`, `gpt-6.1-sol`) and any effort the chosen model supports, as reported by the local Codex
installation; Astra and older models are never offered. Parents choose between `gpt-6-luna` and `gpt-6.1-terra` at
medium effort, with no effort control. Children are fixed to `gpt-6-luna` at medium effort, with no model or effort
control (ADR 006). After one-time setup, approved family members log in with a username and password. Completed
conversations—and the prompt, thread ID, and partial transcript of an active turn—are stored in that user's server-owned
record and continue across tabs and browsers. After a compatible deployment reconnect, Bnest asks a retained thread to
continue an interrupted turn once without repeating shown text. **Clear chat** atomically saves an empty transcript and
starts a new thread. If a retained Codex thread cannot resume, Bnest preserves the transcript, reports the fallback, and
opens a fresh thread.

## Test

```sh
pnpm test
./hippo run --class ephemeral --resource-tier standard --disk-path . -- \
  pnpm exec nx run -p bnest-app -t test:integration
./hippo run --class ephemeral --resource-tier standard --disk-path . -- \
  pnpm exec nx run -p bnest-app -t test:behaviour:verify
./hippo run --class ephemeral --resource-tier standard --disk-path . -- \
  pnpm exec nx run -p bnest-app -t test:behaviour:coverage
pnpm exec nx run -p bnest-app-fe-e2e -t test:e2e -- --grep "An automatic LiveView reconnect preserves"
./hippo run --class ephemeral --resource-tier standard --disk-path . -- \
  pnpm exec nx run -p rhino-consumer -t test:integration
```

`pnpm test` runs the Phoenix unit suite through Nx. Executable unit and integration tests live in separate layer
directories; public-boundary E2E tests live in dedicated Nx apps. Bnest's unit, integration, and browser adapters
consume the same recursively discovered feature corpus; each project's `test:behaviour:verify` proves that the adapters
it owns bind that corpus completely, and `test:behaviour:coverage` statically checks the declared corpus with RHINO. Run
only affected end-to-end cases during development. At 06:00 and 18:00 WIB, scheduled GitHub Actions runs the back-end
E2E suite and each front-end browser project as separate jobs; integration runs on every pull request, and ExBdd's own
engine coverage runs in its own repository.

## Pinned retriever (`./retriever`)

`./retriever` is the checksum-pinned release of `retriever`, the sourcing CLI from
[super-agent](https://github.com/wahidyankf/super-agent). The plan agents use it to read and write Project Plans in
the project's Outline wiki, as the [Project Plan convention](repo-governance/conventions/project-plan.md)
describes. `retriever.lock` pins one version with two SHA-256 digests for each platform: one for the release archive and
one for the executable inside it. The wrapper refuses to run an unpinned or unverified binary, and checks the cached
executable against its digest on every run. It keeps the verified binary in a per-user cache outside the repository.

The wrapper is read-only by default. It sets `RETRIEVER_READ_ONLY=1` for the CLI, and it keeps its own allowlist of read
commands as a second layer. A write needs the wrapper's own first argument, `--allow-write`, and `--dry-run` plans a
change without sending it. Status 126 means the wrapper refused the command. Status 125 can come from the wrapper,
when it refused to run, or from the CLI itself, so read stderr: a line that starts with `[retriever]` marks a wrapper
refusal. Any other status is the CLI's own.

Set `OUTLINE_URL` and `OUTLINE_API_KEY` in the process environment. `OUTLINE_URL` may instead be the one
`OUTLINE_URL=` line of the repository-root `.env.local` file, which Git ignores; it must be a bare `https` host with no
path. No host or key is ever committed. `./retriever --version` and `./retriever describe` need neither. To list the
collections, run:

```sh
./retriever -o json outline collections list
```

The wrapper test runs offline, with no endpoint and no key: `bash scripts/retriever-wrapper.test.sh`.

## Repository layout

```text
apps/bnest-app/  Phoenix LiveView application
apps/bnest-app-be-e2e/  Playwright E2E proving backend boundary behaviour (no reverse proxy)
apps/bnest-app-fe-e2e/  Playwright E2E proving frontend/PWA behaviour (full Caddy rollout)
apps/rhino-consumer/  Nx targets composing the pinned RHINO documentation gate
specs/apps/  Canonical application architecture and behaviour specifications
data/        Ignored legacy production sources and isolated flat-file test fixtures
docs/        Diátaxis-organized, non-rule documentation
generated-reports/ Ignored user-requested, non-authoritative audits and reports
local-tmp/    Ignored disposable development and agent scratch work
```

## Privacy and availability

The app is intended for private access by family devices on a Tailscale network. The development endpoint remains bound
to loopback, and the independently managed Tailscale Serve proxy provides private HTTPS access without exposing Phoenix
directly to the LAN or public internet.

Never commit user data, documents, database files, credentials, Tailscale auth keys, or backups. The `data/` directory
is intentionally ignored except for its directory placeholders. `data/backup/` may contain only Bnest-owned verified
production SQLite pairs and is synchronized by the host's Dropbox client without becoming authoritative storage; its
ownership, retention, and validation rules follow the
[runtime flat-file-data convention](repo-governance/conventions/runtime-flat-file-data.md).

For the current architecture, see the [Bnest specifications](specs/apps/bnest/README.md), split by backend and frontend
C4 model. Proposed future changes that the owner asks to plan formally belong in a Project Plan in the
oseplatform wiki, per the [Project Plan convention](repo-governance/conventions/project-plan.md).

## Development checks

Husky runs `format-staged` and the `tracked-paths` guard before each commit. oxfmt rewrites supported staged files.
Commitlint requires Conventional Commit messages, for example:

```text
feat(app): add household dashboard
```

Before a push, Husky runs the deterministic leak scan over the pushed range. Every check, test, and document gate runs
at pull-request; see the [gate inventory](repo-governance/development/quality/gate-inventory.md). The end-to-end harness
keeps browser tests out of `test:quick`; developers run affected browser cases, while GitHub Actions runs the scheduled
integration and full E2E suites twice daily.

## Contributing

External contributions are currently closed while the product stabilizes. Forks remain welcome under the MIT license.

## License

Copyright © 2026 wahidyankf. Beaver Nest is available under the [MIT License](LICENSE).
