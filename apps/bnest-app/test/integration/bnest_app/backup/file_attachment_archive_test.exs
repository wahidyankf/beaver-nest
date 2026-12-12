defmodule BnestApp.Backup.FileAttachmentArchiveTest do
  # The file adapter runs the shared contract against real files: the live photo folder beside a test database, a
  # previous folder on the same filesystem (hard links) and one under /dev/shm (a different filesystem, so the link
  # fails with EXDEV and the photo is copied).
  use BnestApp.Test.Contracts.AttachmentArchiveContract, async: false

  alias BnestApp.Backup.Adapters.FileAttachmentArchive
  alias BnestApp.Storage
  alias BnestApp.Storage.Domain.Location, as: StorageLocation
  alias BnestApp.TestRuntimeRoot

  @spec fixture(term()) :: term()
  def fixture(_context) do
    runtime = TestRuntimeRoot.create!("file-attachment-archive")
    database_directory = Path.join(runtime.sqlite_path, "database")
    storage_config_path = Path.join(runtime.path, "storage-config/storage.json")
    previous_storage_config = System.get_env("BNEST_STORAGE_CONFIG")
    other_filesystem = Path.join("/dev/shm", "bnest-archive-#{runtime.run_id}")

    System.put_env("BNEST_STORAGE_CONFIG", storage_config_path)
    {:ok, _storage} = Storage.persist_directory(database_directory)
    live_root = StorageLocation.attachments_directory(Storage.database_path())
    destination = Path.join(runtime.path, "destination")
    File.mkdir_p!(destination)
    File.mkdir_p!(other_filesystem)

    on_exit(fn ->
      if previous_storage_config,
        do: System.put_env("BNEST_STORAGE_CONFIG", previous_storage_config),
        else: System.delete_env("BNEST_STORAGE_CONFIG")

      File.rm_rf(other_filesystem)
      TestRuntimeRoot.cleanup!(runtime)
    end)

    archive = Map.put(FileAttachmentArchive.new(), :before_copy, &vanish_hook/1)

    %{
      archive: archive,
      deadline: System.monotonic_time(:millisecond) + 60_000,
      past_deadline: System.monotonic_time(:millisecond) - 1,
      live_root: live_root,
      destination: destination,
      previous_dir: Path.join(database_directory, "previous-attachments"),
      other_filesystem_dir: other_filesystem,
      put_file: &put_file/2,
      put_link: &File.ln_s!(&2, mkdir_parent(&1)),
      put_dir: &File.mkdir_p!/1,
      chmod: &File.chmod!(&1, &2),
      fail_read: &File.chmod!(&1, 0o000),
      vanish_on_copy: &Process.put({:vanish, &1}, true),
      same_file?: &same_file?/2,
      mode_of: &(File.stat!(&1).mode |> Bitwise.band(0o777)),
      exists?: &match?({:ok, _stat}, File.lstat(&1)),
      dir?: &File.dir?/1,
      remove: &File.rm_rf!/1,
      link_failure: fn reason ->
        Map.put(archive, :link, fn _source, _dest -> {:error, reason} end)
      end,
      put_special: &mkfifo/1
    }
  end

  # A photo that vanishes once its copy is about to start, as a visitor's delete would remove it.
  defp vanish_hook(path) do
    if Process.get({:vanish, path}), do: File.rm!(path)
    :ok
  end

  defp put_file(path, bytes) do
    File.mkdir_p!(Path.dirname(path))
    File.write!(path, bytes)
    File.chmod!(path, 0o600)
  end

  defp mkfifo(path) do
    File.mkdir_p!(Path.dirname(path))
    # Test-only: the command needs the runner's PATH and home directory, and it passes no secret.
    {_output, 0} = System.cmd("mkfifo", [path])
    # credo:disable-for-previous-line Credo.Check.Warning.LeakyEnvironment
  end

  defp mkdir_parent(path) do
    File.mkdir_p!(Path.dirname(path))
    path
  end

  defp same_file?(a, b) do
    with {:ok, first} <- File.stat(a), {:ok, second} <- File.stat(b) do
      first.inode == second.inode
    else
      _missing -> false
    end
  end
end
