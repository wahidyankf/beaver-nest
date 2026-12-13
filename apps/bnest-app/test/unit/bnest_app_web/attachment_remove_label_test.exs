defmodule BnestAppWeb.AttachmentRemoveLabelTest do
  use ExUnit.Case, async: true

  alias BnestAppWeb.ChatComponents

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Each attached photo's remove button names its place in the composer
  test "each remove button is named by its place among the photos and the photo count" do
    assert ChatComponents.attachment_remove_label(1, 2) == "Remove photo 1 of 2"
    assert ChatComponents.attachment_remove_label(4, 4) == "Remove photo 4 of 4"
  end
end
