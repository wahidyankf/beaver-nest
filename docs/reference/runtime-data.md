# Runtime Data

Bnest keeps small, private runtime data below `data/` as flat files, and its authoritative records in SQLite on the
serving machine. These rules bind every application, tool, and agent that reads or writes that data.

## Layout

- `data/prod/` holds old production migration sources until they are retired with proof.
- `data/test/runs/<run-id>/` is the flat-file root of one test run. It pairs with `~/bnest/data/test/runs/<run-id>/` for
  SQLite and is never shared between runs. Each test instance lives under `instances/<instance-id>/`, as
  [testing](testing.md#test-instance-layout) defines.
- `data/backup/` is the only production backup destination inside the repository. Bnest creates only its marker and
  verified SQLite artifact and receipt pairs there. File sync of this ignored directory is not authoritative storage or
  disaster recovery.
- `<sqlite-data-directory>/codex-attachments/` sits beside the SQLite database, not under `data/`. It holds the photos a
  visitor attached to Codex chat messages. Each owner has one directory named by the SHA-256 of the owner's id, so an id
  never becomes a path. Each photo is `<random-id>.<extension>`, written atomically with mode 0600 (directories 0700).
- Each root holds `general/` for shared data, `apps/<app-name>/` for application data, `users/<user-id>/` for one user's
  records, and `system/` for operational state.
- `data/{general,apps,users,system}/` at the top level are old migration sources. Do not create records there, and do
  not
  delete them without an explicit archive plan.

## File Rules

- Git ignores all runtime data; only approved directory placeholders may be tracked.
- A backup destination inside the repository must resolve exactly to `data/backup/` and pass `git check-ignore`. Reject
  every other repository path, symbolic-link path, live-database overlap, and private-configuration overlap. A
  destination outside the repository stays in private, machine-local configuration.
- Delete only artifacts whose strict receipt and destination marker prove that Bnest owns them. Keep the newest verified
  pair for each of the latest seven WIB dates, preserve unknown files and earlier destinations, and never back up
  credentials, retired flat files, WAL or SHM files, browser storage, or Codex state.
- Chat photos are backed up beside each artifact, in `<artifact>.attachments/<owner-hash>/`. A photo the newest owned
  backup already holds is hard-linked; any other is copied. Retention removes a dropped backup's folder. The orphan
  sweep
  removes a final photo folder only when neither its artifact nor its receipt exists, and a partial folder only when it
  does not belong to the running backup. Deleting a conversation or clearing a chat removes its photos; a backup keeps
  its copy until retention drops it.
- Configure each process with one resolved storage profile before it starts. Production SQLite defaults to
  `~/bnest/data/prod/`. A test never falls back to production: stop before any change when its root, marker, or run
  identity cannot be proved.
- Never read production data; hand a person the query. A production store is never a test root or a fixture source.
- Keep each activity in its own subdirectory, for example `<runtime-root>/users/<user-id>/sifat-allah/progress.json`.
- Persist UTF-8 JSON with an explicit schema version, validate it on read, and replace it atomically. Chat photos are
  binary: validate them by their bytes, write them under a temporary name, and rename them into place.
- Never derive a file path from browser or other external input.

Retire a production flat file only when the authoritative SQLite migration evidence accepts every source checksum and
the
routed service proves the expected database generation.
