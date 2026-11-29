# 009. Codex Image Attachments In The Codex Chat

Date: 2026-11-28

Status: Accepted (2026-11-28). Decision 7 and its negative consequence are superseded by
[010](010-chat-photos-in-backups.md) (2026-11-29). The owner approved the plan. The code and tests are on the feature
branch and are not yet released.

Extends [002](002-codex-chat-markdown-and-images.md) (the image rules and the signed-in route shape) and
[007](007-codex-generated-images-inline.md) (the same response rules: sniffed bytes, `private` caching, `sandbox`
policy, one identical empty `404`). It changes no key or Clear chat rule from
[005](005-chat-input-keys-clear-confirmation-and-one-light-theme.md). Family Chat stays text only.

## Context

Until now the Codex chat (`/chat`) sent only text. Visitors want to send a photo from the photo library or the camera,
so that Codex can read it with the message. Four facts shaped the design. They were checked in the code on 2026-11-28:

- The chat is one `chat` record in SQLite, saved as a whole. Deleting a conversation or clearing the chat only rewrote
  that record. Nothing removed files.
- The release procedure blocks a release whose migration set is not empty, until an approved expand, migrate and verify
  adapter exists (`development-caddy-deployment.md`). A new table would need that adapter.
- The SQLite backup copies only the database file (`VACUUM INTO`, `Adapters.SqliteDatabaseSnapshot`).
- The Codex SDK accepts a photo as a local image input, given by absolute path. The repository image rules already sniff
  PNG, JPEG, GIF and WebP by their bytes (`RepositoryImage.signature/1`).

## Decision 1. Limits and accepted types

- A message carries at most **4 photos**. Each photo is at most **5 MiB** (5,242,880 bytes).
- Only **PNG, JPEG, GIF and WebP** are accepted. The server decides by the bytes. The client's file name and MIME type
  are never used. The stored file extension comes from the sniffed type (`png`, `jpg`, `gif`, `webp`).
- The visitor sees one of these messages when a file is refused: "Only PNG, JPEG, GIF or WebP photos can be attached.",
  "Each photo must be 5 MiB or smaller.", "You can attach up to 4 photos.", "This file is empty." or "The photo could
  not be saved. Try again."
- A message needs text or at least one photo. A photo alone can be sent.
- The browser's `accept` list and `max_file_size` help the visitor. They are not the check; the server is.
- An iPhone HEIC file is refused unless the browser converts it to JPEG first.

## Decision 2. One hidden input for the library and the camera

- The Attach button opens a small menu with **Photo library** and **Camera**. Both choices use one hidden file input, so
  there is one upload path and one set of rules.
- The camera choice sets `capture="environment"` on that input. The library choice removes the attribute. The menu then
  clicks the input.
- `chat_attach.js` owns the menu: a tap outside closes it, and Escape closes it and returns focus to the Attach button.
  The arrow keys move between the two choices and wrap at the ends, Home and End go to the first and last choice, and
  Tab closes the menu. A chosen source returns focus to the Attach button. `keepAttachState` keeps an open menu across
  LiveView patches.
- The Attach row is not shown in the legacy browser-storage mode (a migration-mode visitor with no saved chat record),
  or when no model is available.

## Decision 3. Validation by bytes, on the server

- `Domain.Attachment` holds the rules as pure functions. Each photo is checked in this order: not empty, at most 5 MiB,
  then one of the four signatures.
- The LiveView checks each finished upload as it arrives. A refused file is dropped at once and is not kept. Photos
  already in the composer stay. The count includes the photos already in the composer.
- When a photo is served, its bytes are sniffed again, and the content type comes from those bytes.

## Decision 4. Storage as files, not as a table

- The port is `Ports.AttachmentStore`. The adapter is `Adapters.AttachmentFiles`.
- The root is a `codex-attachments` folder beside the SQLite database. A test run has its own database root, so its
  photos stay in that root.
- Each owner has one folder, named by the SHA-256 of the owner's id. The owner id never becomes a path.
- Each photo is a file named `<32 lowercase hex characters>.<extension>`. It is written under a temporary name with mode
  0600 and then renamed into place. Folders are mode 0700. Every lookup uses `lstat` and refuses a link.
- **Why no table:** a table would need a migration, and the release procedure blocks that (see Context).
- **Why not bytes in the chat record:** each save writes the whole record. Photos would be copied on every turn, and the
  record's text limits do not fit files of up to 5 MiB.
- **Metadata in the record:** a chat with no photo is written as transcript snapshot **version 4**, the same bytes the
  previous revision writes. A chat with at least one photo (in a message or in the pending turn) is written as **version
  5**. Version 5 adds `attachments: [{id, content_type, bytes}]` to each message and to the pending turn, so a reconnect
  can resend the photos. Versions 1 to 5 load; versions 1 to 4 load with empty lists.

## Decision 5. Owner-scoped serving

- `GET /chat/attachments/:id` sits in the same signed-in browser scope as `/chat/images/*path`. The controller is
  `BnestAppWeb.ChatAttachmentController`.
- The owner comes from the session, never from the request. The id must match the 32-character hex shape. A photo of
  another visitor cannot be reached by its id.
- Responses carry `cache-control: private, max-age=60`, `content-security-policy: default-src 'none'; sandbox` and the
  application's `nosniff` header.
