defmodule BnestApp.Test.InMemory.AttachmentStore do
  @moduledoc """
  A `BnestApp.CodexChat.Ports.AttachmentStore` double. It writes no file: each photo is an entry of
  an Agent the test installs under its own supervisor, keyed by owner and id. `remove_file/2` drops a
  photo the way a file deleted on the server looks to the page.
  """

  @behaviour BnestApp.CodexChat.Ports.AttachmentStore

  @doc "Starts a fresh, empty photo store under the calling test's supervisor."
  def install do
    if GenServer.whereis(__MODULE__), do: ExUnit.Callbacks.stop_supervised!(__MODULE__)

    ExUnit.Callbacks.start_supervised!(%{
      id: __MODULE__,
      start: {Agent, :start_link, [fn -> %{} end, [name: __MODULE__]]}
    })

    :ok
  end

  @doc "The ids of the photos stored for `owner_id`."
  def files(owner_id) do
    Agent.get(__MODULE__, fn photos -> for {{^owner_id, id}, _entry} <- photos, do: id end)
  end

  @doc "Drops the photo `id` of `owner_id`, as a file removed from the server."
  def remove_file(owner_id, id), do: Agent.update(__MODULE__, &Map.delete(&1, {owner_id, id}))

  # The double stages no uploads: a LiveView test that reaches a real staged file uses the file store.
  @impl true
  def read_upload(_path), do: {:error, :enoent}

  @impl true
  def put(owner_id, extension, bytes) do
    id = :crypto.strong_rand_bytes(16) |> Base.encode16(case: :lower)
    Agent.update(__MODULE__, &Map.put(&1, {owner_id, id}, {extension, bytes}))
    {:ok, id}
  end

  @impl true
  def read(owner_id, id, max_bytes) do
    case Agent.get(__MODULE__, &Map.fetch(&1, {owner_id, id})) do
      {:ok, {_extension, bytes}} when byte_size(bytes) <= max_bytes -> {:ok, bytes}
      _missing_or_too_large -> {:error, :not_found}
    end
  end

  @impl true
  def path(owner_id, id) do
    case Agent.get(__MODULE__, &Map.fetch(&1, {owner_id, id})) do
      {:ok, {extension, _bytes}} -> {:ok, "/synthetic/attachments/#{id}.#{extension}"}
      :error -> {:error, :not_found}
    end
  end

  @impl true
  def delete(owner_id, id), do: Agent.update(__MODULE__, &Map.delete(&1, {owner_id, id}))

  @impl true
  def prune(owner_id, keep_ids) do
    Agent.get_and_update(__MODULE__, fn photos ->
      removed = for {{^owner_id, id}, _entry} <- photos, id not in keep_ids, do: id
      {{:ok, length(removed)}, Map.drop(photos, Enum.map(removed, &{owner_id, &1}))}
    end)
  end
end
