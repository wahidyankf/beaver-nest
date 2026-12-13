defmodule BnestAppWeb.ChatAttachmentControllerUnitTest do
  # The photo route's controller over the in-memory store, with the connection built directly.
  # The endpoint and the file adapter are covered by the integration test of the same route.
  use ExUnit.Case, async: false
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Another visitor cannot open a photo
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A corrupt photo is refused with a message

  import Plug.Conn
  import Plug.Test

  alias BnestApp.CodexChat
  alias BnestApp.Test.InMemory.AttachmentStore, as: InMemoryAttachmentStore
  alias BnestAppWeb.ChatAttachmentController

  @owner "test-user-attachment-route"
  @other "test-user-attachment-route-other"
  @png Base.decode64!(
         "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
       )

  setup do
    InMemoryAttachmentStore.install()
    :ok
  end

  defp signed_in(owner, id),
    do: conn(:get, "/chat/attachments/#{id}") |> assign(:current_user, %{"userId" => owner})

  test "serves the owner's photo with its sniffed type and the route's headers" do
    {:ok, [photo]} = CodexChat.store_attachments(@owner, [@png])
    conn = ChatAttachmentController.show(signed_in(@owner, photo.id), %{"id" => photo.id})

    assert conn.status == 200
    assert get_resp_header(conn, "content-type") == ["image/png"]
    assert conn.resp_body == @png
    assert get_resp_header(conn, "cache-control") == ["private, no-store"]
    assert get_resp_header(conn, "content-security-policy") == ["default-src 'none'; sandbox"]
    assert get_resp_header(conn, "x-content-type-options") == ["nosniff"]
  end

  test "another visitor's photo, a missing photo and a request without an id are the same empty 404" do
    {:ok, [photo]} = CodexChat.store_attachments(@owner, [@png])

    for {owner, id, params} <- [
          {@other, photo.id, %{"id" => photo.id}},
          {@owner, BnestApp.Entropy.hex_id(), %{"id" => BnestApp.Entropy.hex_id()}},
          {@owner, photo.id, %{}}
        ] do
      conn = ChatAttachmentController.show(signed_in(owner, id), params)

      assert conn.status == 404
      assert conn.resp_body == ""
      assert get_resp_header(conn, "cache-control") == ["private, no-store"]
      assert get_resp_header(conn, "x-content-type-options") == ["nosniff"]
    end
  end
end