- Every refusal is the same empty `404` with the same headers, so the route does not show which photos exist.

## Decision 6. Removing photos on delete and Clear chat

- Deleting a conversation or clicking **Clear chat** saves first. Only after the save succeeds does the server delete,
  by id, the photo files the removed conversation held and no remaining conversation uses. Photos still in the composer
  are kept. A failed save keeps every file.
- The same save also sweeps the owner's orphan photo files: those no remaining conversation uses, that the composer does
  not hold, and that are at least the grace period old (`orphan_grace_seconds`, one hour by default). A younger file may
  be another tab's unsent photo, so it stays. A failed delete or sweep is logged, and a later sweep removes the files it
  left.
- The Remove button deletes one composer photo at once. Deleting the selected conversation and Clear chat discard the
  composer's photos.
- **Known gap:** a photo that is attached but never sent stays on disk when the visitor closes the page. The next delete
  or Clear chat removes it once it is older than the grace period, so it can still be sent from another tab until then.

## Decision 7. Photos are not in backups

- The backup copies only the SQLite database, so the photo folder is not in any backup. It adds no size and no retention
  work to the backups.
- **Restore effect:** a restored chat keeps its text. Each photo whose file is missing shows a placeholder with the
  label "Photo no longer available". The restore drill's output does not change. The restore guide says so.
- Whether photo files should be backed up is an open point. It needs its own design for size, retention and privacy.

## Decision 8. Privacy of camera and library photos

- A photo is the visitor's own picture. It is stored on the home host, served only to its owner, not shown in Family
  Chat, not in backups, and removed with its conversation (Decision 6).
- A photo sent in a turn goes to Codex with that turn, the same way text does. The model service then receives the
  picture.
- Bnest does **not** remove location metadata (EXIF, GPS). Photos are stored as the browser sends them, so a camera
  photo can carry the place where it was taken. This is an open point.

## Decision 9. Specifications and tests

- Gherkin Rule "Codex image attachments" in `specs/apps/bnest/app-fe/behaviours/chat.feature`. Bindings: the Elixir
  behaviour drivers, the Vitest steps for the camera and menu, and the Playwright steps `codex-attachments.steps.ts`.
  Scenarios that cannot run in one layer carry a named exemption with an alternative proof.
- Unit tests cover the domain rules, the transcript, the conversations and the in-memory store double. Integration tests
  cover the file adapter (the shared store contract), the route, the runner's image input and the deletion paths.

## Decision 10. Titles, labels, sizes and the raw view

- A conversation whose first message has photos and no text takes the title **Photo**, or **Photos** for more than one
  photo. A message with text keeps its text as the title.
- A visitor message with no text has no **Show raw** toggle and no raw text, because there is nothing to toggle to.
- Each remove button is named by its place: **Remove photo 1 of 4**, and so on. Every refusal has a dismiss button named
  **Dismiss message**, which sits right after the refusal text and is not pinned to the row's far edge. A refusal stays
  until the visitor dismisses it or sends the photos: a later change event or a later accepted photo does not clear it.
  The LiveView cancels, in the change event that adds them, every file it cannot take (not a photo, too large, or beyond
  the fourth photo in the upload list), because LiveView starts the upload of only the first four entries and reports
  the excess only while those entries wait.
- A pending thumbnail is 64 CSS pixels on a phone and 88 from 42rem. A sent photo keeps its 7rem box. Both show the
  whole photo (`object-fit: contain`) on the paper colour, so portrait and panorama photos are not cropped.
- The refusal text uses the ink colour on the composer's lagoon fill, at 4.5 to 1 or more. The coral ink was 3 to 1, too
  faint to read.

## Consequences

### Positive

- One upload path, one storage place, and no table or migration.
- The safety rules use the same shapes as 002 and 007: pure rules in the domain, and a route whose adapter owns
  containment, size and signature.

### Negative

- Photos are not backed up. If the disk is lost, the photos are lost and their chats keep only text.
- An unsent photo can stay on disk after the page closes, until the next delete or Clear chat after the grace period has
  passed (Decision 6).
- Camera photos keep any location metadata they carry (Decision 8).
- Each photo is read fully into memory for each request, up to the 5 MiB cap.
- **Rollback:** a chat without photos stays readable by the previous revision, because it is written as version 4. A
  chat that contains a photo is version 5, which the previous revision cannot read: it shows a fresh chat for that chat.
  Whether a later save by the previous revision overwrites the stored record was not checked. Plan a rollback with this
  in mind.

### Rollout

A normal release. It has no migration and no new configuration. Photo files are created only after a visitor attaches a
photo.

## Open points for the owner

1. Remove location metadata (EXIF, GPS) on the server before a photo is stored.
2. Remove unsent composer photos when the page closes. The time limit is in place: an orphan older than the grace period
   goes at the next delete or Clear chat.
3. Back up photo files, or accept that backups never hold them.
4. Confirm real model support. The automated gates use fixture runners, so they do not prove that the chosen Codex model
   reads a `local_image` input under the read-only sandbox.
5. Decide whether chats that contain a photo need an older-version reader before release. The state today: a chat
   without photos stays readable by the previous revision (version 4, the same bytes). A chat with a photo is version 5,
   which the previous revision cannot read and shows as a fresh chat. Whether a save by the previous revision overwrites
   that record was not checked.
