defmodule BnestApp.SqliteRepo.Migrations.AddFamilyChatMessageAttachments do
  @moduledoc false

  use Ecto.Migration

  # The message table gains a nullable `attachment_ids` JSON array column (at
  # most four photo ids, checked in the database) and its body check relaxes:
  # an empty body is allowed only when the message carries photos, which is
  # what a photo-only message is. SQLite cannot change a CHECK with
  # `ALTER TABLE`, so the table is rebuilt: renamed aside (which rewrites
  # the push deliveries' foreign key to the renamed-aside name, so the
  # deliveries table is rebuilt against the new name in the same
  # transaction — see `rebuild/1`), recreated with the new checks, copied,
  # and dropped. DDL does not fire the immutability triggers, and no row is
  # rewritten beyond the copy itself.

  @new_table """
  CREATE TABLE family_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL REFERENCES family_chat_rooms(id),
    sender_kind TEXT NOT NULL CHECK (sender_kind IN ('user', 'system')),
    sender_id TEXT NOT NULL,
    sender_display_name TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    body TEXT NOT NULL,
    committed_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    reply_to_message_id INTEGER REFERENCES family_chat_messages(id),
    attachment_ids TEXT,
    UNIQUE(room_id, sender_kind, sender_id, idempotency_key),
    CHECK (length(sender_id) BETWEEN 1 AND 128),
    CHECK (length(sender_display_name) BETWEEN 1 AND 80),
    CHECK (length(idempotency_key) BETWEEN 1 AND 128),
    CHECK (length(CAST(body AS BLOB)) BETWEEN 0 AND 16384),
    CHECK (body <> '' OR attachment_ids IS NOT NULL),
    CHECK (
      attachment_ids IS NULL
      OR (
        json_valid(attachment_ids)
        AND json_type(attachment_ids) = 'array'
        AND json_array_length(attachment_ids) BETWEEN 1 AND 4
      )
    )
  )
  """

  @old_table """
  CREATE TABLE family_chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL REFERENCES family_chat_rooms(id),
    sender_kind TEXT NOT NULL CHECK (sender_kind IN ('user', 'system')),
    sender_id TEXT NOT NULL,
    sender_display_name TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    body TEXT NOT NULL,
    committed_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    reply_to_message_id INTEGER REFERENCES family_chat_messages(id),
    UNIQUE(room_id, sender_kind, sender_id, idempotency_key),
    CHECK (length(sender_id) BETWEEN 1 AND 128),
    CHECK (length(sender_display_name) BETWEEN 1 AND 80),
    CHECK (length(idempotency_key) BETWEEN 1 AND 128),
    CHECK (length(CAST(body AS BLOB)) BETWEEN 1 AND 16384)
  )
  """

  @columns "id, room_id, sender_kind, sender_id, sender_display_name, idempotency_key, body, committed_at, created_by, reply_to_message_id"

  @deliveries_table """
  CREATE TABLE family_chat_push_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id INTEGER NOT NULL REFERENCES family_chat_messages(id),
    subscription_id INTEGER NOT NULL REFERENCES web_push_subscriptions(id),
    state TEXT NOT NULL CHECK (state IN ('pending','claimed','retryable','delivered','terminal')),
    attempt_count INTEGER NOT NULL CHECK (attempt_count BETWEEN 0 AND 5),
    next_attempt_at TEXT,
    lease_expires_at TEXT,
    failure_category TEXT,
    provider_accepted_at TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by TEXT,
    UNIQUE(message_id, subscription_id),
    CHECK ((deleted_at IS NULL) = (deleted_by IS NULL)),
    CHECK (deleted_at IS NULL OR state IN ('delivered','terminal')),
    CHECK ((state = 'claimed') = (lease_expires_at IS NOT NULL)),
    CHECK (state IN ('pending','retryable') OR next_attempt_at IS NULL)
  )
  """

  @deliveries_columns "id, message_id, subscription_id, state, attempt_count, next_attempt_at, lease_expires_at, failure_category, provider_accepted_at, created_at, created_by, updated_at, updated_by, deleted_at, deleted_by"

  @spec up() :: any()

  def up do
    rebuild(fn ->
      sql!("ALTER TABLE family_chat_messages RENAME TO family_chat_messages_pre_attachments")
      sql!("DROP TRIGGER family_chat_messages_no_update")
      sql!("DROP TRIGGER family_chat_messages_no_delete")
      sql!("DROP INDEX family_chat_messages_room_id")
      sql!("DROP INDEX family_chat_messages_reply_to")
      sql!(@new_table)

      sql!("""
      INSERT INTO family_chat_messages (#{@columns}, attachment_ids)
      SELECT #{@columns}, NULL FROM family_chat_messages_pre_attachments
      """)

      rebuild_deliveries()
    end)
  end

  @spec down() :: any()

  def down do
    %{rows: [[attachment_count]]} =
      repo().query!("SELECT COUNT(*) FROM family_chat_messages WHERE attachment_ids IS NOT NULL")

    %{rows: [[empty_count]]} =
      repo().query!("SELECT COUNT(*) FROM family_chat_messages WHERE body = ''")

    # Reversing would discard the photos messages carry (and leave empty
    # bodies the old check refuses), so it is refused once they exist. The
    # release-level rollback tolerates the column's presence.
    if attachment_count > 0 or empty_count > 0 do
      raise "family chat attachment migration refuses to reverse once photo messages exist"
    end

    rebuild(fn ->
      sql!("ALTER TABLE family_chat_messages RENAME TO family_chat_messages_pre_attachments")
      sql!("DROP TRIGGER family_chat_messages_no_update")
      sql!("DROP TRIGGER family_chat_messages_no_delete")
      sql!("DROP INDEX family_chat_messages_room_id")
      sql!("DROP INDEX family_chat_messages_reply_to")
      sql!(@old_table)

      sql!("""
      INSERT INTO family_chat_messages (#{@columns})
      SELECT #{@columns} FROM family_chat_messages_pre_attachments
      """)

      rebuild_deliveries()
    end)
  end

  # Renaming the messages table rewrites the push deliveries' foreign key to
  # the renamed-aside name, so deliveries are rebuilt against the new table
  # in the same transaction: the messages copy happens first, then
  # deliveries are renamed aside, recreated with their key naming
  # `family_chat_messages` again, copied, and re-indexed. Both old tables
  # drop last, when nothing references them.
  defp rebuild(copy) do
    {:ok, :ok} =
      repo().transaction(fn ->
        copy.()
        recreate_indexes_and_triggers()
        sql!("DROP TABLE family_chat_messages_pre_attachments")
        :ok
      end)
  end

  defp rebuild_deliveries do
    sql!(
      "ALTER TABLE family_chat_push_deliveries RENAME TO family_chat_push_deliveries_pre_attachments"
    )

    sql!("DROP INDEX family_chat_push_deliveries_due")
    sql!("DROP INDEX family_chat_push_deliveries_retention")
    sql!("DROP INDEX family_chat_push_deliveries_purge")
    sql!(@deliveries_table)

    sql!("""
    INSERT INTO family_chat_push_deliveries (#{@deliveries_columns})
    SELECT #{@deliveries_columns} FROM family_chat_push_deliveries_pre_attachments
    """)

    sql!("""
    CREATE INDEX family_chat_push_deliveries_due
      ON family_chat_push_deliveries(state, next_attempt_at, lease_expires_at, id)
      WHERE deleted_at IS NULL
    """)

    sql!("""
    CREATE INDEX family_chat_push_deliveries_retention
      ON family_chat_push_deliveries(updated_at, id)
      WHERE deleted_at IS NULL AND state IN ('delivered','terminal')
    """)

    sql!("""
    CREATE INDEX family_chat_push_deliveries_purge
      ON family_chat_push_deliveries(deleted_at, id)
      WHERE deleted_at IS NOT NULL
    """)

    sql!("DROP TABLE family_chat_push_deliveries_pre_attachments")
  end

  defp sql!(statement), do: repo().query!(statement)

  defp recreate_indexes_and_triggers do
    sql!("CREATE INDEX family_chat_messages_room_id ON family_chat_messages(room_id, id DESC)")

    sql!("""
    CREATE INDEX family_chat_messages_reply_to
      ON family_chat_messages(reply_to_message_id)
      WHERE reply_to_message_id IS NOT NULL
    """)

    sql!("""
    CREATE TRIGGER family_chat_messages_no_update
    BEFORE UPDATE ON family_chat_messages
    BEGIN SELECT RAISE(ABORT, 'family chat messages are immutable'); END
    """)

    sql!("""
    CREATE TRIGGER family_chat_messages_no_delete
    BEFORE DELETE ON family_chat_messages
    BEGIN SELECT RAISE(ABORT, 'family chat messages are permanent'); END
    """)
  end
end
