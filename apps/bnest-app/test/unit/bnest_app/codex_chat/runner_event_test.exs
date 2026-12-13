defmodule BnestApp.CodexChat.RunnerEventTest do
  use ExUnit.Case, async: true

  alias BnestApp.CodexChat.Domain.RunnerEvent

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A runner exit or invalid runner output shows one fixed line
  test "a runner exit reports its status as one fixed line" do
    assert RunnerEvent.exit_message(3) == "Codex runner exited with status 3."
  end

  test "unparseable runner output reports one fixed line" do
    assert RunnerEvent.invalid_data_message() == "Codex runner returned invalid data."
  end
end
