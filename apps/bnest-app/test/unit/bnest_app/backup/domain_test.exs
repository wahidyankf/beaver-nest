defmodule BnestApp.Backup.DomainTest do
  use ExUnit.Case, async: true

  alias BnestApp.Backup.Domain.CapacityPolicy
  alias BnestApp.Backup.Domain.Location
  alias BnestApp.Backup.Domain.Receipt
  alias BnestApp.Backup.Domain.Retention

  @now ~U[2026-09-18 00:00:00Z]
  @digest String.duplicate("a", 64)

  describe "Receipt.valid?/2" do
    setup do
      claim = %{
        schedule_key: "prod-sqlite-backup-daily",
        claim_kind: "scheduled",
        claim_key: "scheduled:2026-09-18",
        scheduled_for: @now,
        run_id: "run-1",
        schedule_revision: 1
      }

      artifact = %{
        source_generation: "generation-1",
        basename: "bnest-prod-20260918T000000Z-run.sqlite3",
        sha256: @digest,
        bytes: 42,
        quick_check: "ok",
        schema_versions: [1],
        logical_proof_sha256: @digest
      }

      location = %{
        directory: "/srv/test-user-backup/destination",
        destination_id: "destination-1"
      }

      %{receipt: Receipt.build(claim, location, @now, artifact)}
    end

    test "accepts the receipt it builds, for its own destination only", %{receipt: receipt} do
      assert receipt["scheduledFor"] == "2026-09-18T00:00:00Z"
      assert Receipt.valid?(receipt, "destination-1")
      refute Receipt.valid?(receipt, "destination-2")
    end

    test "refuses what is no receipt, a nested basename and an unreadable instant",
         %{receipt: receipt} do
      refute Receipt.valid?(["not", "a", "receipt"], "destination-1")
      refute Receipt.valid?(%{receipt | "artifactBasename" => 42}, "destination-1")

      refute Receipt.valid?(
               %{receipt | "artifactBasename" => "nested/a.sqlite3"},
               "destination-1"
             )

      refute Receipt.valid?(%{receipt | "createdAt" => 42}, "destination-1")

      refute Receipt.valid?(
               %{receipt | "createdAt" => "2026-09-18T07:00:00+07:00"},
               "destination-1"
             )
    end

    test "places the receipt beside its artifact" do
      assert Receipt.path("/srv/test-user-backup/a.sqlite3") ==
               "/srv/test-user-backup/a.receipt.json"
    end
  end

  describe "Retention" do
    test "keeps the newest receipt of each of the seven latest WIB dates" do
      receipts =
        for days <- 0..8, minutes <- [0, 30] do
          %{
            "runId" => "run-#{days}-#{minutes}",
            "createdAt" =>
              @now |> DateTime.add(-days * 86_400 + minutes * 60) |> DateTime.to_iso8601()
          }
        end

      kept = receipts |> Retention.newest_first() |> Retention.retained_run_ids()
      assert kept == MapSet.new(0..6, &"run-#{&1}-30")
    end

    test "groups by the WIB date, seven hours ahead of UTC" do
      late_utc = %{"runId" => "late", "createdAt" => "2026-09-17T17:00:00Z"}
      early_utc = %{"runId" => "early", "createdAt" => "2026-09-17T16:59:59Z"}

      assert Retention.retained_run_ids([late_utc, early_utc]) == MapSet.new(["late", "early"])
    end

    test "refuses an instant that is not UTC" do
      assert_raise ArgumentError, "expected a UTC ISO 8601 instant", fn ->
        Retention.retained_run_ids([
          %{"runId" => "run", "createdAt" => "2026-09-18T07:00:00+07:00"}
        ])
      end
    end

    test "dates an instant on the WIB calendar, seven hours ahead of UTC" do
      assert Retention.wib_date(~U[2026-09-17 16:59:59Z]) == ~D[2026-09-17]
      assert Retention.wib_date(~U[2026-09-17 17:00:00Z]) == ~D[2026-09-18]
    end

    test "groups items newest first by the WIB date of their instant, latest seven dates only" do
      items =
        for days <- 0..8, hour <- [12, 1] do
          %{
            id: "item-#{days}-#{hour}",
            at: DateTime.add(~U[2026-09-18 00:00:00Z], -days * 86_400 + hour * 3_600)
          }
        end

      groups = Retention.retained_groups(items, & &1.at)

      assert Enum.map(groups, &elem(&1, 0)) ==
               for(days <- 0..6, do: Date.add(~D[2026-09-18], -days))

      assert Enum.map(groups, fn {_date, [newest | _older]} -> newest.id end) ==
               for(days <- 0..6, do: "item-#{days}-12")

      assert groups |> Enum.flat_map(&elem(&1, 1)) |> length() == 14
    end

    test "groups nothing when there is nothing to group" do
      assert Retention.retained_groups([], & &1) == []
    end
  end

  describe "Location.valid_marker?/1" do
    test "accepts a marker it creates and refuses one with an unreadable instant" do
      marker = Location.new_marker(String.duplicate("i", 22), @now)

      assert Location.valid_marker?(marker)
      refute Location.valid_marker?(%{marker | "createdAt" => 42})
      refute Location.valid_marker?(%{marker | "destinationId" => "short"})
    end
  end

  describe "Receipt chat photo counts and names" do
    setup do
      claim = %{
        schedule_key: "prod-sqlite-backup-daily",
        claim_kind: "scheduled",
        claim_key: "scheduled:2026-09-18",
        scheduled_for: @now,
        run_id: "run-1",
        schedule_revision: 1
      }

      artifact = %{
        source_generation: "generation-1",
        basename: "bnest-prod-20260918T000000Z-run.sqlite3",
        sha256: @digest,
        bytes: 42,
        quick_check: "ok",
        schema_versions: [1],
        logical_proof_sha256: @digest,
        attachment_files: 2,
        attachment_bytes: 9
      }

      %{receipt: Receipt.build(claim, %{destination_id: "destination-1"}, @now, artifact)}
    end

    test "a receipt that counts both photo values is valid", %{receipt: receipt} do
      assert Receipt.valid?(receipt, "destination-1")
    end

    test "a receipt with a backup's photo values missing is valid, and one with one value only is not",
         %{receipt: receipt} do
      assert Receipt.valid?(
               Map.drop(receipt, ["attachmentFiles", "attachmentBytes"]),
               "destination-1"
             )

      refute Receipt.valid?(Map.delete(receipt, "attachmentBytes"), "destination-1")
      refute Receipt.valid?(Map.delete(receipt, "attachmentFiles"), "destination-1")
    end

    test "a receipt whose photo count is negative, fractional or not a number is invalid",
         %{receipt: receipt} do
      for value <- [-1, 1.5, "2", nil] do
        refute Receipt.valid?(Map.put(receipt, "attachmentFiles", value), "destination-1")
        refute Receipt.valid?(Map.put(receipt, "attachmentBytes", value), "destination-1")
      end
    end

    test "photo and folder names are refused when they climb out, split a path or end in a newline" do
      photo = String.duplicate("1", 32) <> ".png"
      owner = String.duplicate("a", 64)
      folder = "bnest-prod-20260918T000000Z-run.attachments"

      for name <- ["../x.png", "a/b", "..", photo <> "\n"] do
        refute Receipt.photo_name?(name)
      end

      for name <- ["../x", "a/b", "..", owner <> "\n"] do
        refute Receipt.photo_owner_name?(name)
      end

      for name <- ["../x.attachments", "a/b", "..", folder <> "\n"] do
        refute Receipt.attachments_dir_name?(name)
      end

      assert Receipt.photo_name?(photo)
      assert Receipt.photo_owner_name?(owner)
      assert Receipt.attachments_dir_name?(folder)
    end
  end

  describe "Receipt incomplete photos" do
    setup do
      claim = %{
        schedule_key: "prod-sqlite-backup-daily",
        claim_kind: "scheduled",
        claim_key: "scheduled:2026-09-18",
        scheduled_for: @now,
        run_id: "run-1",
        schedule_revision: 1
      }

      artifact = %{
        source_generation: "generation-1",
        basename: "bnest-prod-20260918T000000Z-run.sqlite3",
        sha256: @digest,
        bytes: 42,
        quick_check: "ok",
        schema_versions: [1],
        logical_proof_sha256: @digest
      }

      receipt = Receipt.build(claim, %{destination_id: "destination-1"}, @now, artifact)
      %{receipt: receipt, flagged: Map.put(receipt, "attachmentsIncomplete", "io_failed")}
    end

    test "a receipt that flags incomplete photos is valid with a closed reason and no counts", %{
      receipt: receipt
    } do
      for reason <- ["io_failed", "timeout"] do
        assert Receipt.valid?(Map.put(receipt, "attachmentsIncomplete", reason), "destination-1")
      end
    end

    test "the flag is refused with another reason, with photo counts, or with one count", %{
      receipt: receipt,
      flagged: flagged
    } do
      for reason <- ["disk full", "", "IO_FAILED", nil] do
        refute Receipt.valid?(Map.put(receipt, "attachmentsIncomplete", reason), "destination-1")
      end

      refute Receipt.valid?(Map.put(flagged, "attachmentFiles", 1), "destination-1")
      refute Receipt.valid?(Map.put(flagged, "attachmentBytes", 1), "destination-1")
    end
  end

  describe "CapacityPolicy" do
    setup do
      %{measurement: %{available_bytes: 0, page_count: 10, page_size: 4096, wal_bytes: 100}}
    end

    test "the bytes a backup needs count every chat photo the measurement reports", %{
      measurement: measurement
    } do
      base = CapacityPolicy.required_bytes(measurement)

      assert CapacityPolicy.required_bytes(Map.put(measurement, :attachment_bytes, 1_000)) ==
               base + 1_000
    end

    test "a destination without the photo bytes is insufficient, and one with them is sufficient",
         %{measurement: measurement} do
      with_photos = Map.put(measurement, :attachment_bytes, 1_000)
      needed = CapacityPolicy.required_bytes(with_photos)

      refute CapacityPolicy.sufficient?(%{with_photos | available_bytes: needed - 1})
      assert CapacityPolicy.sufficient?(%{with_photos | available_bytes: needed})
    end
  end
end
