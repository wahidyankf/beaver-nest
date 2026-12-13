defmodule BnestApp.Backup.RestoreDrillReportTest do
  use ExUnit.Case, async: true

  alias BnestApp.Backup.Domain.RestoreDrillReport
  alias BnestApp.Backup.Domain.RestoreEvidence

  @restored "Restore drill: restored the artifact into a fresh isolated root"
  @refused "Restore drill: refused. The artifact must be a regular file inside the configured backup destination."

  @facts %{
    room: %{
      id: 41,
      slug: "test-user-room",
      name: "Synthetic Family Room",
      member_posting_enabled: true
    },
    message_ids: [4, 5, 9],
    subscription_count: 2,
    delivery_states: ["pending", "delivered"]
  }

  describe "report/1 of a restore" do
    # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
    # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
    # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The drill restores a synthetic artifact and prints redacted evidence
    test "states what the restored copy holds and that its root is gone" do
      assert RestoreDrillReport.report({:restored, evidence(@facts), []}) == %{
               exit_status: 0,
               lines: [
                 @restored,
                 "Rooms readable: 1",
                 "Messages readable: 3, in ascending order",
                 "Push subscriptions: 2",
                 "Delivery states: delivered, pending",
                 "Photos: none in this backup",
                 "Restore root: removed"
               ]
             }
    end

    # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
    # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
    # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A photo deleted after the backup still restores from it
    test "states how many chat photos the backup holds and their bytes" do
      facts = Map.put(@facts, :photos, %{files: 2, bytes: 9})

      assert %{exit_status: 0, lines: lines} =
               RestoreDrillReport.report({:restored, evidence(facts), []})

      assert Enum.at(lines, 5) == "Photos readable: 2 (9 bytes)"
    end

    # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
    # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
    # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The drill prints no private value
    test "carries no identifier, name or message ID of what it read" do
      %{lines: lines} = RestoreDrillReport.report({:restored, evidence(@facts), []})
      text = Enum.join(lines, "\n")

      for private <- ["test-user-room", "Synthetic Family Room", "41", "4, 5, 9"] do
        refute text =~ private
      end
    end

    test "counts one message as ordered and none as a count without an order" do
      assert RestoreDrillReport.report({:restored, evidence(%{@facts | message_ids: [7]}), []}).lines
             |> Enum.at(2) == "Messages readable: 1, in ascending order"

      assert %{exit_status: 0, lines: lines} =
               RestoreDrillReport.report({:restored, evidence(%{@facts | message_ids: []}), []})

      assert Enum.at(lines, 2) == "Messages readable: 0"
    end

    # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
    # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
    # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: A restore drill with no messages or no deliveries still exits 0
    test "a restore with no messages or no deliveries still exits 0" do
      no_messages =
        RestoreDrillReport.report(
          {:restored, evidence(%{@facts | message_ids: [], delivery_states: []}), []}
        )

      assert no_messages.exit_status == 0
      assert "Messages readable: 0" in no_messages.lines

      no_deliveries =
        RestoreDrillReport.report({:restored, evidence(%{@facts | delivery_states: []}), []})

      assert no_deliveries.exit_status == 0
      assert "Delivery states: none" in no_deliveries.lines
    end

    test "names no delivery state when the copy holds none" do
      assert %{exit_status: 0, lines: lines} =
               RestoreDrillReport.report(
                 {:restored, evidence(%{@facts | delivery_states: []}), []}
               )

      assert Enum.at(lines, 4) == "Delivery states: none"
    end

    test "fails messages that are not in strictly ascending order" do
      for ids <- [[3, 1, 2], [1, 1], [2, 1]] do
        assert %{exit_status: 1, lines: lines} =
                 RestoreDrillReport.report(
                   {:restored, evidence(%{@facts | message_ids: ids}), []}
                 )

        assert Enum.at(lines, 2) ==
                 "Messages readable: #{length(ids)}, not in ascending order"

        assert hd(lines) == @restored
        assert List.last(lines) == "Restore root: removed"
      end
    end

    test "fails a copy that holds no readable room" do
      document = @facts |> RestoreEvidence.document() |> Map.delete("room") |> Jason.encode!()

      assert %{exit_status: 1, lines: lines} =
               RestoreDrillReport.report({:restored, document, []})

      assert Enum.at(lines, 1) == "Rooms readable: 0"
    end

    test "fails and says so when a restore root was left behind" do
      assert %{exit_status: 1, lines: lines} =
               RestoreDrillReport.report(
                 {:restored, evidence(@facts), ["bnest-restore-left-behind"]}
               )

      assert List.last(lines) == "Restore root: not removed"
      assert length(lines) == 7
      refute Enum.any?(lines, &String.contains?(&1, "bnest-restore-"))
    end
  end

  describe "report/1 of a failure" do
    # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
    # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
    # @scenario specs/apps/bnest/app-be/behaviours/scheduled_backups.feature: The drill reports an unreadable destination as one fixed line
    test "words each as one fixed line and a non-zero exit" do
      assert RestoreDrillReport.report(:refused) == %{exit_status: 1, lines: [@refused]}

      assert RestoreDrillReport.report({:error, :destination_unreadable}) ==
               %{
                 exit_status: 1,
                 lines: ["Restore drill: the backup destination could not be read."]
               }

      assert RestoreDrillReport.report({:error, :restore_failed}) ==
               %{exit_status: 1, lines: ["Restore drill: the artifact could not be restored."]}

      assert RestoreDrillReport.report({:error, :photos_unreadable}) ==
               %{exit_status: 1, lines: ["Restore drill: the backup photos could not be read."]}
    end
  end

  defp evidence(facts), do: facts |> RestoreEvidence.document() |> Jason.encode!()
end
