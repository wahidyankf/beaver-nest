defmodule BnestApp.CodexChat.CodexPortSessionAttachmentsTest do
  # The port session's photo payload, through the fixture runner. The fixture echoes how many
  # photos the runner received, so this proves the paths reach the runner as local images.
  use ExUnit.Case, async: false

  alias BnestApp.CodexChat.Adapters.CodexPortSession

  setup do
    runner =
      Path.expand(
        "../../../../../../libs/ts-test-support/src/codex/codex_fixture_runner.mjs",
        __DIR__
      )

    previous = System.get_env("BNEST_CODEX_RUNNER")
    System.put_env("BNEST_CODEX_RUNNER", runner)

    on_exit(fn ->
      if previous,
        do: System.put_env("BNEST_CODEX_RUNNER", previous),
        else: System.delete_env("BNEST_CODEX_RUNNER")
    end)

    :ok
  end

  test "the photo paths reach the runner, and the reply counts them" do
    assert {:ok, session} =
             CodexPortSession.open(self(), nil, "gpt-6.1-terra", "medium", :read_only)

    try do
      assert :ok =
               CodexPortSession.send_prompt(session, "Describe these", [
                 "/synthetic/one.png",
                 "/synthetic/two.jpg"
               ])

      assert_receive {:codex, ^session,
                      {:assistant_update, "fixture-images", "Fixture images: 2"}},
                     10_000

      assert_receive {:codex, ^session, :turn_completed}, 10_000
    after
      CodexPortSession.close(session)
    end
  end

  test "a prompt with no photos is sent as before" do
    assert {:ok, session} =
             CodexPortSession.open(self(), nil, "gpt-6.1-terra", "medium", :read_only)

    try do
      assert :ok = CodexPortSession.send_prompt(session, "Hello")
      assert_receive {:codex, ^session, :turn_completed}, 10_000
    after
      CodexPortSession.close(session)
    end
  end
end
