# Production Data Access

An agent never connects to, queries, inspects, or changes a production database or other production data store
directly. This holds for a direct connection, a client CLI, an ORM, a migration tool, a script, a pipeline step, and an
MCP or database tool. It holds for a read-only query too.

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
- Local development databases, test instances under [test identities](../development/test-identities.md), and
  ephemeral databases the agent creates for its own task are not production.
- A result the human pastes back is evidence like any other. Follow
  [public repository data safety](public-repository-data-safety.md) before it enters the repository.

There is no exemption for a debug session, an urgent fix, or a query that looks harmless.

## What This Rule Does Not Cover

The rule is about direct access to a production database or data store. It does not change how an agent runs the
documented release and deployment tooling. A release the user has authorized under
[release authorization](release-authorization.md), including its `release:migrate` and `release:converge` steps,
health, readiness, and revision probes, continuity baselines, and `proxy:status` stay agent-runnable under the release
guide and the deployment workflows. They are the tooling's own mechanics, not an agent query or inspection of the data
store.

## Observations

- **Followed:** the transcript shows query or command text handed to the human and no connection to a production store.
- **Violated:** any agent-run command or tool call that opens a connection to a production store, including one that
  only reads.

## Enforcement

Unenforced by decision: no mechanical check can recognise every way to reach a production store. Review judges it from
the transcript.
