defmodule BnestApp.Backup.Ports.AttachmentArchive do
  @moduledoc """
  The chat photos a backup keeps beside its artifact: the live photo folder measured, staged into a backup's partial
  folder, promoted, removed, inspected and listed. Paths are absolute, and every callback takes the store handle first.
  A photo is `<owner>/<id>.<extension>`; `stage/4` copies only names `BnestApp.Backup.Domain.Receipt` accepts, and
  `inspect_dir/2` accepts only that shape.

    * `measure/2` counts every valid live photo that `previous` (the newest owned backup's photo folder, or nil) does
      not already hold: a photo it holds is hard-linked and takes no room. `{:error, :unmeasurable}` when the live
      folder cannot be read.
    * `stage/4` builds `partial`: each photo that `previous` (the newest owned backup's photo folder, or nil) holds
      is hard-linked, the rest copied. It stops with `:timeout` once `deadline` (a monotonic millisecond) passes,
      and removes `partial` on every failure, so nothing is left behind.
    * `sync/2` flushes a staged folder's files and folders to disk, and `{:error, :io_failed}` when it cannot.
    * `promote/3` renames a staged folder into place, and only after `sync/2` has flushed it.
    * `remove/3` deletes a folder or file inside `destination`. It refuses a symbolic link and any path outside
      `destination` with `{:error, :refused}`, and never follows a link.
    * `inspect_dir/2` counts a folder as staged. `:absent` when missing, `:invalid` for any entry not as staged.
    * `photo_dirs/2` names the photo folders of `destination` whose names a backup writes.
  """

  @type handle :: %{required(:adapter) => module(), optional(atom()) => term()}
  @type counts :: %{files: non_neg_integer(), bytes: non_neg_integer()}

  @callback new() :: handle()
  @callback measure(handle(), previous :: String.t() | nil) ::
              {:ok, counts()} | {:error, :unmeasurable}
  @callback stage(
              handle(),
              partial :: String.t(),
              previous :: String.t() | nil,
              deadline :: integer()
            ) ::
              {:ok, counts()} | {:error, :io_failed | :timeout}
  @callback sync(handle(), path :: String.t()) :: :ok | {:error, :io_failed}
  @callback promote(handle(), from :: String.t(), to :: String.t()) :: :ok
  @callback remove(handle(), path :: String.t(), destination :: String.t()) ::
              :ok | {:error, :refused}
  @callback inspect_dir(handle(), dir :: String.t()) ::
              {:ok, counts()} | {:error, :absent | :invalid}
  @callback photo_dirs(handle(), destination :: String.t()) :: [String.t()]

  @spec measure(handle(), String.t() | nil) :: {:ok, counts()} | {:error, :unmeasurable}
  def measure(archive, previous), do: archive.adapter.measure(archive, previous)

  @spec stage(handle(), String.t(), String.t() | nil, integer()) ::
          {:ok, counts()} | {:error, :io_failed | :timeout}
  def stage(archive, partial, previous, deadline),
    do: archive.adapter.stage(archive, partial, previous, deadline)

  @spec sync(handle(), String.t()) :: :ok | {:error, :io_failed}
  def sync(archive, path), do: archive.adapter.sync(archive, path)

  @spec promote(handle(), String.t(), String.t()) :: :ok
  def promote(archive, from, to), do: archive.adapter.promote(archive, from, to)

  @spec remove(handle(), String.t(), String.t()) :: :ok | {:error, :refused}
  def remove(archive, path, destination), do: archive.adapter.remove(archive, path, destination)

  @spec inspect_dir(handle(), String.t()) :: {:ok, counts()} | {:error, :absent | :invalid}
  def inspect_dir(archive, dir), do: archive.adapter.inspect_dir(archive, dir)

  @spec photo_dirs(handle(), String.t()) :: [String.t()]
  def photo_dirs(archive, destination), do: archive.adapter.photo_dirs(archive, destination)
end
