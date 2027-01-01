defmodule BnestApp.Backup.Adapters.FileAttachmentArchive do
  @moduledoc """
  `BnestApp.Backup.Ports.AttachmentArchive` over the local filesystem. The live photo folder is
  `codex-attachments` beside the live database, named by `BnestApp.Storage.Domain.Location`.

  Listing uses `lstat`, so a symbolic link is never followed: an owner folder or a photo that is a link, or any
  name that is not an owner or photo name, is skipped while listing. A staged folder is owner-only (folders 0700,
  photos 0600) as written; modes are not checked again when a folder is inspected. A photo that `previous` holds
  is hard-linked (photos are immutable). Any failure to link, whatever the error, falls back to a copy from the
  live folder. A photo that vanishes before its copy starts is skipped, so the backup holds the photos that were
  still there when it read them. Every POSIX failure from listing or staging is reported as `:io_failed`.

  `:before_copy`, an optional key of the handle, runs with the live path just before a copy, and `:link` replaces
  `File.ln/2`; both exist so tests can inject a vanishing photo or a failing link. Production handles set neither.
  """

  @behaviour BnestApp.Backup.Ports.AttachmentArchive

  alias BnestApp.Backup.Domain.Receipt
  alias BnestApp.Storage
  alias BnestApp.Storage.Domain.Location

  @impl BnestApp.Backup.Ports.AttachmentArchive
  def new, do: %{adapter: __MODULE__}

  @impl BnestApp.Backup.Ports.AttachmentArchive
  def measure(_archive, previous) do
    case live_entries() do
      {:ok, entries} -> {:ok, sum(Enum.reject(entries, &linked?(previous, &1)))}
      {:error, _reason} -> {:error, :unmeasurable}
    end
  end

  @impl BnestApp.Backup.Ports.AttachmentArchive
  def stage(archive, partial, previous, deadline) do
    with {:ok, entries} <- live_entries(),
         :ok <- make_dir(partial, 0o700),
         {:ok, counts} <- copy_entries(archive, entries, partial, previous, deadline) do
      {:ok, counts}
    else
      {:error, reason} ->
        # Nothing is left behind: a failed stage removes the folder it made, whatever stopped it.
        _removed = remove_tree(partial)
        {:error, reason}
    end
  end

  @impl BnestApp.Backup.Ports.AttachmentArchive
  def promote(_archive, from, to) do
    File.rename!(from, to)
    :ok
  end

  # Flushes a staged folder before it is promoted. Each file and folder is flushed on its own descriptor, so a
  # promoted folder's contents and names are on disk before a receipt names it.
  @impl BnestApp.Backup.Ports.AttachmentArchive
  def sync(_archive, path) do
    case sync_tree(path) do
      :ok -> :ok
      {:error, _reason} -> {:error, :io_failed}
    end
  end

  @impl BnestApp.Backup.Ports.AttachmentArchive
  def remove(_archive, path, destination) do
    expanded = Path.expand(path)

    if Path.dirname(expanded) == Path.expand(destination) and
         expanded
         |> Path.basename()
         |> Receipt.attachments_dir_name?(),
       do: remove_entry(expanded),
       else: {:error, :refused}
  end

  @impl BnestApp.Backup.Ports.AttachmentArchive
  def inspect_dir(_archive, dir) do
    case File.lstat(dir) do
      {:error, :enoent} ->
        {:error, :absent}

      {:ok, %File.Stat{type: :directory}} ->
        inspect_owners(dir)

      _other ->
        {:error, :invalid}
    end
  end

  @impl BnestApp.Backup.Ports.AttachmentArchive
  def photo_dirs(_archive, destination) do
    case File.ls(destination) do
      {:ok, names} ->
        names
        |> Enum.filter(&Receipt.attachments_dir_name?/1)
        |> Enum.sort()

      {:error, _reason} ->
        []
    end
  end

  # --- live folder --------------------------------------------------------------------------------

  defp live_root, do: Location.attachments_directory(Storage.database_path())

  # The live photos as {owner_dir, name, path, bytes}, owner-sorted. A missing folder holds none; a folder that is not
  # a real directory, or an owner folder that cannot be read, is an error.
  defp live_entries do
    root = live_root()

    case File.lstat(root) do
      {:error, :enoent} ->
        {:ok, []}

      {:ok, %File.Stat{type: :directory}} ->
        list_owners(root)

      _other ->
        {:error, :io_failed}
    end
  end

  defp list_owners(root) do
    with {:ok, names} <- list_entries(root) do
      names
      |> Enum.filter(&Receipt.photo_owner_name?/1)
      |> Enum.sort()
      |> Enum.reduce_while({:ok, []}, &collect_owner(root, &1, &2))
    end
  end

  defp collect_owner(root, owner, {:ok, acc}) do
    case owner_photos(owner, Path.join(root, owner)) do
      {:ok, photos} -> {:cont, {:ok, acc ++ photos}}
      {:skip, _reason} -> {:cont, {:ok, acc}}
      {:error, reason} -> {:halt, {:error, reason}}
    end
  end

  defp owner_photos(owner, owner_dir) do
    case File.lstat(owner_dir) do
      {:ok, %File.Stat{type: :directory}} -> list_photos(owner, owner_dir)
      _link_or_other -> {:skip, :not_a_folder}
    end
  end

  defp list_photos(owner, owner_dir) do
    case list_entries(owner_dir) do
      {:ok, names} ->
        {:ok,
         names
         |> Enum.sort()
         |> Enum.flat_map(&photo_entry(owner, owner_dir, &1))}

      {:error, _reason} ->
        {:error, :io_failed}
    end
  end

  defp photo_entry(owner, owner_dir, name) do
    path = Path.join(owner_dir, name)

    with true <- Receipt.photo_name?(name),
         {:ok, %File.Stat{type: :regular, size: bytes}} <- File.lstat(path) do
      [%{owner: owner, name: name, path: path, bytes: bytes}]
    else
      _not_a_photo -> []
    end
  end

  # Every failure to list a folder is one closed reason, whatever the POSIX cause.
  defp list_entries(path) do
    case File.ls(path) do
      {:ok, names} -> {:ok, names}
      {:error, _reason} -> {:error, :io_failed}
    end
  end

  defp sum(entries) do
    %{
      files: length(entries),
      bytes:
        entries
        |> Enum.map(& &1.bytes)
        |> Enum.sum()
    }
  end

  # --- staging -------------------------------------------------------------------------------------

  defp copy_entries(archive, entries, partial, previous, deadline) do
    Enum.reduce_while(entries, {:ok, %{files: 0, bytes: 0}}, fn entry, {:ok, counts} ->
      if System.monotonic_time(:millisecond) > deadline,
        do: {:halt, {:error, :timeout}},
        else: copy_entry(archive, entry, partial, previous, counts)
    end)
  end

  defp copy_entry(archive, entry, partial, previous, counts) do
    case place(archive, entry, partial, previous) do
      {:ok, bytes} -> {:cont, {:ok, %{files: counts.files + 1, bytes: counts.bytes + bytes}}}
      :vanished -> {:cont, {:ok, counts}}
      {:error, reason} -> {:halt, {:error, reason}}
    end
  end

  defp place(archive, entry, partial, previous) do
    dest_dir = Path.join(partial, entry.owner)
    dest = Path.join(dest_dir, entry.name)

    with :ok <- make_dir(dest_dir, 0o700) do
      case link_from_previous(archive, previous, entry, dest) do
        :ok -> stored_bytes(dest)
        :unavailable -> copy_from_live(archive, entry, dest)
      end
    end
  end

  # A photo the previous folder holds is linked when the link succeeds. Any failure (another filesystem, an
  # unsupported link, a permission, a limit on links) is not fatal: the photo is copied from the live folder.
  defp link_from_previous(_archive, nil, _entry, _dest), do: :unavailable

  defp link_from_previous(archive, previous, entry, dest) do
    source = Path.join([previous, entry.owner, entry.name])
    link = Map.get(archive, :link, &File.ln/2)

    case File.lstat(source) do
      {:ok, %File.Stat{type: :regular}} ->
        case link.(source, dest) do
          :ok -> :ok
          {:error, _reason} -> :unavailable
        end

      _missing_or_link ->
        :unavailable
    end
  end

  # A photo the previous folder already holds is linked for free, so it takes no room in a new backup.
  defp linked?(nil, _entry), do: false

  defp linked?(previous, entry) do
    path = Path.join([previous, entry.owner, entry.name])
    match?({:ok, %File.Stat{type: :regular}}, File.lstat(path))
  end

  defp copy_from_live(archive, entry, dest) do
    if hook = Map.get(archive, :before_copy), do: hook.(entry.path)

    case File.cp(entry.path, dest) do
      :ok ->
        case File.chmod(dest, 0o600) do
          :ok -> stored_bytes(dest)
          {:error, _reason} -> {:error, :io_failed}
        end

      {:error, :enoent} ->
        # The photo vanished between listing and copy: nothing of it is kept.
        _removed = File.rm(dest)
        :vanished

      {:error, _reason} ->
        {:error, :io_failed}
    end
  end

  defp stored_bytes(dest) do
    case File.lstat(dest) do
      {:ok, %File.Stat{type: :regular, size: bytes}} -> {:ok, bytes}
      _other -> {:error, :io_failed}
    end
  end

  defp make_dir(path, mode) do
    case File.mkdir(path) do
      :ok -> chmod_dir(path, mode)
      {:error, :eexist} -> chmod_dir(path, mode)
      {:error, _reason} -> {:error, :io_failed}
    end
  end

  defp chmod_dir(path, mode) do
    path
    |> File.chmod(mode)
    |> ok_or_io_failed()
  end

  defp ok_or_io_failed(:ok), do: :ok
  defp ok_or_io_failed({:error, _reason}), do: {:error, :io_failed}

  # --- flushing ---------------------------------------------------------------------------------

  # Only files are flushed: Erlang cannot open a directory for a flush (`:eisdir` on Linux), so a folder's own
  # entries are not flushed. Each photo's contents are, which is what a receipt vouches for.
  defp sync_tree(path) do
    case File.lstat(path) do
      {:ok, %File.Stat{type: :directory}} ->
        with {:ok, names} <- File.ls(path), do: sync_all(Enum.map(names, &Path.join(path, &1)))

      {:ok, %File.Stat{type: :regular}} ->
        sync_path(path)

      {:ok, _other} ->
        {:error, :invalid}

      {:error, reason} ->
        {:error, reason}
    end
  end

  defp sync_all(paths) do
    Enum.reduce_while(paths, :ok, fn path, :ok ->
      case sync_tree(path) do
        :ok -> {:cont, :ok}
        {:error, reason} -> {:halt, {:error, reason}}
      end
    end)
  end

  defp sync_path(path) do
    opened =
      path
      |> String.to_charlist()
      |> :file.open([:read, :raw])

    case opened do
      {:ok, fd} ->
        result = :file.sync(fd)
        :ok = :file.close(fd)
        result

      {:error, reason} ->
        {:error, reason}
    end
  end

  # --- removal and inspection ----------------------------------------------------------------------

  # A symbolic link is refused and never followed; a folder is removed entry by entry, each link removed as a link.
  defp remove_entry(path) do
    case File.lstat(path) do
      {:error, :enoent} -> :ok
      {:ok, %File.Stat{type: :symlink}} -> {:error, :refused}
      {:ok, _entry} -> if(remove_tree(path) == :ok, do: :ok, else: {:error, :refused})
    end
  end

  defp remove_tree(path) do
    case File.lstat(path) do
      {:error, :enoent} ->
        :ok

      {:ok, %File.Stat{type: :directory}} ->
        with {:ok, names} <- File.ls(path),
             :ok <- remove_all(Enum.map(names, &Path.join(path, &1))) do
          File.rmdir(path)
        end

      {:ok, _file_or_link} ->
        File.rm(path)

      {:error, reason} ->
        {:error, reason}
    end
  end

  defp remove_all(paths) do
    Enum.reduce_while(paths, :ok, fn path, :ok ->
      case remove_tree(path) do
        :ok -> {:cont, :ok}
        {:error, reason} -> {:halt, {:error, reason}}
      end
    end)
  end

  defp inspect_owners(dir) do
    case File.ls(dir) do
      {:ok, names} ->
        Enum.reduce_while(names, {:ok, %{files: 0, bytes: 0}}, &inspect_owner_entry(dir, &1, &2))

      {:error, _reason} ->
        {:error, :invalid}
    end
  end

  defp inspect_owner_entry(dir, name, {:ok, counts}) do
    case owner_counts(Path.join(dir, name), name) do
      {:ok, owner} -> {:cont, {:ok, add_counts(counts, owner)}}
      :invalid -> {:halt, {:error, :invalid}}
    end
  end

  defp owner_counts(owner_dir, name) do
    with true <- Receipt.photo_owner_name?(name),
         {:ok, %File.Stat{type: :directory}} <- File.lstat(owner_dir),
         {:ok, names} <- File.ls(owner_dir) do
      sum_photos(owner_dir, names)
    else
      _invalid -> :invalid
    end
  end

  defp sum_photos(owner_dir, names) do
    reduced =
      Enum.reduce_while(names, {:ok, %{files: 0, bytes: 0}}, &add_photo_count(owner_dir, &1, &2))

    case reduced do
      {:ok, counts} -> {:ok, counts}
      _invalid -> :invalid
    end
  end

  defp add_photo_count(owner_dir, photo, {:ok, counts}) do
    case photo_counts(Path.join(owner_dir, photo), photo) do
      {:ok, bytes} -> {:cont, {:ok, add_counts(counts, %{files: 1, bytes: bytes})}}
      :invalid -> {:halt, :invalid}
    end
  end

  defp photo_counts(path, name) do
    case File.lstat(path) do
      {:ok, %File.Stat{type: :regular, size: bytes}} ->
        if Receipt.photo_name?(name), do: {:ok, bytes}, else: :invalid

      _link_or_other ->
        :invalid
    end
  end

  defp add_counts(counts, other),
    do: %{files: counts.files + other.files, bytes: counts.bytes + other.bytes}
end
