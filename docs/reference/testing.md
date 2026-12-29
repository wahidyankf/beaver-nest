# Testing

Behaviour starts as Gherkin under [`specs/`](../../specs/apps/bnest/README.md). This page holds the isolation rules that
every automated and manual test follows.

## Production Is Never a Test Subject

No test may read, write, sign in to, migrate, back up, lock, or take fixtures from a production user or production data.
Every test uses synthetic identities and payloads inside validated per-run roots. If isolation cannot be proved before
the subject starts, stop.

## Identity and Isolation

- Start every test user name with `test-user-`, then add the suite and a unique run id, for example
  `test-user-auth-<run-id>`.
- Give each run a flat-file root at `data/test/runs/<run-id>/`, a SQLite root at `~/bnest/data/test/runs/<run-id>/`, and
  its own browser profile. Both roots carry the same run marker. Stop if a root is outside its exact parent, resolves
  under a production root, has another marker, or is shared.
- Start the application with both isolated roots before account setup. Synthetic accounts never appear in production.
- Store only synthetic payloads. Never copy live chat, learning, preference, credential, cookie, or session values.
- Give parallel projects and workers their own synthetic identities. No test asserts a shared value that another worker
  can change.

## Test Instances

Every test that touches a database gets one new, empty SQLite database that it creates, migrates, seeds, uses alone, and
deletes. An integration test or an ExBdd scenario gets one instance; an end-to-end scenario gets one per Playwright
project. Never share a database, copy a snapshot, or reset rows with `DELETE FROM`. Migrate through the production entry
points, and seed through the test API or production facades, never by writing SQL or files.

## Test Instance Layout

```text
data/test/runs/<run>/                                    run flat root (marker), no data
data/test/runs/<run>/instances/<inst>/                   flat instance root, flat_primary phase only (marker)
~/bnest/data/test/runs/<run>/                            run SQLite root (marker), no data
~/bnest/data/test/runs/<run>/instances/<inst>/           instance root (marker)
~/bnest/data/test/runs/<run>/instances/<inst>/db/        test database
~/bnest/data/test/runs/<run>/instances/<inst>/backup-repository/  Git repository for backup tests
```

- A run root holds no users, account files, or databases. A backup repository lives beside `db/`, never inside it.
- The instance marker carries `schemaVersion: 1`, `recordType: "bnest-test-instance"`, `runId`, `instanceId`,
  `owner: "bnest-test-harness"`, and `createdAt`, written before the database file exists.
- A flat instance root also holds `.bnest-test-run.json`, because application start validates a test root by that file.

## Test-Only Control

Test control endpoints exist only in test builds. Each is compiled out of production, accepts only loopback peers
without
forwarding headers, and requires the run's `x-bnest-testing` secret, compared in constant time and refused when unset or
shorter than 32 bytes. The runner makes the secret per run, never logs or writes it, and never gives it to a browser.

## Cleanup

Remove only the exact validated pair of run roots, after browsers and servers stop. Never delete by prefix, glob, or age
alone.

| When                        | Who and what                                                                       |
| --------------------------- | ---------------------------------------------------------------------------------- |
| After each integration test | ExUnit `on_exit` drops the instance                                                |
| After each E2E scenario     | the `After` hook closes browser contexts, then deletes the instance                |
| End of an integration run   | `after_suite` fails the run on a leftover instance, then removes the run's roots   |
| End of an E2E run           | `globalTeardown` and `run-e2e.mts` `finally` fail on leftovers, then remove roots  |
| After a crash               | `cleanupStaleTestData()` removes marked runs older than 24 hours with a dead owner |

The same sweep removes the unmarked legacy `~/bnest/data/test/{family-chat,backup-config,backup-repository}`
directories when older than 24 hours. A failed teardown fails the test, reports the retained synthetic path, and deletes
nothing else.
