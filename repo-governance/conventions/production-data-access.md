# Production Data Access

An agent never connects to, queries, or changes a production database or other production data store. This holds for a
direct connection, a client CLI, an ORM, a migration tool, a script, a pipeline step, and an MCP or database tool. It
holds for a read-only query too.

The reason: a production change cannot be undone, and even a read can expose private household data. A human who reviews
the text first is the only safeguard that does not depend on the agent being right.

## What an Agent May Do

For production, the only permitted output is the query or command text, plus one line that says what it does and what
result to paste back. A human reviews the text and runs it manually.

```text
Query: <the exact query or command text>
What it does: counts the rows in one table. Paste back only the number.
```

## Scope

- Production stores are the SQLite database under `~/bnest/data/prod/` and the legacy flat files under `data/prod/`.
  A copy or snapshot of production data is production data.
- The production service is a production data store in this sense. The production origin (`BNEST_PRODUCTION_ORIGIN`)
  and the production slots and Caddy on loopback ports `4000`, `4001`, and `4100` reach the production store.
- Local development databases, test instances under [test identities](../development/test-identities.md), and
  ephemeral databases the agent creates for its own task are not production.
- A result the human pastes back is evidence like any other. Follow
  [public repository data safety](public-repository-data-safety.md) before it enters the repository.

There is no exemption for a debug session, an urgent fix, or a query that looks harmless.

## Production Probes

An agent never sends a request to the production service. A request there is production access even when it only
reads. This covers a health or readiness probe such as `/health/ready`, which reports SQLite readiness, a routed
revision probe, `proxy:status`, a continuity baseline or sample, and any other request that reads or writes production
data. The agent hands the human the exact request or command, with the one line that
[What an Agent May Do](#what-an-agent-may-do) describes. The human runs it and pastes the result back.

```text
Command: curl -fsS "$BNEST_PRODUCTION_ORIGIN/health/ready"
What it does: asks production whether it is ready and which revision it serves. Paste back the one JSON line.
```

A probe of a local, test, or other non-production endpoint stays agent-runnable.

## Production Release

An agent never runs a production release. A user's authorization of a revision does not change this: the human runs the
release, and no exception follows from the authorization.

The release tool writes to the production store itself. Against the production runtime root, `tools/deployment.mjs`
runs the new artifact's `bin/bnest_app eval` twice. `release:migrate` applies the pending SQLite migrations under the
storage lock and verifies them. `release:converge` runs the one-time schedule convergence after the previous slot
drains. `deploy:prepare` starts the new slot on the production runtime root. `release:run` runs all of these.

So an agent does not run `release:run`, any of those steps alone, or the `deploy:promote`, `deploy:rollback`, and
`deploy:retire` steps that move production traffic. It prepares everything short of production: the gates, the build
proof, and dry runs that touch no production store, such as `release:test`. Then it hands the human the exact commands
of the whole documented release sequence, baseline and routed checks included, each with the one-line explanation that
[What an Agent May Do](#what-an-agent-may-do) describes. When the user has approved the revision, as
[release authorization](release-authorization.md) describes, the human runs them.

```text
Command: the release command from the release guide, with the approved revision
What it does: runs the gates, then migrates, promotes, and verifies the revision. Paste back the one JSON result line.
```

## Observations

- **Followed:** the transcript shows query or command text handed to the human and no connection to a production store.
  For a release, it shows the release commands handed over and not run. For a probe, it shows the request handed over
  and not sent.
- **Violated:** any agent-run command or tool call that opens a connection to a production store, including one that
  only reads, any agent-run request to the production service, and any agent-run production release step.

## Enforcement

Unenforced by decision: no mechanical check can recognise every way to reach a production store. Review judges it from
the transcript.
