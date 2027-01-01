defmodule BnestApp.CodexChat.Adapters.AttachmentFiles do
  @moduledoc """
  The `BnestApp.CodexChat.Ports.AttachmentStore` over files beside the SQLite database.

  The root is `codex-attachments` in the database's directory, so each run's test database keeps
  its photos under its own isolated root. Each owner has one directory, named by the SHA-256 of the
  owner's id, so an owner's id never becomes a path. A photo is `<id>.<extension>`, written to a
  temporary name with mode 0600 and then renamed into place, so a reader never sees a partial file.

  Every lookup checks each component with `File.lstat/1`, which does not follow links: the owner's
  directory must be a real directory and the photo a regular file. Every refusal of `read/3` and
  `path/2` is `{:error, :not_found}`. A prune keeps a photo whose file is younger than the minimum age,
  judged by its modification time.
  """

  @behaviour BnestApp.CodexChat.Ports.AttachmentStore

  alias BnestApp.CodexChat.Domain.Attachment
  alias BnestApp.Storage
  alias BnestApp.Storage.Domain.Location

  @extensions Attachment.extensions()
              |> Map.values()
              |> Enum.uniq()

  @impl BnestApp.CodexChat.Ports.AttachmentStore
  def read_upload(path), do: File.read(path)

  # Only an extension the domain allows names a stored file; any other is a caller's error, not a photo.
  @impl BnestApp.CodexChat.Ports.AttachmentStore
  def put(owner_id, extension, bytes) when extension in @extensions do
    dir = owner_directory(owner_id)
    id = BnestApp.Entropy.hex_id()
    final = Path.join(dir, id <> "." <> extension)
    temporary = final <> ".tmp-" <> BnestApp.Entropy.hex_id()

    with :ok <- ensure_directory(dir),
         :ok <- File.write(temporary, bytes),
         :ok <- File.chmod(temporary, 0o600),
         :ok <- File.rename(temporary, final) do
      {:ok, id}
    else
      _failed ->
        _removed = File.rm(temporary)
        {:error, :write_failed}
    end
  end

  @impl BnestApp.CodexChat.Ports.AttachmentStore
  def read(owner_id, id, max_bytes) do
    with {:ok, file} <- locate(owner_id, id),
         {:ok, %File.Stat{type: :regular, size: size}} when size <= max_bytes <- File.lstat(file),
         {:ok, bytes} <- File.read(file) do
      {:ok, bytes}
    else
      _refused -> {:error, :not_found}
    end
  end

  @impl BnestApp.CodexChat.Ports.AttachmentStore
  def path(owner_id, id) do
    case locate(owner_id, id) do
      {:ok, file} -> {:ok, file}
      :error -> {:error, :not_found}
    end
  end

  @impl BnestApp.CodexChat.Ports.AttachmentStore
  def delete(owner_id, id) do
    if Attachment.valid_id?(id) do
      dir = owner_directory(owner_id)
      remove_files(Enum.map(@extensions, &Path.join(dir, id <> "." <> &1)))
    else
      :ok
    end
  end

  # A prune works only inside the owner's real directory. A link there could name files elsewhere, so it is refused
  # and its files are left alone.
  @impl BnestApp.CodexChat.Ports.AttachmentStore
  def prune(owner_id, keep_ids, min_age_seconds) do
    dir = owner_directory(owner_id)

    case File.lstat(dir) do
      {:ok, %File.Stat{type: :directory}} -> prune_directory(dir, keep_ids, min_age_seconds)
      {:error, :enoent} -> {:ok, 0}
      _linked_or_unreadable -> {:error, :write_failed}
    end
  end

  defp prune_directory(dir, keep_ids, min_age_seconds) do
    case File.ls(dir) do
      {:ok, names} ->
        removed = removable_files(dir, names, keep_ids, min_age_seconds)

        case remove_files(removed) do
          :ok -> {:ok, length(removed)}
          {:error, _reason} = error -> error
        end

      {:error, :enoent} ->
        {:ok, 0}

      {:error, _reason} ->
        {:error, :write_failed}
    end
  end

  defp removable_files(dir, names, keep_ids, min_age_seconds) do
    for name <- names,
        [id, extension] <- [String.split(name, ".", parts: 2)],
        extension in @extensions,
        id not in keep_ids,
        Attachment.valid_id?(id),
        old_enough?(Path.join(dir, name), min_age_seconds),
        do: Path.join(dir, name)
  end

  # A photo younger than the minimum age may be another tab's unsent photo, so it is kept. The age is the
  # modification time, which a renamed-in-place file keeps from its write.
  defp old_enough?(file, min_age_seconds) do
    case File.lstat(file, time: :posix) do
      {:ok, %File.Stat{mtime: mtime}} -> System.os_time(:second) - mtime >= min_age_seconds
      {:error, _reason} -> false
    end
  end

  # A file that is already gone is removed. Any other failure stops the removal and is reported, so the caller can
  # log it.
  defp remove_files(files) do
    Enum.reduce_while(files, :ok, fn file, :ok ->
      case File.rm(file) do
        :ok -> {:cont, :ok}
        {:error, :enoent} -> {:cont, :ok}
        {:error, _reason} -> {:halt, {:error, :write_failed}}
      end
    end)
  end

  @doc "The ids of the photos kept for `owner_id`, for tests that inspect the store."
  @spec files(String.t()) :: [String.t()]
  def files(owner_id) do
    dir = owner_directory(owner_id)

    case File.ls(dir) do
      {:ok, names} ->
        for name <- names,
            [id, extension] <- [String.split(name, ".", parts: 2)],
            extension in @extensions,
            Attachment.valid_id?(id),
            match?(
              {:ok, %File.Stat{type: :regular}},
              dir
              |> Path.join(name)
              |> File.lstat()
            ),
            do: id

      {:error, _reason} ->
        []
    end
  end

  # One photo's file for `owner_id`, or `:error` when the id is malformed or no regular file holds it.
  defp locate(owner_id, id) do
    if Attachment.valid_id?(id) do
      dir = owner_directory(owner_id)

      with {:ok, %File.Stat{type: :directory}} <- File.lstat(dir),
           {:ok, file} <- find_regular(dir, id) do
        {:ok, file}
      else
        _missing -> :error
      end
    else
      :error
    end
  end

  defp find_regular(dir, id) do
    Enum.find_value(@extensions, :error, fn extension ->
      file = Path.join(dir, id <> "." <> extension)

      case File.lstat(file) do
        {:ok, %File.Stat{type: :regular}} -> {:ok, file}
        _other -> nil
      end
    end)
  end

  # Creates the owner's directory as private, and refuses one that is a link or not a directory.
  defp ensure_directory(dir) do
    with :ok <- File.mkdir_p(root()),
         :ok <- File.mkdir_p(dir),
         {:ok, %File.Stat{type: :directory}} <- File.lstat(dir),
         :ok <- File.chmod(dir, 0o700) do
      :ok
    else
      _refused -> :error
    end
  end

  defp owner_directory(owner_id) do
    hash = :crypto.hash(:sha256, owner_id)
    digest = Base.encode16(hash, case: :lower)
    Path.join(root(), digest)
  end

  defp root, do: Location.attachments_directory(Storage.database_path())
end
