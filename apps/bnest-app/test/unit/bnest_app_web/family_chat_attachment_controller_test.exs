defmodule BnestAppWeb.FamilyChatAttachmentControllerTest do
  # The photo endpoints as plain controller calls: the session user is the
  # assigning a test makes, exactly what `fetch_current_user` puts there.
  # The file store is the in-memory double, so no upload touches a disk.
  use ExUnit.Case, async: false

  alias BnestApp.FamilyChat
  alias BnestApp.Test.InMemory.AttachmentStore
  alias BnestApp.Test.InMemory.MessagePublisher
  alias BnestApp.Test.InMemory.RoomStore
  alias BnestAppWeb.FamilyChatAttachmentController

  @png <<137, 80, 78, 71, 13, 10, 26, 10>>
  @owner "test-user-family-chat-owner"
  @other "test-user-family-chat-other-member"

  setup do
    RoomStore.install()
    :ok = MessagePublisher.forget_published()
    :ok = AttachmentStore.install()
    :ok
  end

  defp conn_for(user_id, roles \\ ["parents"]) do
    Plug.Test.conn(:post, "/family-chat/attachments")
    |> Map.put(:assigns, %{
      current_user: %{"userId" => user_id, "roles" => roles}
    })
  end

  describe "authorization" do
    test "an unauthenticated request is refused as JSON" do
      conn =
        Plug.Test.conn(:post, "/family-chat/attachments")
        |> Map.put(:assigns, %{})

      assert conn |> FamilyChatAttachmentController.create(%{}) |> Map.fetch!(:status) == 401
    end

    test "a member without the capability is forbidden" do
      conn = conn_for(@owner, ["guest"])

      refused = FamilyChatAttachmentController.create(conn, %{})
      assert refused.status == 403
      assert refused.resp_body =~ "FORBIDDEN"
    end

    test "a missing photo field is a 400 naming the field" do
      conn = conn_for(@owner)
      refused = FamilyChatAttachmentController.create(conn, %{})
      assert refused.status == 400
      assert refused.resp_body =~ "A photo file is required."
    end
  end

  describe "show and delete" do
    test "a pending photo is the owner's alone; a committed one is every member's" do
      {:ok, photo} = FamilyChat.store_attachment(@owner, @png)

      owner_conn = conn_for(@owner) |> Map.put(:method, "GET")
      assert FamilyChatAttachmentController.show(owner_conn, %{"id" => photo.id}).status == 200

      other_conn = conn_for(@other) |> Map.put(:method, "GET")

      assert FamilyChatAttachmentController.show(other_conn, %{"id" => photo.id}).status ==
               404

      {:ok, _message} =
        FamilyChat.send_message(
          @owner,
          FamilyChat.canonical_room_slug(),
          Ecto.UUID.generate(),
          "",
          "Owner",
          nil,
          [photo.id]
        )

      assert FamilyChatAttachmentController.show(other_conn, %{"id" => photo.id}).status == 200

      assert FamilyChatAttachmentController.delete(conn_for(@other), %{"id" => photo.id}).status ==
               409
    end

    test "deleting a pending photo answers 204 and removes it" do
      {:ok, photo} = FamilyChat.store_attachment(@owner, @png)

      assert FamilyChatAttachmentController.delete(conn_for(@owner), %{"id" => photo.id}).status ==
               204

      refute FamilyChat.attachment_available?(@owner, photo.id)
    end

    test "a malformed id is a not found for delete and show" do
      assert FamilyChatAttachmentController.delete(conn_for(@owner), %{"id" => "x"}).status ==
               404

      assert FamilyChatAttachmentController.show(conn_for(@owner), %{"id" => "x"}).status ==
               404
    end
  end
end
