defmodule BnestAppWeb.AttachmentRefusals do
  @moduledoc """
  Decides which refusals the Codex composer shows at once.

  An identical message shows once, where it first appears, and at most two refusals show: the newest two, so a third
  refusal pushes out the oldest. A burst of rejected files therefore cannot push the conversation off a short screen.
  Each refusal keeps its dismiss target, so the one a visitor closes can be followed by a hidden one.
  """

  @limit 2

  @doc "The refusals to show, in order: identical messages once, the first occurrence kept, the newest at most two."
  @spec visible([map()]) :: [map()]
  def visible(refusals) when is_list(refusals) do
    refusals
    |> Enum.uniq_by(& &1.message)
    |> Enum.take(-@limit)
  end
end
