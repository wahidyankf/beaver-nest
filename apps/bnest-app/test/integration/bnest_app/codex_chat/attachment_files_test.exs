defmodule BnestApp.CodexChat.Adapters.AttachmentFilesTest do
  # The file adapter under the run's isolated root. Its photos are synthetic bytes owned by
  # `test-user-` identities, and every test prunes its owners on exit.
  use BnestApp.Test.Contracts.AttachmentStoreContract, async: false

  alias BnestApp.CodexChat.Adapters.AttachmentFiles

  @photo_owner "test-user-attachment-contract"
  @photo_other "test-user-attachment-contract-other"

  defp new_store(_context), do: AttachmentFiles

  setup do
    on_exit(fn ->
      AttachmentFiles.prune(@photo_owner, [], 0)
      AttachmentFiles.prune(@photo_other, [], 0)
    end)

    :ok
  end

  test "a kept photo is a private regular file under a directory named by a digest" do
    {:ok, id} = AttachmentFiles.put(@photo_owner, "png", "<<png>>")
    {:ok, path} = AttachmentFiles.path(@photo_owner, id)

    assert path |> File.lstat!() |> Map.fetch!(:type) == :regular
    assert Bitwise.band(File.stat!(path).mode, 0o777) == 0o600
    refute String.contains?(path, @photo_owner)
    assert AttachmentFiles.files(@photo_owner) == [id]
  end

  test "a photo that has been replaced by a link is refused" do
    {:ok, id} = AttachmentFiles.put(@photo_owner, "png", "<<png>>")
    {:ok, path} = AttachmentFiles.path(@photo_owner, id)
    target = Path.join(Path.dirname(path), "link-target.bin")

    File.write!(target, "<<png>>")
    File.rm!(path)
    :ok = File.ln_s(target, path)

    assert AttachmentFiles.read(@photo_owner, id, 100) == {:error, :not_found}
    assert AttachmentFiles.path(@photo_owner, id) == {:error, :not_found}
    assert AttachmentFiles.files(@photo_owner) == []
  end

  test "a put refuses an extension outside the allowed set and writes no file" do
    assert_raise FunctionClauseError, fn ->
      AttachmentFiles.put(@photo_owner, "exe", "<<png>>")
    end

    assert AttachmentFiles.files(@photo_owner) == []
  end

  test "a prune refuses an owner directory that is a link and leaves its photos alone" do
    {:ok, id} = AttachmentFiles.put(@photo_owner, "png", "<<png>>")
    {:ok, path} = AttachmentFiles.path(@photo_owner, id)
    dir = Path.dirname(path)
    moved = dir <> ".moved"

    File.rename!(dir, moved)
    :ok = File.ln_s(moved, dir)

    on_exit(fn ->
      File.rm(dir)
      File.rm_rf(moved)
    end)

    assert AttachmentFiles.prune(@photo_owner, [], 0) == {:error, :write_failed}
    assert File.exists?(Path.join(moved, id <> ".png"))
  end

  test "a prune leaves names that are not photos alone" do
    {:ok, id} = AttachmentFiles.put(@photo_owner, "png", "<<png>>")
    {:ok, path} = AttachmentFiles.path(@photo_owner, id)
    stray = Path.join(Path.dirname(path), "notes.txt")
    File.write!(stray, "not a photo")

    assert AttachmentFiles.prune(@photo_owner, [], 0) == {:ok, 1}
    assert File.exists?(stray)
    File.rm!(stray)
  end

  test "an owner with no directory has no photos and prunes nothing" do
    assert AttachmentFiles.files("test-user-attachment-never-written") == []
    assert AttachmentFiles.prune("test-user-attachment-never-written", [], 0) == {:ok, 0}
  end

  # The grace period guards photos of a page that has not sent yet: a prune removes only the photos
  # whose files are at least the minimum age old, so another tab's fresh photo survives.
  test "a prune removes a photo older than the minimum age and keeps a younger one" do
    {:ok, old_id} = AttachmentFiles.put(@photo_owner, "png", "<<png>>")
    {:ok, young_id} = AttachmentFiles.put(@photo_owner, "png", "<<png>>")
    {:ok, old_path} = AttachmentFiles.path(@photo_owner, old_id)
    File.touch!(old_path, System.os_time(:second) - 7_200)

    assert AttachmentFiles.prune(@photo_owner, [], 3_600) == {:ok, 1}
    assert AttachmentFiles.files(@photo_owner) == [young_id]
  end

  test "a delete removes a photo at once, whatever its age" do
    {:ok, id} = AttachmentFiles.put(@photo_owner, "png", "<<png>>")

    assert AttachmentFiles.delete(@photo_owner, id) == :ok
    assert AttachmentFiles.files(@photo_owner) == []
  end
end
