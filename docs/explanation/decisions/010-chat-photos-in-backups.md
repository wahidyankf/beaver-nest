# 010. Chat Photos In Backups

Status: Accepted (2026-11-29). The code and tests are on the feature branch and are not yet released.

Supersedes Decision 7 of [009](009-codex-image-attachments.md), "Photos are not in backups", and its negative
consequence "Photos are not backed up". The rest of 009 stands.

## Context

- The daily backup copies only the SQLite database (`VACUUM INTO`). A visitor's chat photos live beside that database,
  in `<sqlite-data-directory>/codex-attachments/`. A restore therefore lost them: each photo showed "Photo no longer
  available".
- ADR 009 deferred this to a design of its own for size, retention and privacy. This record is that design.
- A backup stays one artifact and one receipt per run. Photos are stored as files, not rows, so no table and no
  migration are needed.

## Decision

1. **A photo folder per backup.** Each run writes
   `<destination>/bnest-prod-<timestamp>-<run>.attachments/<owner-hash>/<id>.<extension>`, where `<owner-hash>` is the
   lowercase SHA-256 of the owner's id. The folder is staged after `VACUUM INTO` and before `prove`, flushed, and
   promoted before the artifact. Folders are owner-only (0700) and files are 0600 when they are written.
2. **Hard links where possible, and what they share.** A photo that the newest owned backup holds is hard-linked. A
   link that fails for any reason is a copy from the live folder, and both give the same bytes. Hard links share one
   inode. A photo's bytes are therefore one object across every backup that links it: bit rot, or a bad mode, in that
   object reaches every later backup that links it. N backups do not give N copies of a photo, unlike the database.
   The restore drill reads photo metadata only (names, file types, sizes and counts), never photo bytes, so it does not
   detect bit rot in a photo. Modes are a write-time property only: the drill does not check them.
3. **Photo failures never fail the database backup.** A photo step that cannot finish (a copy, a link, a flush or a
   measurement that fails, or a photo step past its own timeout) removes its partial folder and records the photos as
   incomplete. The run still promotes the database artifact and writes a receipt with the flag
   `attachmentsIncomplete`, whose closed reason is `io_failed` or `timeout`. The photo step has its own `timeout_ms`, so
   a run can take up to about twice the timeout: the database copy, then the photo step. A database shortfall still
   refuses the run before anything is written. A photo shortfall marks the photos incomplete with `io_failed`. The
   scheduled task logs one warning that names the reason and nothing else: no path, identifier or owner hash. The next
   run stages the photos again, and links from the newest owned backup that actually holds a photo folder.
4. **Receipts.** A receipt has exactly one of three shapes. Both `attachmentFiles` and `attachmentBytes`: every photo
   was copied, and the counts must match a photo folder as written. `attachmentsIncomplete` alone: the photos were not
   copied, and the reason is `io_failed` or `timeout`. Neither: a backup written before photos were backed up, which is
   valid as before. The receipt's `schemaVersion` stays 1.
5. **Retention.** A dropped backup's photo folder is removed with its artifact. A photo that a retained backup
   hard-links keeps its bytes, so removing one link never harms another backup. The orphan sweep removes a final
   photo folder only when neither its sibling artifact nor its sibling receipt exists, and a partial photo folder only
   when it does not belong to the in-flight run. A folder with a sibling artifact or receipt is never swept, even when
   that backup is not owned now (for example, when its marker is unreadable). Retention treats an incomplete backup
   like any other.
6. **Restore.** The drill reads the photo folder in place and never copies it into its temporary root. It prints one
   photo line: `Photos readable: N (B bytes)`, `Photos: none in this backup` for a legacy backup, or
   `Photos: incomplete in this backup (<reason>)` for a backup whose photos were not copied. The incomplete line exits
   `0`. The database restores whole, and exiting `1` would hide a sound database. The line makes the missing photos
   loud. A photo folder that is not as written exits `1` with `Restore drill: the backup photos could not be read.`
   before the database is opened. That covers a symbolic link anywhere in the folder, a directory or a named pipe where
   a photo should be, a file that is not a photo, counts that disagree with the receipt, and a folder that is absent
   while the receipt counts photos. Modes are not a cause.
7. **Capacity.** The database must fit, or the run is refused. Photos are budgeted after it, and only the photos that
   the newest owned folder does not already hold count, because those are hard-linked for free. A photo shortfall, or
   photos that cannot be measured, marks the photos incomplete. It never refuses the database backup.
8. **Privacy.** Photo names, owners and paths never appear in the drill's output. The output gives counts and sizes
   only. Owners are synthetic `test-user-` identities in every test.
9. **Specifications and tests.** Gherkin Rule "A backup holds the chat photos its snapshot references" in
   `specs/apps/bnest/app-be/behaviours/scheduled_backups.feature`. Bindings run in the unit and integration behaviour
   drivers. The drill's refusal rows are the filesystem shapes that exist as file names. A name that holds a path
   separator cannot exist as a file name on Linux, so it cannot be a row. Those names are refused by the domain's name
   checks, which the domain unit tests cover. The in-memory archive double and the file adapter both pass one shared
   contract.

## Consequences

### Negative

- A backup grows by the size of its photos. A photo that is not hard-linked (a copy across filesystems, or the first
  backup) takes its own space.
- A run can end with incomplete photos. The database backup is whole, but its photos are not in it until a later run
  copies them. Look for the warning in the log, and for the `Photos: incomplete` line in the drill.
- Hard links share one inode, so one damaged photo object damages every backup that links it, as decision 2 says.
- Only files are flushed. Erlang cannot open a directory for a flush on Linux (`:eisdir`), so the folder entries are
  not flushed. Each photo's contents are.
- The capacity check leaves out the photos the previous folder holds. If that folder is on another filesystem, the
  link falls back to a copy that the check did not count. The 256 MiB reserve covers small differences.
- A damaged photo folder makes the drill exit `1`, even when the database is sound. The owner can then recover the
  intact photos by hand, with Bnest stopped:

  ```sh
  cp -a --no-clobber \
    "<backup folder>/<artifact name without .sqlite3>.attachments/." \
    "<sqlite-data-directory>/codex-attachments/"
  ```

- Downgrade: older code rejects a receipt that carries `attachmentFiles`, `attachmentBytes` or `attachmentsIncomplete`,
  because its receipt shape is closed. Its retention then stops pruning those backups, so they accumulate until the
  newer code runs again.
- ADR 009 Decision 8 still applies: photos are stored as the browser sends them, so location metadata is kept. That open
  point is not changed here.

### Positive

- A restored chat shows its photos again, from the same backup as its text.
- A backup taken before this change restores as before, with no photos, and the drill says so.
- A photo that cannot be copied no longer stops the database backup. The database is always backed up.
