defmodule BnestApp.Test.InMemory.AttachmentStore do
  @moduledoc """
  A `BnestApp.CodexChat.Ports.AttachmentStore` double. It writes no file: each photo is an entry of
  an Agent the test installs under its own supervisor, keyed by owner and id. Every photo is stored by
  the test that runs, so its age is zero: a prune of the double removes a photo only when the minimum
  age is zero. The file store proves the age rule on real modification times. The Agent also counts
  the photo reads (`read/3` and `path/2`), so a test can prove a render reads no photo.
  `remove_file/2` drops a photo the way a file deleted on the server looks to the page.
  """

  @behaviour BnestApp.CodexChat.Ports.AttachmentStore

  @doc "Starts a fresh, empty photo store under the calling test's supervisor."
  @spec install() :: term()
  def install do
    if GenServer.whereis(__MODULE__), do: ExUnit.Callbacks.stop_supervised!(__MODULE__)

    ExUnit.Callbacks.start_supervised!(%{
      id: __MODULE__,
      start:
        {Agent, :start_link,
         [fn -> %{photos: %{}, reads: 0, uploads: %{}} end, [name: __MODULE__]]}
    })

    :ok
  end

  @doc "The ids of the photos stored for `owner_id`."
  @spec files(String.t()) :: term()
  def files(owner_id) do
    Agent.get(__MODULE__, fn %{photos: photos} ->
      for {{^owner_id, id}, _entry} <- photos, do: id
    end)
  end

  @doc "Drops the photo `id` of `owner_id`, as a file removed from the server."
  @spec remove_file(String.t(), String.t()) :: term()
  def remove_file(owner_id, id), do: delete_photo(owner_id, id)

  @doc "The photo reads counted since the last `reset_reads/0`."
  @spec reads() :: term()
  def reads, do: Agent.get(__MODULE__, & &1.reads)

  @doc "Starts the read count again at zero."
  @spec reset_reads() :: term()
  def reset_reads, do: Agent.update(__MODULE__, &%{&1 | reads: 0})

  @doc """
  Stages `bytes` as an uploaded file at a synthetic path and returns the
  path, so a controller test can hand the double a `Plug.Upload` without
  touching a filesystem the unit layer may not access.
  """
  @spec stage_upload(binary()) :: String.t()
  def stage_upload(bytes) do
    path = "/synthetic/uploads/#{BnestApp.Entropy.hex_id()}"
    :ok = Agent.update(__MODULE__, fn state -> put_in(state.uploads[path], bytes) end)
    path
  end

  @impl true
  def read_upload(path) do
    case Agent.get(__MODULE__, fn state -> state.uploads[path] end) do
      bytes when is_binary(bytes) -> {:ok, bytes}
      nil -> {:error, :enoent}
    end
  end

  @impl true
  def put(owner_id, extension, bytes) do
    id = :crypto.strong_rand_bytes(16) |> Base.encode16(case: :lower)

    Agent.update(
      __MODULE__,
      &update_photos(&1, fn photos -> Map.put(photos, {owner_id, id}, {extension, bytes}) end)
    )

    {:ok, id}
  end

  @impl true
  def read(owner_id, id, max_bytes) do
    case lookup(owner_id, id) do
      {:ok, {_extension, bytes}} when byte_size(bytes) <= max_bytes -> {:ok, bytes}
      _missing_or_too_large -> {:error, :not_found}
    end
  end

  @impl true
  def path(owner_id, id) do
    case lookup(owner_id, id) do
      {:ok, {extension, _bytes}} -> {:ok, "/synthetic/attachments/#{id}.#{extension}"}
      :error -> {:error, :not_found}
    end
  end

  @impl true
  def delete(owner_id, id), do: delete_photo(owner_id, id)

  @impl true
  def prune(owner_id, keep_ids, min_age_seconds) do
    Agent.get_and_update(__MODULE__, fn %{photos: photos} = state ->
      removed =
        for {{^owner_id, id}, _entry} <- photos,
            id not in keep_ids,
            min_age_seconds == 0,
            do: id

      state = update_photos(state, &Map.drop(&1, Enum.map(removed, fn id -> {owner_id, id} end)))
      {{:ok, length(removed)}, state}
    end)
  end

  # A photo lookup counts as a read, whether or not the photo exists.
  defp lookup(owner_id, id) do
    Agent.get_and_update(__MODULE__, fn %{photos: photos, reads: reads} = state ->
      {Map.fetch(photos, {owner_id, id}), %{state | reads: reads + 1}}
    end)
  end

  defp delete_photo(owner_id, id) do
    Agent.update(
      __MODULE__,
      &update_photos(&1, fn photos -> Map.delete(photos, {owner_id, id}) end)
    )
  end

  defp update_photos(state, change), do: %{state | photos: change.(state.photos)}
end
