defmodule BnestApp.CodexChat.InMemoryAttachmentStoreTest do
  use BnestApp.Test.Contracts.AttachmentStoreContract, async: false

  alias BnestApp.Test.InMemory.AttachmentStore, as: InMemoryAttachmentStore

  defp new_store(_context) do
    InMemoryAttachmentStore.install()
    InMemoryAttachmentStore
  end
end
