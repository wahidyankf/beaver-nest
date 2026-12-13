defmodule BnestApp.BrowserImportTest do
  use BnestAppWeb.ConnCase, async: false

  # Browser import keeps its envelopes and manifests in the records store, which is a flat store (`Records.store/0`),
  # so these tests run on a flat-primary instance whose flat root is its own.
  @moduletag phase: :flat_primary

  alias BnestApp.SifatAllah.Domain.Quiz
  alias BnestApp.Storage.Adapters.FileRecordBackend
  alias BnestApp.Storage.Domain.Manifest
  alias BnestApp.Storage.Import
  alias BnestApp.Storage.Records
  alias BnestApp.Storage.RecoverySource

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/centralized_data.feature: Confirming the recognized browser imports reports each source accepted and serves the imported data back to the user
  test "preserves and accepts each recognized browser source" do
    store = Records.store()
    owner_id = owner_id(store)

    assert {:ok, chat} = Import.browser(store, owner_id, chat_source())
    assert {:ok, learning} = Import.browser(store, owner_id, learning_source())
    assert {:ok, theme} = Import.browser(store, owner_id, theme_source())

    for result <- [chat, learning, theme] do
      assert result.status == :accepted

      assert {:ok, envelope} =
               FileRecordBackend.read(store, :browser_import, {owner_id, result.import_id})

      assert envelope["ownerId"] == owner_id

      assert {:error, :exists} =
               FileRecordBackend.put_new(store, :browser_import, {owner_id, result.import_id}, %{
                 envelope
                 | "payload" => "replaced"
               })

      assert {:ok, ^envelope} =
               FileRecordBackend.read(store, :browser_import, {owner_id, result.import_id})

      assert {:ok, %{"status" => "accepted"}} =
               FileRecordBackend.read(store, :manifest, result.import_id)
    end

    assert {:ok, %{"recordType" => "chat"}} = FileRecordBackend.read(store, :chat, owner_id)

    assert {:ok, %{"recordType" => "sifat-allah-progress"}} =
             FileRecordBackend.read(store, :sifat_allah, owner_id)

    assert {:ok, %{"theme" => "dark"}} = FileRecordBackend.read(store, :theme, owner_id)
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/centralized_data.feature: Retrying an interrupted import completes it without duplicating data
  test "reuses an accepted import identity without duplicating its envelope" do
    store = Records.store()
    owner_id = owner_id(store)
    source = chat_source()
    import_directory = Path.join([store.root, "users", owner_id, "imports"])
    before_count = length(Path.wildcard(Path.join(import_directory, "*.json")))

    assert {:ok, first} = Import.browser(store, owner_id, source)
    after_first_count = length(Path.wildcard(Path.join(import_directory, "*.json")))
    assert {:ok, second} = Import.browser(store, owner_id, source)
    assert first.import_id == second.import_id

    {expected_id, _checksum} =
      Manifest.identity(owner_id, source["storageArea"], source["storageKey"], source["payload"])

    assert first.import_id == expected_id

    assert after_first_count in [before_count, before_count + 1]
    assert length(Path.wildcard(Path.join(import_directory, "*.json"))) == after_first_count
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/centralized_data.feature: Unknown, malformed, or oversized browser input is rejected without source deletion
  test "rejects malformed and oversized sources without replacing accepted data" do
    store = Records.store()
    owner_id = owner_id(store)
    assert {:ok, accepted} = Import.browser(store, owner_id, chat_source())
    assert {:ok, before} = FileRecordBackend.read(store, :chat, owner_id)

    malformed = Map.put(chat_source(), "payload", "{not-json")

    assert {:error, :malformed, %{"status" => "rejected"}} =
             Import.browser(store, owner_id, malformed)

    oversized = Map.put(chat_source(), "payload", String.duplicate("x", 500_001))

    assert {:error, :oversized, %{"status" => "rejected"}} =
             Import.browser(store, owner_id, oversized)

    assert {:ok, ^before} = FileRecordBackend.read(store, :chat, owner_id)

    assert {:ok, _envelope} =
             FileRecordBackend.read(store, :browser_import, {owner_id, accepted.import_id})
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/centralized_data.feature: Unknown, malformed, or oversized browser input is rejected without source deletion
  test "rejects an unrecognized client-selected source before writing an envelope" do
    store = Records.store()
    owner_id = owner_id(store)

    assert {:error, :unsupported_source, %{"status" => "rejected"}} =
             Import.browser(store, owner_id, %{
               "storageArea" => "localStorage",
               "storageKey" => "private.other",
               "payload" => "value"
             })
  end

  # After an accepted import the browser's own copy is authoritative nowhere: a later theme
  # change is written only to the server record, and the home the server then renders
  # tells the browser script to keep no copy of its own.
  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/centralized_data.feature: After an accepted import, later changes are kept on the server and the browser keeps no copy
  test "a theme change after an accepted import stays server-only", %{
    conn: conn,
    test_identity: identity
  } do
    store = Records.store()
    owner_id = identity.user_id
    assert {:ok, _accepted} = Import.browser(store, owner_id, theme_source())

    assert conn |> put("/preferences/theme", %{"theme" => "light"}) |> response(204)

    assert {:ok, %{"theme" => "light", "ownerId" => ^owner_id}} =
             FileRecordBackend.read(store, :theme, owner_id)

    home = conn |> recycle() |> get("/") |> html_response(200)
    assert home =~ ~s(data-browser-persistence="false")
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/centralized_data.feature: A stale browser cannot overwrite a newer centralized record
  test "keeps a newer accepted record when another browser presents a different legacy source" do
    store = Records.store()
    owner_id = owner_id(store)
    assert {:ok, _accepted} = Import.browser(store, owner_id, chat_source())
    assert {:ok, before} = FileRecordBackend.read(store, :chat, owner_id)

    stale_payload =
      chat_source()["payload"]
      |> Jason.decode!()
      |> Map.put("reasoning_effort", "high")
      |> Jason.encode!()

    stale_source = Map.put(chat_source(), "payload", stale_payload)

    assert {:error, :stale_revision, %{"status" => "retryable"}} =
             Import.browser(store, owner_id, stale_source)

    assert {:ok, ^before} = FileRecordBackend.read(store, :chat, owner_id)
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/centralized_data.feature: Importing with no explicit browser theme leaves the theme at the system default
  test "records absent system theme without creating a preference" do
    store = Records.store()
    owner_id = owner_id(store)
    before = FileRecordBackend.read(store, :theme, owner_id)

    assert {:ok, %{status: :accepted, cleanup: %{"storageKey" => nil}}} =
             Import.absent_theme(store, owner_id)

    assert FileRecordBackend.read(store, :theme, owner_id) == before
  end

  test "rehearses browser restore from the verified immutable envelope" do
    store = Records.store()
    owner_id = owner_id(store)
    assert {:ok, accepted} = Import.browser(store, owner_id, learning_source())

    assert {:ok, :sifat_allah, candidate} =
             RecoverySource.normalize_browser(store, owner_id, accepted.import_id)

    assert candidate["recordType"] == "sifat-allah-progress"
    assert candidate["sourceImportId"] == accepted.import_id
    assert candidate["progress"] == Quiz.progress()
  end

  defp chat_source do
    %{
      "storageArea" => "sessionStorage",
      "storageKey" => "bnest.chat.v1",
      "payload" =>
        Jason.encode!(%{
          "version" => 2,
          "thread_id" => nil,
          "model" => "fixture-model",
          "reasoning_effort" => "medium",
          "messages" => []
        })
    }
  end

  defp learning_source do
    %{
      "storageArea" => "localStorage",
      "storageKey" => "bnest.sifat-allah.v1",
      "payload" =>
        Jason.encode!(
          Quiz.progress()
          |> Map.put("session", %{"mode" => "dashboard"})
        )
    }
  end

  defp theme_source do
    %{"storageArea" => "localStorage", "storageKey" => "phx:theme", "payload" => "dark"}
  end

  defp owner_id(store) do
    {username, _password} = test_credentials()

    {:ok, %{"userId" => owner_id}} =
      FileRecordBackend.read(store, :username_index, username)

    owner_id
  end
end
