defmodule BnestAppWeb.AttachmentRefusalsTest do
  use ExUnit.Case, async: true
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Identical refusals show once
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The two newest refusals show when a third one arrives

  alias BnestAppWeb.AttachmentRefusals

  defp refusal(message, dismiss \\ nil), do: %{message: message, dismiss: dismiss}

  test "no refusal shows nothing" do
    assert AttachmentRefusals.visible([]) == []
  end

  test "identical messages show once" do
    refusals = [refusal("A"), refusal("A"), refusal("A")]

    assert Enum.map(AttachmentRefusals.visible(refusals), & &1.message) == ["A"]
  end

  test "at most two refusals show, the newest two in the order they came" do
    refusals = [refusal("A"), refusal("B"), refusal("C")]

    assert Enum.map(AttachmentRefusals.visible(refusals), & &1.message) == ["B", "C"]
  end

  test "a repeated message is dropped and the newest two distinct messages show" do
    refusals = [refusal("A"), refusal("A"), refusal("B"), refusal("C")]

    assert Enum.map(AttachmentRefusals.visible(refusals), & &1.message) == ["B", "C"]
  end

  test "a third refusal pushes out the oldest and keeps the newest two with their dismiss targets" do
    first = refusal("Only PNG", {"cancel_upload", "ref-1"})
    second = refusal("Each photo must be 5 MiB", {"cancel_upload", "ref-2"})
    third = refusal("You can attach up to 4 photos.", {"cancel_upload", "ref-3"})

    assert AttachmentRefusals.visible([first, second, third]) == [second, third]
  end

  test "the first occurrence keeps its dismiss target" do
    first = refusal("A", {"cancel_upload", "ref-1"})
    second = refusal("A", {"cancel_upload", "ref-2"})

    assert AttachmentRefusals.visible([first, second]) == [first]
  end

  test "a refusal with no dismiss target stays without one" do
    assert [%{dismiss: nil}] = AttachmentRefusals.visible([refusal("A")])
  end
end
