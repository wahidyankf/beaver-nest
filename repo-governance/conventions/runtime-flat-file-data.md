# Runtime Flat-File Data

Use local flat files only for small, private runtime data below `data/`. This convention applies to every application,
tool, and agent that reads or writes that directory.

## Layout

- `data/prod/` contains legacy production migration sources until verified retirement; new authoritative production
  records live in machine-local SQLite storage.
- `data/test/runs/<run-id>/` is the flat-file fixture root for one test run. It pairs with
  `~/bnest/data/test/runs/<run-id>/` for SQLite and must never be shared between runs. The run root holds no data; each
  test instance lives under its `instances/<instance-id>/` directory, as the
  [test instance layout](../development/test-identities/001-test-instances.md) defines.
- `data/backup/` is the sole repository-contained production backup destination. Bnest may create only its marker and
  verified SQLite artifact/receipt pairs there; Dropbox may synchronize the ignored directory, but synchronization is
  not authoritative storage or complete disaster recovery.
- `<sqlite-data-directory>/codex-attachments/` sits beside the SQLite database, not under `data/`. It holds the photos
  a visitor attached to Codex chat messages. Each owner has one directory named by the SHA-256 of the owner's id, so an
  owner id never becomes a path, and this is the one owner directory that is not under `users/<user-id>/`. Each photo is
  `<random-id>.<extension>`, written atomically with mode 0600 (directories 0700). A test run's database root holds its
  own photos.
- Each root contains `general/` for repository-wide shared data, `apps/<app-name>/` for application-owned shared data,
  `users/<user-id>/` for one user's records, and `system/` for operational state.
- Root-level `data/{general,apps,users,system}/` paths are legacy migration sources only. Do not create new records
  there or delete them without an explicit archival plan.

## File Rules

- Keep all runtime data ignored by Git; only approved directory placeholders may be tracked.
- A backup destination inside the repository must resolve exactly to `data/backup/` and pass `git check-ignore`; reject
  every other repository path, symbolic-link path, live-database overlap, and private-config overlap. Outside-repository
  overrides remain private machine-local configuration.
- Delete only artifacts whose strict receipt and destination marker prove Bnest ownership. Keep one newest verified pair
  for each of the latest seven WIB calendar dates, preserve unknown files and previous destinations, and never back up
  credentials, retired flat files, WAL/SHM files, browser storage, or Codex state.
- Codex chat photos are backed up beside each artifact, in `<artifact>.attachments/<owner-hash>/`. A photo the newest
  owned backup already holds is hard-linked, and any other is copied. Retention removes a dropped backup's folder. The
  orphan sweep removes a final photo folder only when neither its sibling artifact nor its sibling receipt exists, and
  a partial folder only when it does not belong to the in-flight run; a folder with a sibling is never swept.
  Photos are removed when their conversation is deleted or the chat is cleared; a backup keeps its copy until retention
  drops it.
- Configure each process with one resolved storage profile before it starts. Production SQLite defaults to
  `~/bnest/data/prod/`; filesystem tests must resolve a unique paired run below both test parents. Each
  database-touching test then uses its own instance below that run, and removes it when the test ends.
- Never let a test fall back to production. Abort before mutation when its root, marker, or run identity cannot be
  proven.
- An agent never reads `data/prod/` or any other production store; see
  [production data access](production-data-access.md). A human-run schema audit follows the
  [test-identity standard](../development/test-identities.md); it is not a test root and cannot supply fixtures or
  expose values.
- Keep each activity in its own subdirectory, for example `<runtime-root>/users/<user-id>/sifat-allah/progress.json`.
- Codex chat photos are binary files, not JSON. They are validated by their bytes, written through a temporary name
  and renamed into place, and never parsed as JSON. Each photo id is random hex and is checked before any path is built.
- Persist UTF-8 JSON with an explicit schema version, validate it when reading, and use atomic replacement when writing.
- Never derive a file path directly from browser or other external input.

Production flat files are migration sources, not an ongoing rollback mirror. Retire them only when every source checksum
is accepted by the authoritative SQLite migration evidence and the routed service proves the expected database
generation. Flat-file test fixtures remain supported where they exercise migration behaviour.
