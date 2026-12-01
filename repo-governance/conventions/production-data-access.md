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
- Local development databases, test instances under [test identities](../development/test-identities.md), and
  ephemeral databases the agent creates for its own task are not production.
- A result the human pastes back is evidence like any other. Follow
  [public repository data safety](public-repository-data-safety.md) before it enters the repository.

There is no exemption for a debug session, an urgent fix, or a query that looks harmless.

## Release Authorization

A user's explicit authorization to release a revision, under [release authorization](release-authorization.md), covers
deploying that revision through the documented `release:run` sequence and nothing else.

That sequence does touch the production store, and the release tool does it, not only the deployed app. Against the
production runtime root, `tools/deployment.mjs` runs the new artifact's `bin/bnest_app eval` twice. `release:migrate`
applies the pending SQLite migrations under the storage lock and verifies them. `release:converge` runs the one-time
schedule convergence after the previous slot drains. Both write to production data. They are the single bounded
consequence of the user's explicit release authorization, and no wider exception follows from it.

A release authorization never lets an agent query, inspect, back up, or change production data by any other route. Hand
any production data check around a release to the human as query text, with the one-line explanation that
[What an Agent May Do](#what-an-agent-may-do) describes.

## Observations

- **Followed:** the transcript shows query or command text handed to the human and no connection to a production store.
- **Violated:** any agent-run command or tool call that opens a connection to a production store, including one that
  only reads.
  The two release-tool steps above, inside an authorized `release:run`, are the only exception.

## Enforcement

Unenforced by decision: no mechanical check can recognise every way to reach a production store. Review judges it from
the transcript.
