# Beaver Nest: agent instructions

Beaver Nest is a private family application: Phoenix LiveView, built with Nx. See [README.md](README.md). It serves a
household over Tailscale.

The owner's command center holds the release, restart, proxy, and restore runbooks.

Write clear, simple, and natural English.

## Build and Test Commands

mise installs the pinned Node.js and pnpm. The app also needs Erlang, Elixir, and Codex.

```sh
pnpm install --frozen-lockfile   # tooling and Git hooks
pnpm start                       # development server, ports 4020-4029
pnpm test                        # Phoenix unit suite
```

Run other compute under one HIPPO boundary:

```sh
./hippo run --class ephemeral --resource-tier standard --disk-path . -- pnpm exec nx run -p bnest-web -t test:quick
./hippo run --class ephemeral --resource-tier standard --disk-path . -- \
  ./rhino gate run --surface pull-request --base "$(git merge-base origin/main HEAD)" --head HEAD
```

Never wrap a package script that already runs `./hippo`. Exit `124` means a limit stopped the work: wait and retry.
Exit `125` means HIPPO started nothing: read the reason first. Never bypass the guard.
See [resource-aware development](docs/reference/resource-aware-development.md).

`repo-config.yml` is the one gate registry. When a gate changes, align the `--entry` lists in `.github/workflows/`.

## Production Safety

- Production is live and always on. Change it only by the release procedure run from the command center.
- Keep the previous backend until the replacement passes its checks.
- The routed origin allows no failed request, p95 at most 500 ms, and every sample at most 2 s. Take 12 samples before
  and after a change that can affect it. If a check fails, stop other work and route back to the last healthy backend.
- A commit or push releases nothing. A release needs the owner's authorization.
- A compatible release never needs a manual refresh. Keep drain, reconnect, and revision proof.
- Never connect to production data, even read-only. Hand a person the query. Tests use isolated roots and `test-user-`
  identities.
- Never commit, print, or copy a secret or runtime data.
- Never delete or clean `data/` in any checkout.
- Never edit dependencies or configuration under the only server that reloads code.
- Stop servers, watchers, and proxies that you started.

## Data

- Every new table has six audit columns: `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`, and
  `deleted_by`. An actor is `user:<user-id>` or `system:<component>`, never a name or a private value. The two
  `deleted_` columns are set together. Reads skip deleted rows, and a unique value that can be soft-deleted uses a
  partial index.
- Exempt are append-only logs, projections rebuilt from such a log, and, except for `updated_at`, cursor tables. The
  migration states the exemption.
- A migration never runs implicitly when a slot starts.
- Backups keep seven verified WIB dates. Delete only artifacts whose receipt and marker prove that Bnest owns them.
- [Runtime data](docs/reference/runtime-data.md) fixes where data lives.

## Public Repository Safety

This repository is public and MIT licensed. Never commit or publish credentials, host names, user names, device names,
machine paths, private network names or addresses, or logs and screenshots that hold them. The one private repository
that may be named, with its URL, is `ose-private`. Use obviously synthetic
values. Before every commit, read the staged changes and the message. If something private reached history, do not
repeat it; report it and rotate any credential.

Never open `.env*` files (except `.env.example`), files under `secrets/` or `credentials/`, private keys, or
`*.local.yml` files. A person runs every secret step and enters values at a hidden prompt.

The Muse and Pi bindings in `.muse/` and `.pi/` refuse protected paths and unguarded compute, through
`scripts/muse-pi-guard/`. Keep their tests green.

## Specifications and Testing

- `specs/` is canonical. Write behaviour there first: Gherkin, then bindings, then a failing test, then code, then a
  smoke check. No placeholder or empty step. A unit test is mandatory; another exemption names the concrete boundary.
- Never lower a coverage floor, skip a check, or add a lint exclusion without its reason.
- Each database test uses its own test instance.
- Keep end-to-end tests outside `test:quick`; run the affected cases at exact origins. Check UI changes by hand at exact
  viewports, and check changed HTTP or GraphQL operations with `curl`.
- Comment non-obvious shell safety rules. Build the smallest change that meets the need.

## Documents

READMEs, `docs/`, and `specs/` never contradict each other. Keep Markdown within 120 columns and
links resolving. Draw Mermaid diagrams top to bottom with `accTitle` and `accDescr`.

## Delivery

- Commit or push only when the owner asked or an approved plan says so.
- Every change starts in a task worktree at `worktrees/<task>`, from a fetched `origin/main`. Run
  `pnpm install --frozen-lockfile` there first, so its hooks are active. Keep history linear.
- Commit thematically with Conventional Commits. Never use `--no-verify`; fix the cause.
- Never force push, reset, or delete an unlanded branch or a stash without the owner's approval for that command.
- Open one pull request per delivery, as a draft, saying what changed, why, and how it was proved.
- Before every push and merge, the command center runs a leak review of the exact head. A review of an older head does
  not count.
- Poll GitHub at most every three minutes.
- Report a HIPPO or RHINO defect to the owner; do not work around it.

### Merge

Every merge needs all of these:

- The `Quality gate` check is green on the current head.
- The branch is up to date with `main`, and every review conversation is resolved.
- The leak review of that head passed. Only the code owner's account merges without the code owner's approval.
- An agent merges only a pull request that has been ready for review for at least 30 minutes. Only the owner waives
  this, for one named pull request.

Squash with `--match-head-commit <head>`. Then remove the worktree and the branch.

**Pipeline outage:** a run that is missing, cancelled, or failing because the CI service itself is down is not a pass.
Check the service status, record what you saw, wait, and rerun; never bypass the required check.
A failure that persists across unrelated changes is a defect to fix, not an outage.
