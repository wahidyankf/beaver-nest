defmodule BnestApp.Backup.Adapters.FileArtifactStore do
  @moduledoc """
  `BnestApp.Backup.Ports.ArtifactStore` over the local filesystem: destination directories
  and markers, promoted artifacts and their JSON receipts.
  """

  @behaviour BnestApp.Backup.Ports.ArtifactStore

  alias BnestApp.Backup.Domain.Location

  @impl BnestApp.Backup.Ports.ArtifactStore
  def new, do: %{adapter: __MODULE__}

  @impl BnestApp.Backup.Ports.ArtifactStore
  def symlink_in_path?(_store, path) do
    path
    |> Path.split()
    |> Enum.scan(fn segment, prefix -> Path.join(prefix, segment) end)
    |> Enum.any?(fn candidate ->
      match?({:ok, %File.Stat{type: :symlink}}, File.lstat(candidate))
    end)
  end

  @impl BnestApp.Backup.Ports.ArtifactStore
  def prepare_directory(_store, directory) do
    File.mkdir_p!(directory)
    File.chmod!(directory, 0o700)
    :ok
  rescue
    File.Error -> {:error, :unavailable}
  end

  @impl BnestApp.Backup.Ports.ArtifactStore
  def read_marker(_store, directory) do
    with {:ok, bytes} <-
           directory
           |> Location.marker_path()
           |> File.read(),
         {:ok, marker} <- Jason.decode(bytes) do
      {:ok, marker}
    else
      {:error, :enoent} -> {:error, :absent}
      _unreadable -> {:error, :invalid_marker}
    end
  end

  @impl BnestApp.Backup.Ports.ArtifactStore
  def write_marker(_store, directory, marker) do
    path = Location.marker_path(directory)
    temporary = path <> ".partial-" <> random_id()
    File.write!(temporary, Jason.encode!(marker))
    File.chmod!(temporary, 0o600)
    File.rename!(temporary, path)
  end

  @impl BnestApp.Backup.Ports.ArtifactStore
  def remove(_store, path) do
    _result = File.rm(path)
    :ok
  end

  @impl BnestApp.Backup.Ports.ArtifactStore
  def restrict(_store, path), do: File.chmod!(path, 0o600)

  @impl BnestApp.Backup.Ports.ArtifactStore
  def sync(_store, path), do: sync_file!(path)

  @impl BnestApp.Backup.Ports.ArtifactStore
  def promote(_store, from, to), do: File.rename!(from, to)

  @impl BnestApp.Backup.Ports.ArtifactStore
  def digest(_store, path) do
    {:ok, file} =
      path
      |> String.to_charlist()
      |> :file.open([:read, :binary, :raw])

    try do
      file
      |> hash_chunks(:crypto.hash_init(:sha256))
      |> :crypto.hash_final()
      |> Base.encode16(case: :lower)
    after
      :ok = :file.close(file)
    end
  end

  @impl BnestApp.Backup.Ports.ArtifactStore
  def size(_store, path), do: File.stat!(path).size

  @impl BnestApp.Backup.Ports.ArtifactStore
  def regular?(_store, path), do: File.regular?(path)

  # A presence check that reads nothing: a file that exists, of any kind, is not read here.
  @impl BnestApp.Backup.Ports.ArtifactStore
  def exists?(_store, path), do: match?({:ok, _stat}, File.lstat(path))

  # Written beside its path, made private and flushed before the rename, so the receipt
  # appears whole or not at all.
  @impl BnestApp.Backup.Ports.ArtifactStore
  def write_receipt(_store, path, receipt) do
    temporary = path <> ".partial"
    File.write!(temporary, Jason.encode!(receipt))
    File.chmod!(temporary, 0o600)
    sync_file!(temporary)
    File.rename!(temporary, path)
  end

  @impl BnestApp.Backup.Ports.ArtifactStore
  def receipts(_store, directory) do
    directory
    |> Path.join("*.receipt.json")
    |> Path.wildcard()
    |> Enum.flat_map(fn path ->
      with {:ok, bytes} <- File.read(path),
           {:ok, receipt} <- Jason.decode(bytes) do
        [receipt]
      else
        _unreadable -> []
      end
    end)
  end

  defp sync_file!(path) do
    {:ok, file} =
      path
      |> String.to_charlist()
      |> :file.open([:read, :binary])

    :ok = :file.sync(file)
    :ok = :file.close(file)
  end

  defp hash_chunks(file, hash) do
    case :file.read(file, 64 * 1024) do
      {:ok, bytes} -> hash_chunks(file, :crypto.hash_update(hash, bytes))
      :eof -> hash
      {:error, reason} -> raise "backup digest failed: #{inspect(reason)}"
    end
  end

  defp random_id do
    bytes = :crypto.strong_rand_bytes(16)
    Base.url_encode64(bytes, padding: false)
  end
end
