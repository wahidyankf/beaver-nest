defmodule BnestApp.Test.Contracts.AttachmentStoreContract do
  @moduledoc """
  The behaviour every `BnestApp.CodexChat.Ports.AttachmentStore` implementation shares. A test
  module uses this template and defines `new_store/1`, which takes the ExUnit context and returns
  the store the tests call. The photos are synthetic bytes owned by `test-user-` identities.
  """

  use ExUnit.CaseTemplate

  using do
    quote do
      alias BnestApp.CodexChat.Domain.Attachment

      @png <<0x89, "PNG\r\n", 0x1A, "\n">> <> "synthetic"
      @owner "test-user-attachment-contract"
      @other "test-user-attachment-contract-other"

      setup context do
        {:ok, store: new_store(context)}
      end

      test "a stored photo reads back with its bytes", %{store: store} do
        assert {:ok, id} = store.put(@owner, "png", @png)
        assert Attachment.valid_id?(id)
        assert store.read(@owner, id, byte_size(@png)) == {:ok, @png}
      end

      test "a read refuses a photo larger than the limit it is given", %{store: store} do
        {:ok, id} = store.put(@owner, "png", @png)
        assert store.read(@owner, id, byte_size(@png) - 1) == {:error, :not_found}
      end

      test "a read or path refuses another owner's photo, an unknown id and a malformed id", %{
        store: store
      } do
        {:ok, id} = store.put(@owner, "png", @png)

        assert store.read(@other, id, byte_size(@png)) == {:error, :not_found}
        assert store.path(@other, id) == {:error, :not_found}
        assert store.read(@owner, BnestApp.Entropy.hex_id(), 100) == {:error, :not_found}
        assert store.path(@owner, BnestApp.Entropy.hex_id()) == {:error, :not_found}
        assert store.read(@owner, "../" <> id, 100) == {:error, :not_found}
        assert store.path(@owner, "not-an-id") == {:error, :not_found}
      end

      test "a path names a stored photo", %{store: store} do
        {:ok, id} = store.put(@owner, "png", @png)
        assert {:ok, path} = store.path(@owner, id)
        assert is_binary(path)
      end

      test "a delete removes only the named photo", %{store: store} do
        {:ok, id} = store.put(@owner, "png", @png)
        {:ok, other} = store.put(@owner, "png", @png)

        assert store.delete(@owner, id) == :ok
        assert store.read(@owner, other, byte_size(@png)) == {:ok, @png}
      end

      test "a delete removes the photo, and a second delete is still ok", %{store: store} do
        {:ok, id} = store.put(@owner, "png", @png)

        assert store.delete(@owner, id) == :ok
        assert store.delete(@owner, id) == :ok
        assert store.read(@owner, id, byte_size(@png)) == {:error, :not_found}
      end

      test "a prune keeps the listed photos, removes the rest and counts them", %{store: store} do
        {:ok, kept} = store.put(@owner, "png", @png)
        {:ok, dropped} = store.put(@owner, "png", @png)
        {:ok, also_dropped} = store.put(@owner, "png", @png)

        assert store.prune(@owner, [kept], 0) == {:ok, 2}
        assert store.read(@owner, kept, byte_size(@png)) == {:ok, @png}
        assert store.read(@owner, dropped, byte_size(@png)) == {:error, :not_found}
        assert store.read(@owner, also_dropped, byte_size(@png)) == {:error, :not_found}
      end

      test "a prune keeps a photo younger than the minimum age", %{store: store} do
        {:ok, young} = store.put(@owner, "png", @png)

        assert store.prune(@owner, [], 3600) == {:ok, 0}
        assert store.read(@owner, young, byte_size(@png)) == {:ok, @png}
      end

      test "a prune of an owner with no photos removes nothing", %{store: store} do
        assert store.prune(@owner, [], 0) == {:ok, 0}
      end

      test "a prune never touches another owner's photos", %{store: store} do
        {:ok, other_id} = store.put(@other, "png", @png)

        assert store.prune(@owner, [], 0) == {:ok, 0}
        assert store.read(@other, other_id, byte_size(@png)) == {:ok, @png}
      end
    end
  end
end
