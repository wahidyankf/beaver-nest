defmodule BnestApp.Backup.Domain.RestoreEvidence do
  @moduledoc """
  The redacted evidence a restore reports: the restored active room, its message IDs in
  order, how many push subscriptions it holds and which delivery states occur. Structural
  counts, IDs and states only, never a message body or push credential.
  """

  @typedoc """
  What a restored copy holds, as a database snapshot reads it back, and the photo folder a restore inspected: `nil`
  for a backup written before photos were backed up.
  """
  @type facts :: %{
          optional(:photos) =>
            %{files: non_neg_integer(), bytes: non_neg_integer()}
            | %{incomplete: String.t()}
            | nil,
          room: %{
            id: pos_integer(),
            slug: String.t(),
            name: String.t(),
            member_posting_enabled: boolean()
          },
          message_ids: [pos_integer()],
          subscription_count: non_neg_integer(),
          delivery_states: [String.t()]
        }

  @doc "The evidence document of what a restored copy holds."
  @spec document(facts()) :: map()
  def document(%{room: room} = facts) do
    %{
      "room" => %{
        "id" => room.id,
        "slug" => room.slug,
        "name" => room.name,
        "memberPostingEnabled" => room.member_posting_enabled
      },
      "orderedMessageIds" => facts.message_ids,
      "subscriptionCount" => facts.subscription_count,
      "deliveryStates" => facts.delivery_states,
      "photos" => photo_document(Map.get(facts, :photos))
    }
  end

  defp photo_document(nil), do: nil
  defp photo_document(%{files: files, bytes: bytes}), do: %{"files" => files, "bytes" => bytes}
  defp photo_document(%{incomplete: reason}), do: %{"incomplete" => reason}
end
