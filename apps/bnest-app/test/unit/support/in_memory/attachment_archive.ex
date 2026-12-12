defmodule BnestApp.Test.InMemory.AttachmentArchive do
  @moduledoc """
  An Agent-backed `BnestApp.Backup.Ports.AttachmentArchive` over a path-keyed fake file system: files, folders and
  symbolic links are terms keyed by absolute path, each file with its mode and an inode number that a hard link
  shares. It reaches no disk. A previous folder under `/other-fs/` stands for a folder on another filesystem, where a
  hard link fails with `:exdev`, as the file adapter's fallback is proven against a real one.

  The unit layer configures this module as Backup's `:attachment_archive`. `install/0` starts a fresh store under the
  calling test's supervisor, and `new/0` serves it. The seams `put_file/4`, `put_link/2`, `put_dir/2`, `chmod/3`,
  `fail_read/2`, `vanish_on_copy/2`, `same_file?/3`, `mode_of/2`, `exists?/2`, `dir?/2` and `remove/2` stand for
  what a test puts on disk.
  """

  @behaviour BnestApp.Backup.Ports.AttachmentArchive

  alias BnestApp.Backup.Domain.Receipt

  @live_root "/in-memory/codex-attachments"

  @doc "The live photo folder this double reads, as the file adapter reads the database's beside folder."
  @spec live_root() :: term()
  def live_root, do: @live_root

  @doc """
  Starts a fresh store under the calling test's supervisor, replacing one installed before, and returns its handle.
  The fake clock is `:clock` (milliseconds, nil by default): a copy whose deadline the clock has passed times out, and
  with no clock no copy times out. The archive reads no real time.
  """
  @spec install(keyword()) :: term()
  def install(opts \\ []) do
    clock = Keyword.get(opts, :clock)
    if GenServer.whereis(__MODULE__), do: ExUnit.Callbacks.stop_supervised!(__MODULE__)

    ExUnit.Callbacks.start_supervised!(%{
      id: __MODULE__,
      start: {Agent, :start_link, [fn -> %{empty() | clock: clock} end, [name: __MODULE__]]}
    })

    new()
  end

  @impl true
  def new do
    case GenServer.whereis(__MODULE__) do
      nil ->
        raise ArgumentError,
              "no in-memory attachment archive is installed; call #{inspect(__MODULE__)}.install/0 first"

      pid ->
        %{adapter: __MODULE__, pid: pid}
    end
  end

  # --- test seams -------------------------------------------------------------------------------

  @spec put_file(map(), String.t(), term(), term()) :: term()
  def put_file(%{pid: pid}, path, bytes, mode \\ 0o600) do
    Agent.update(pid, fn state ->
      {inode, state} = next_inode(state)
      put_in(state.files[path], %{bytes: byte_size(bytes), mode: mode, inode: inode})
    end)
  end

  @spec put_link(map(), String.t(), term()) :: term()
  def put_link(%{pid: pid}, path, _target),
    do: Agent.update(pid, &%{&1 | links: MapSet.put(&1.links, path)})

  @spec put_dir(map(), String.t()) :: term()
  def put_dir(%{pid: pid}, path), do: Agent.update(pid, &put_in(&1.dirs[path], 0o700))

  @spec chmod(map(), String.t(), term()) :: term()
  def chmod(%{pid: pid}, path, mode) do
    Agent.update(pid, fn state ->
      cond do
        Map.has_key?(state.files, path) -> put_in(state.files[path].mode, mode)
        Map.has_key?(state.dirs, path) -> put_in(state.dirs[path], mode)
        true -> state
      end
    end)
  end

  @spec fail_read(map(), String.t()) :: term()
  def fail_read(%{pid: pid}, path),
    do: Agent.update(pid, &%{&1 | failing: MapSet.put(&1.failing, path)})

  @spec vanish_on_copy(map(), String.t()) :: term()
  def vanish_on_copy(%{pid: pid}, path),
    do: Agent.update(pid, &%{&1 | vanishing: MapSet.put(&1.vanishing, path)})

  @spec same_file?(map(), term(), term()) :: boolean()
  def same_file?(%{pid: pid}, a, b) do
    Agent.get(pid, fn state ->
      match?(%{inode: inode} when is_integer(inode), state.files[a]) and
        state.files[a].inode == state.files[b][:inode]
    end)
  end

  @spec mode_of(map(), String.t()) :: term()
  def mode_of(%{pid: pid}, path) do
    Agent.get(pid, fn state ->
      cond do
        Map.has_key?(state.files, path) -> state.files[path].mode
        Map.has_key?(state.dirs, path) -> state.dirs[path]
        true -> nil
      end
    end)
  end

  @spec exists?(map(), String.t()) :: boolean()
  def exists?(%{pid: pid}, path) do
    Agent.get(pid, fn state ->
      Map.has_key?(state.files, path) or Map.has_key?(state.dirs, path) or
        MapSet.member?(state.links, path)
    end)
  end

  @spec dir?(map(), String.t()) :: boolean()
  def dir?(%{pid: pid}, path), do: Agent.get(pid, &Map.has_key?(&1.dirs, path))

  @spec remove(map(), String.t()) :: term()
  def remove(%{pid: pid}, path), do: Agent.update(pid, &delete_tree(&1, path))

  @spec fail_links(map(), term()) :: term()
  def fail_links(%{pid: pid}, reason), do: Agent.update(pid, &%{&1 | link_error: reason})
  @spec fail_sync(map()) :: term()
  def fail_sync(%{pid: pid}), do: Agent.update(pid, &%{&1 | sync_failing: true})
  @spec fail_measure(map()) :: term()
  def fail_measure(%{pid: pid}), do: Agent.update(pid, &%{&1 | measure_failing: true})
  @spec fail_stage(map(), term()) :: term()
  def fail_stage(%{pid: pid}, reason), do: Agent.update(pid, &%{&1 | stage_failure: reason})

  @spec put_special(map(), String.t()) :: term()
  def put_special(%{pid: pid}, path),
    do: Agent.update(pid, &%{&1 | specials: MapSet.put(&1.specials, path)})

  @spec events(map()) :: term()
  def events(%{pid: pid}), do: Agent.get(pid, &Enum.reverse(&1.events))

  # --- port ------------------------------------------------------------------------------------

  @impl true
  def measure(%{pid: pid}, previous) do
    Agent.get(pid, fn state ->
      if state.measure_failing,
        do: {:error, :unmeasurable},
        else: {:ok, measured(state, previous)}
    end)
  end

  defp measured(state, previous) do
    entries =
      state
      |> live_entries()
      |> Enum.reject(fn path ->
        [owner, name] = String.split(relative(path, @live_root), "/")
        linkable?(state, previous, owner, name)
      end)

    %{files: length(entries), bytes: Enum.sum(Enum.map(entries, &state.files[&1].bytes))}
  end

  @impl true
  def stage(%{pid: pid}, partial, previous, deadline) do
    Agent.get_and_update(pid, fn state ->
      case state.stage_failure do
        nil -> stage_copy(state, partial, previous, deadline)
        reason -> {{:error, reason}, state}
      end
    end)
  end

  defp stage_copy(state, partial, previous, deadline) do
    state = put_in(state.dirs[partial], 0o700)

    case copy_entries(state, live_entries(state), partial, previous, deadline) do
      {:ok, counts, state} -> {{:ok, counts}, record(state, {:stage, partial})}
      {:error, reason, state} -> {{:error, reason}, delete_tree(state, partial)}
    end
  end

  @impl true
  def promote(%{pid: pid}, from, to) do
    Agent.update(pid, fn state ->
      state = %{
        state
        | files: rename_keys(state.files, from, to),
          dirs: rename_keys(state.dirs, from, to),
          links: MapSet.new(Enum.map(state.links, &rename(&1, from, to)))
      }

      record(state, {:promote, from, to})
    end)
  end

  @impl true
  def sync(%{pid: pid}, path) do
    Agent.get_and_update(pid, fn state ->
      if state.sync_failing or not Map.has_key?(state.dirs, path),
        do: {{:error, :io_failed}, state},
        else: {:ok, record(state, {:sync, path})}
    end)
  end

  @impl true
  def remove(%{pid: pid}, path, destination) do
    Agent.get_and_update(pid, fn state ->
      cond do
        not Receipt.attachments_dir_name?(name_of(path)) -> {{:error, :refused}, state}
        dir_of(path) != destination -> {{:error, :refused}, state}
        MapSet.member?(state.links, path) -> {{:error, :refused}, state}
        true -> {:ok, delete_tree(state, path)}
      end
    end)
  end

  @impl true
  def inspect_dir(%{pid: pid}, dir) do
    Agent.get(pid, fn state ->
      if Map.has_key?(state.dirs, dir),
        do: inspect_children(state, dir),
        else: {:error, :absent}
    end)
  end

  @impl true
  def photo_dirs(%{pid: pid}, destination) do
    Agent.get(pid, fn state ->
      state.dirs
      |> Map.keys()
      |> Enum.filter(&(dir_of(&1) == destination))
      |> Enum.map(&name_of/1)
      |> Enum.filter(&Receipt.attachments_dir_name?/1)
      |> Enum.sort()
    end)
  end

  # --- internals -------------------------------------------------------------------------------

  defp empty,
    do: %{
      files: %{},
      dirs: %{},
      links: MapSet.new(),
      failing: MapSet.new(),
      vanishing: MapSet.new(),
      inode: 0,
      clock: nil,
      link_error: nil,
      sync_failing: false,
      measure_failing: false,
      stage_failure: nil,
      specials: MapSet.new(),
      events: []
    }

  defp next_inode(state), do: {state.inode + 1, %{state | inode: state.inode + 1}}

  # The live photos: regular files two levels under the live folder, with names the domain accepts.
  defp live_entries(state) do
    state.files
    |> Map.keys()
    |> Enum.filter(&live_photo?/1)
    |> Enum.sort()
  end

  defp live_photo?(path) do
    case String.split(relative(path, @live_root), "/") do
      [owner, name] -> Receipt.photo_owner_name?(owner) and Receipt.photo_name?(name)
      _outside_or_other -> false
    end
  end

  # The clock is nil unless a test sets one, so no copy times out by default. Deadlines the
  # facade passes are monotonic-clock values, which a fixed fake clock must not be compared with.
  defp timed_out?(nil, _deadline), do: false
  defp timed_out?(clock, deadline), do: clock > deadline

  defp copy_entries(state, entries, partial, previous, deadline) do
    Enum.reduce_while(entries, {:ok, %{files: 0, bytes: 0}, state}, fn path,
                                                                       {:ok, counts, state} ->
      [owner, name] = String.split(relative(path, @live_root), "/")
      owner_dir = join(partial, owner)
      dest = join(owner_dir, name)
      state = put_in(state.dirs[owner_dir], 0o700)

      cond do
        timed_out?(state.clock, deadline) ->
          {:halt, {:error, :timeout, state}}

        MapSet.member?(state.failing, path) or MapSet.member?(state.failing, dir_of(path)) ->
          {:halt, {:error, :io_failed, state}}

        MapSet.member?(state.vanishing, path) ->
          {:cont, {:ok, counts, delete_tree(state, path)}}

        linkable?(state, previous, owner, name) ->
          state = put_in(state.files[dest], state.files[join([previous, owner, name])])
          {:cont, {:ok, add(counts, state.files[dest].bytes), state}}

        true ->
          source = state.files[path]
          {inode, state} = next_inode(state)
          state = put_in(state.files[dest], %{bytes: source.bytes, mode: 0o600, inode: inode})
          {:cont, {:ok, add(counts, source.bytes), state}}
      end
    end)
  end

  # A previous folder on another filesystem refuses the hard link (`:exdev`), and a link that fails for any other
  # reason (`fail_links/2`) is copied too, so the photo is copied instead of linked.
  defp linkable?(state, previous, owner, name),
    do:
      link_possible?(previous) and is_nil(state.link_error) and
        Map.has_key?(state.files, join([previous, owner, name]))

  defp link_possible?(nil), do: false
  defp link_possible?("/other-fs/" <> _rest), do: false
  defp link_possible?(_previous), do: true

  defp record(state, event), do: %{state | events: [event | state.events]}

  defp add(counts, bytes), do: %{files: counts.files + 1, bytes: counts.bytes + bytes}

  defp inspect_children(state, dir) do
    children = children(state, dir)

    Enum.reduce_while(children, {:ok, %{files: 0, bytes: 0}}, fn {name, kind}, {:ok, counts} ->
      path = join(dir, name)

      if kind == :dir and Receipt.photo_owner_name?(name),
        do: merge_owner(state, path, counts),
        else: {:halt, {:error, :invalid}}
    end)
  end

  defp merge_owner(state, path, counts) do
    case inspect_owner(state, path) do
      {:ok, owner_counts} -> {:cont, {:ok, merge(counts, owner_counts)}}
      :invalid -> {:halt, {:error, :invalid}}
    end
  end

  defp inspect_owner(state, owner_dir) do
    Enum.reduce_while(children(state, owner_dir), {:ok, %{files: 0, bytes: 0}}, fn {name, kind},
                                                                                   {:ok, counts} ->
      path = join(owner_dir, name)

      if kind == :file and Receipt.photo_name?(name) do
        {:cont, {:ok, merge(counts, %{files: 1, bytes: state.files[path].bytes})}}
      else
        {:halt, :invalid}
      end
    end)
    |> case do
      {:ok, counts} -> {:ok, counts}
      :invalid -> :invalid
    end
  end

  defp merge(counts, other),
    do: %{files: counts.files + other.files, bytes: counts.bytes + other.bytes}

  # The direct children of `dir`, each as {name, :file | :dir | :link}.
  defp children(state, dir) do
    keys =
      Enum.map(Map.keys(state.files), &{&1, :file}) ++
        Enum.map(Map.keys(state.dirs), &{&1, :dir}) ++
        Enum.map(MapSet.to_list(state.links), &{&1, :link}) ++
        Enum.map(MapSet.to_list(state.specials), &{&1, :special})

    for {path, kind} <- keys, dir_of(path) == dir, do: {name_of(path), kind}
  end

  defp delete_tree(state, path) do
    prefix = path <> "/"

    keep? = fn key -> key != path and not String.starts_with?(key, prefix) end

    %{
      state
      | files: state.files |> Enum.filter(fn {key, _} -> keep?.(key) end) |> Map.new(),
        dirs: state.dirs |> Enum.filter(fn {key, _} -> keep?.(key) end) |> Map.new(),
        links: MapSet.new(Enum.filter(state.links, keep?)),
        specials: MapSet.new(Enum.filter(state.specials, keep?))
    }
  end

  defp rename_keys(map, from, to) do
    Map.new(map, fn {key, value} -> {rename(key, from, to), value} end)
  end

  defp rename(key, from, to) do
    cond do
      key == from -> to
      String.starts_with?(key, from <> "/") -> to <> String.replace_prefix(key, from, "")
      true -> key
    end
  end

  # Plain string paths for the fake filesystem: the unit layer reads no path module.
  defp dir_of(path), do: path |> String.split("/") |> Enum.drop(-1) |> Enum.join("/")
  defp name_of(path), do: path |> String.split("/") |> List.last()
  defp join(parts) when is_list(parts), do: Enum.join(parts, "/")
  defp join(left, right), do: left <> "/" <> right

  defp relative(path, root) do
    prefix = root <> "/"
    if String.starts_with?(path, prefix), do: String.replace_prefix(path, prefix, ""), else: path
  end
end
