defmodule BnestApp.FamilyChat.Adapters.SqliteRoomStore do
  @moduledoc """
  The `BnestApp.FamilyChat.Ports.RoomStore` over raw SQL, mirroring
  `BnestApp.Scheduler.Adapters.SqliteScheduleStore`'s convention (no Ecto schema/changeset
  layer, direct `SqliteRepo.query!/2` calls, audit columns written explicitly). Every room
  and message callback first self-heals the shared `SqliteRepo` connection onto Family
  Chat's database path: the SQLite connection is a single named process shared with other SQLite-backed
  features (scheduler, backup), and other tests/processes may stop or repoint it between
  calls, so each operation re-asserts its own connection rather than assuming a prior
  bootstrap is still in effect.

  `new/0` resolves that path at each call from `:family_chat_sqlite_path`, else Storage's
  database path. `new/1` fixes it, so a test can work on an isolated database.
  """

  @behaviour BnestApp.FamilyChat.Ports.RoomStore

  alias BnestApp.SqliteRepo
  alias BnestApp.Storage

  @room_seed %{
    id: 1,
    slug: "ruang-keluarga",
    name: "Ruang Keluarga",
    room_kind: "conversation",
    member_posting_enabled: true
  }

  @retention_schedule_key "family-chat-push-retention-daily"

  @room_columns ~w(id slug name room_kind member_posting_enabled created_at created_by updated_at updated_by)a
  @message_columns ~w(id room_id sender_kind sender_id sender_display_name idempotency_key body committed_at reply_to_message_id attachment_ids)a

  @impl BnestApp.FamilyChat.Ports.RoomStore
  def new, do: %{adapter: __MODULE__, database_path: nil}

  @doc "A handle over the SQLite database at `database_path:`."
  @spec new(keyword()) :: map()
  def new(options),
    do: %{adapter: __MODULE__, database_path: Keyword.fetch!(options, :database_path)}

  @impl BnestApp.FamilyChat.Ports.RoomStore
  def list_active_rooms(store) do
    ensure_ready!(store)

    %{rows: rows} =
      SqliteRepo.query!(
        "SELECT #{columns(@room_columns)} FROM family_chat_rooms WHERE deleted_at IS NULL ORDER BY id"
      )

    Enum.map(rows, &room_row/1)
  end

  @impl BnestApp.FamilyChat.Ports.RoomStore
  def get_active_room(store, slug) when is_binary(slug) do
    ensure_ready!(store)
    fetch_active_room_by_slug(slug)
  end

  # Raw read, no `ensure_ready!/1` — `seed_room!/0` (called FROM
  # `ensure_ready!/1`, to verify its own seed) must never call back through
  # the public `get_active_room/2`, or every bootstrap recurses into
  # another bootstrap forever (a real bug this fixed: unbounded
  # ensure_ready! -> seed_room! -> get_active_room_by_slug -> ensure_ready!
  # recursion, observed as an endless "Migrations already up" log flood).
  defp fetch_active_room_by_slug(slug) do
    case SqliteRepo.query!(
           "SELECT #{columns(@room_columns)} FROM family_chat_rooms WHERE slug = ? AND deleted_at IS NULL",
           [slug]
         ) do
      %{rows: [row]} -> room_row(row)
      %{rows: []} -> nil
    end
  end

  @impl BnestApp.FamilyChat.Ports.RoomStore
  def list_messages(store, room_id, before_id, after_id, limit)
      when is_integer(room_id) and is_integer(limit) do
    ensure_ready!(store)

    cond do
      after_id != nil -> after_page(room_id, after_id, limit)
      before_id != nil -> before_page(room_id, before_id, limit)
      true -> latest_page(room_id, limit)
    end
  end

  @impl BnestApp.FamilyChat.Ports.RoomStore
  def find_message(store, room_id, sender_kind, sender_id, idempotency_key) do
    ensure_ready!(store)

    case SqliteRepo.query!(
           """
           SELECT #{columns(@message_columns)} FROM family_chat_messages
           WHERE room_id = ? AND sender_kind = ? AND sender_id = ? AND idempotency_key = ?
           """,
           [room_id, sender_kind, sender_id, idempotency_key]
         ) do
      %{rows: [row]} -> message_row(row)
      %{rows: []} -> nil
    end
  end

  @doc """
  Commits a message and, in the same transaction, one pending delivery row for
  every other active Web Push subscription (tech-doc 002's Send Transactions).
  A `sender_kind` of `"system"` includes every active subscription (a system
  sender has no user-owned device to exclude).
  """
  @impl BnestApp.FamilyChat.Ports.RoomStore
  def insert_message!(
        store,
        room_id,
        sender_kind,
        sender_id,
        sender_display_name,
        idempotency_key,
        %{body: body, reply_to_message_id: reply_to_message_id, attachment_ids: attachment_ids}
      ) do
    ensure_ready!(store)

    transaction(fn ->
      now = iso8601(DateTime.utc_now())
      actor = actor_for(sender_kind, sender_id)

      _inserted_rows =
        SqliteRepo.query!(
          """
          INSERT INTO family_chat_messages (
            room_id, sender_kind, sender_id, sender_display_name, idempotency_key, body,
            committed_at, created_by, reply_to_message_id, attachment_ids
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          """,
          [
            room_id,
            sender_kind,
            sender_id,
            sender_display_name,
            idempotency_key,
            body,
            now,
            actor,
            reply_to_message_id,
            encode_attachment_ids(attachment_ids)
          ]
        )

      %{rows: [[message_id]]} = SqliteRepo.query!("SELECT last_insert_rowid()")

      deliveries = insert_deliveries!(store, message_id, sender_kind, sender_id, now, actor)

      message =
        store
        |> find_message(room_id, sender_kind, sender_id, idempotency_key)
        |> Map.put(:deliveries, deliveries)

      {:ok, message}
    end)
  end

  @doc """
  Resolves the quoted rows for a page of messages in one query, scoped to the
  room that page belongs to.

  Takes the message maps a page returned and gives back a map from quoted
  message id to that row. An id this room has no message for is simply absent
  from the result, and the caller renders such a message as an ordinary one
  rather than raising.

  The room scope is not redundant with `message_by_id/3`'s check at write time.
  That check guards the rows this application writes; this one guards what a
  reader is shown, so a row written any other way can never surface another
  room's text inside this room's page.
  """
  @impl BnestApp.FamilyChat.Ports.RoomStore
  def quotes_for(store, room_id, messages) when is_integer(room_id) and is_list(messages) do
    ids =
      messages
      |> Enum.map(& &1[:reply_to_message_id])
      |> Enum.reject(&is_nil/1)
      |> Enum.uniq()

    case ids do
      [] ->
        %{}

      ids ->
        ensure_ready!(store)
        placeholders = Enum.map_join(ids, ", ", fn _item -> "?" end)

        %{rows: rows} =
          SqliteRepo.query!(
            "SELECT #{columns(@message_columns)} FROM family_chat_messages WHERE room_id = ? AND id IN (#{placeholders})",
            [room_id | ids]
          )

        Map.new(rows, fn row ->
          quoted = message_row(row)
          {quoted.id, quoted}
        end)
    end
  end

  @impl BnestApp.FamilyChat.Ports.RoomStore
  def message_holding_attachment(store, attachment_id) when is_binary(attachment_id) do
    ensure_ready!(store)

    %{rows: rows} =
      SqliteRepo.query!("""
      SELECT #{columns(@message_columns)} FROM family_chat_messages
      WHERE attachment_ids IS NOT NULL
      """)

    rows
    |> Enum.map(&message_row/1)
    |> Enum.find(&(attachment_id in &1.attachment_ids))
  end

  @impl BnestApp.FamilyChat.Ports.RoomStore
  def committed_attachment_ids(store, sender_id) when is_binary(sender_id) do
    ensure_ready!(store)

    %{rows: rows} =
      SqliteRepo.query!(
        """
        SELECT attachment_ids FROM family_chat_messages
        WHERE sender_id = ? AND attachment_ids IS NOT NULL
        """,
        [sender_id]
      )

    Enum.flat_map(rows, fn [encoded] -> decode_attachment_ids(encoded) end)
  end

  @impl BnestApp.FamilyChat.Ports.RoomStore
  def message_by_id(store, room_id, message_id)
      when is_integer(room_id) and is_integer(message_id) do
    ensure_ready!(store)

    case SqliteRepo.query!(
           "SELECT #{columns(@message_columns)} FROM family_chat_messages WHERE id = ? AND room_id = ?",
           [message_id, room_id]
         ) do
      %{rows: [row]} -> message_row(row)
      %{rows: []} -> nil
    end
  end

  defp active_subscription_ids(store, excluded_user_id) do
    ensure_ready!(store)

    {sql, params} =
      if excluded_user_id do
        {"SELECT id FROM web_push_subscriptions WHERE deleted_at IS NULL AND user_id != ?",
         [excluded_user_id]}
      else
        {"SELECT id FROM web_push_subscriptions WHERE deleted_at IS NULL", []}
      end

    %{rows: rows} = SqliteRepo.query!(sql, params)
    Enum.map(rows, &hd/1)
  end

  @doc """
  Self-healing bootstrap for every room and message callback: re-asserts the shared
  `SqliteRepo` connection onto this database, runs pending migrations, and
  (idempotently, via `INSERT OR IGNORE`) reconciles the canonical room and
  retention-schedule seeds. Every room and message callback calls this
  first — the canonical room must exist for any normal read, not only after
  an explicit `:run_family_chat_migration` step.
  """
  @impl BnestApp.FamilyChat.Ports.RoomStore
  def ensure_ready!(store) do
    ensure_started!(store)
    _applied_versions = Ecto.Migrator.run(SqliteRepo, migrations_path(), :up, all: true)
    seed_room!()
    seed_retention_schedule!()
    :ok
  end

  defp ensure_started!(store) do
    # `mix test --no-start` (BE_UNIT/INTEGRATION) never boots any OTP
    # application automatically, including `:ecto_sql`/`:exqlite` — without
    # this, the very first caller in a test run to reach `SqliteRepo` (via
    # this self-healing path, as opposed to the release verifier's own
    # `ensure_database_apps_started!/0`) crashes non-deterministically with
    # "no process" from `Ecto.Repo.Registry`, since it never got started.
    # `Application.ensure_all_started/1` is itself idempotent, so this is
    # cheap on every subsequent call once the apps are already running.
    ensure_database_apps_started!()

    :ok =
      store
      |> database_path()
      |> Storage.ensure_started!()
  end

  defp ensure_database_apps_started! do
    Enum.each([:ecto_sql, :exqlite], fn application ->
      case Application.ensure_all_started(application) do
        {:ok, _started} ->
          :ok

        {:error, {_failed_application, reason}} ->
          raise "could not start #{application}: #{inspect(reason)}"
      end
    end)
  end

  defp database_path(%{database_path: path}) when is_binary(path), do: path

  defp database_path(_store) do
    Application.get_env(:bnest_app, :family_chat_sqlite_path) ||
      Storage.database_path()
  end

  defp insert_deliveries!(store, message_id, sender_kind, sender_id, now, actor) do
    excluded = if sender_kind == "user", do: sender_id, else: nil

    store
    |> active_subscription_ids(excluded)
    |> Enum.map(fn subscription_id ->
      _delivery_rows =
        SqliteRepo.query!(
          """
          INSERT INTO family_chat_push_deliveries (
            message_id, subscription_id, state, attempt_count, next_attempt_at, lease_expires_at,
            failure_category, provider_accepted_at, created_at, created_by, updated_at, updated_by
          ) VALUES (?, ?, 'pending', 0, NULL, NULL, NULL, NULL, ?, ?, ?, ?)
          """,
          [message_id, subscription_id, now, actor, now, actor]
        )

      %{subscription_id: subscription_id, state: "pending"}
    end)
  end

  defp seed_room! do
    now = iso8601(DateTime.utc_now())

    _room_rows =
      SqliteRepo.query!(
        """
        INSERT OR IGNORE INTO family_chat_rooms (
          id, slug, name, room_kind, member_posting_enabled, created_at, created_by, updated_at, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, 'system:migration', ?, 'system:migration')
        """,
        [
          @room_seed.id,
          @room_seed.slug,
          @room_seed.name,
          @room_seed.room_kind,
          # `@room_seed.member_posting_enabled` is a fixed compile-time seed
          # constant (always `true`), so this is the literal SQLite boolean
          # encoding (INTEGER 1), not a runtime bool->int helper.
          1,
          now,
          now
        ]
      )

    case fetch_active_room_by_slug(@room_seed.slug) do
      %{id: 1, slug: "ruang-keluarga", name: "Ruang Keluarga"} ->
        :ok

      other ->
        raise "family chat room seed verification failed: #{inspect(other)}"
    end
  end

  defp seed_retention_schedule! do
    now = iso8601(DateTime.utc_now())
    next_run_at = next_daily_slot_iso("17:15", DateTime.utc_now())

    _schedule_rows =
      SqliteRepo.query!(
        """
        INSERT OR IGNORE INTO bnest_schedules (
          schedule_key, handler_key, schedule_context, cadence, daily_at_utc, enabled,
          expiration_kind, expires_at, max_occurrences, claimed_occurrences, expired_at,
          next_run_at, revision, inserted_at, updated_at
        ) VALUES (?, 'family_chat_push_retention', 'admin_system', 'daily', '17:15', 0,
                  'never', NULL, NULL, 0, NULL, ?, 1, ?, ?)
        """,
        [@retention_schedule_key, next_run_at, now, now]
      )

    :ok
  end

  defp next_daily_slot_iso(daily_at_utc, now) do
    [hour, minute] =
      daily_at_utc
      |> String.split(":")
      |> Enum.map(&String.to_integer/1)

    {:ok, today_slot} =
      now
      |> DateTime.to_date()
      |> DateTime.new(Time.new!(hour, minute, 0), "Etc/UTC")

    next =
      if DateTime.compare(today_slot, now) == :gt,
        do: today_slot,
        else: DateTime.add(today_slot, 86_400)

    iso8601(next)
  end

  defp latest_page(room_id, limit) do
    rows = query_desc(room_id, nil, limit + 1)
    {page, has_older} = split(rows, limit)

    %{
      nodes:
        page
        |> Enum.reverse()
        |> Enum.map(&message_row/1),
      has_older: has_older,
      has_newer: false
    }
  end

  defp before_page(room_id, before_id, limit) do
    rows = query_desc(room_id, before_id, limit + 1)
    {page, has_older} = split(rows, limit)

    %{
      nodes:
        page
        |> Enum.reverse()
        |> Enum.map(&message_row/1),
      has_older: has_older,
      has_newer: true
    }
  end

  defp after_page(room_id, after_id, limit) do
    rows = query_asc(room_id, after_id, limit + 1)
    {page, has_newer} = split(rows, limit)

    %{
      nodes: Enum.map(page, &message_row/1),
      has_older: exists_below?(room_id, after_id),
      has_newer: has_newer
    }
  end

  defp split(rows, limit) do
    if length(rows) > limit, do: {Enum.take(rows, limit), true}, else: {rows, false}
  end

  defp query_desc(room_id, nil, take) do
    %{rows: rows} =
      SqliteRepo.query!(
        "SELECT #{columns(@message_columns)} FROM family_chat_messages WHERE room_id = ? ORDER BY id DESC LIMIT ?",
        [room_id, take]
      )

    rows
  end

  defp query_desc(room_id, before_id, take) do
    %{rows: rows} =
      SqliteRepo.query!(
        """
        SELECT #{columns(@message_columns)} FROM family_chat_messages
        WHERE room_id = ? AND id < ? ORDER BY id DESC LIMIT ?
        """,
        [room_id, before_id, take]
      )

    rows
  end

  defp query_asc(room_id, after_id, take) do
    %{rows: rows} =
      SqliteRepo.query!(
        """
        SELECT #{columns(@message_columns)} FROM family_chat_messages
        WHERE room_id = ? AND id > ? ORDER BY id ASC LIMIT ?
        """,
        [room_id, after_id, take]
      )

    rows
  end

  defp exists_below?(room_id, id) do
    %{rows: [[flag]]} =
      SqliteRepo.query!(
        "SELECT EXISTS(SELECT 1 FROM family_chat_messages WHERE room_id = ? AND id < ?)",
        [room_id, id]
      )

    flag == 1
  end

  defp actor_for("system", sender_id), do: "system:" <> sender_id
  defp actor_for(_user_kind, sender_id), do: "user:" <> sender_id

  defp room_row(row) do
    @room_columns
    |> Enum.zip(row)
    |> Map.new()
    |> Map.update!(:member_posting_enabled, &(&1 == 1))
    |> Map.update!(:created_at, &parse_datetime/1)
    |> Map.update!(:updated_at, &parse_datetime/1)
  end

  defp message_row(row) do
    @message_columns
    |> Enum.zip(row)
    |> Map.new()
    |> Map.update!(:committed_at, &parse_datetime/1)
    |> Map.update!(:attachment_ids, &decode_attachment_ids/1)
  end

  # No photos is NULL in the column, so a row committed before attachments
  # existed and an ordinary text message share one shape. The ids are
  # lowercase hex by construction (the domain's id shape), so the array is
  # written and read directly: no JSON library is a boundary dep here.
  defp encode_attachment_ids([]), do: nil

  defp encode_attachment_ids(ids),
    do: "[" <> Enum.map_join(ids, ",", &~s("#{&1}")) <> "]"

  defp decode_attachment_ids(nil), do: []

  defp decode_attachment_ids(encoded) when is_binary(encoded) do
    encoded
    |> String.trim()
    |> String.trim_leading("[")
    |> String.trim_trailing("]")
    |> String.split(",", trim: true)
    |> Enum.map(fn item ->
      item
      |> String.trim()
      |> String.trim("\"")
    end)
    |> Enum.reject(&(&1 == ""))
  end

  defp columns(fields), do: Enum.map_join(fields, ", ", &to_string/1)

  defp iso8601(value) do
    value
    |> DateTime.truncate(:second)
    |> DateTime.to_iso8601()
  end

  defp parse_datetime(value),
    do:
      value
      |> DateTime.from_iso8601()
      |> elem(1)

  defp migrations_path, do: Application.app_dir(:bnest_app, "priv/sqlite_repo/migrations")

  defp transaction(fun) do
    case SqliteRepo.transaction(fun, mode: :immediate) do
      {:ok, value} -> value
      {:error, reason} -> raise "family chat transaction failed: #{inspect(reason)}"
    end
  end
end
