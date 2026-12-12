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

  @png Base.decode64!(
         "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
       )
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

  defp upload_conn_for(user_id, bytes) do
    upload = %Plug.Upload{
      path: AttachmentStore.stage_upload(bytes),
      content_type: "image/png",
      filename: "photo.png"
    }

    {upload, conn_for(user_id)}
  end

  describe "create" do
    test "a photo upload is stored and answered with its id and type" do
      {upload, conn} = upload_conn_for(@owner, @png)

      created = FamilyChatAttachmentController.create(conn, %{"photo" => upload})

      assert created.status == 201
      assert created.resp_body =~ ~s("content_type":"image/png")
      assert created.resp_body =~ ~s("bytes":#{byte_size(@png)})
    end

    test "a corrupt upload is refused with the unsupported wording" do
      {upload, conn} =
        upload_conn_for(@owner, <<0x89, "PNG\r\n", 0x1A, "\n">> <> "junk-bytes")

      refused = FamilyChatAttachmentController.create(conn, %{"photo" => upload})

      assert refused.status == 422
      assert refused.resp_body =~ "Only PNG, JPEG, GIF or WebP photos can be attached."
    end

    test "an unreadable upload file is a 422" do
      upload = %Plug.Upload{
        path: "/synthetic/uploads/never-staged",
        content_type: "image/png",
        filename: "photo.png"
      }

      refused = FamilyChatAttachmentController.create(conn_for(@owner), %{"photo" => upload})

      assert refused.status == 422
      assert refused.resp_body =~ "The photo could not be read."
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

    test "show without an id and without a session is a not found" do
      assert FamilyChatAttachmentController.show(conn_for(@owner), %{}).status == 404

      signed_out =
        Plug.Test.conn(:get, "/family-chat/attachments/x") |> Map.put(:assigns, %{})

      assert FamilyChatAttachmentController.show(signed_out, %{"id" => "x"}).status == 404
      assert FamilyChatAttachmentController.delete(conn_for(@owner), %{}).status == 400
    end

    test "a malformed id is a not found for delete and show" do
      assert FamilyChatAttachmentController.delete(conn_for(@owner), %{"id" => "x"}).status ==
               404

      assert FamilyChatAttachmentController.show(conn_for(@owner), %{"id" => "x"}).status ==
               404
    end
  end
end
