defmodule BnestAppWeb.ChatAttachmentControllerTest do
  # The photo route through the endpoint and the file adapter. The owner is the signed-in visitor;
  # a photo of another visitor, or a malformed id, is the same empty 404.
  use BnestAppWeb.ConnCase, async: false
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Another visitor cannot open a photo

  alias BnestApp.CodexChat
  alias BnestApp.CodexChat.Adapters.AttachmentFiles

  @png Base.decode64!(
         "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
       )
  @jpeg Base.decode64!(
          "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAAQABADAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q=="
        )
  @cache_control "private, no-store"
  @content_security_policy "default-src 'none'; sandbox"

  defp signed_in_owner(conn) do
    conn = get(conn, "/chat")
    {conn.assigns.current_user["userId"], conn}
  end

  test "a signed-in visitor gets a photo they attached, with its sniffed type and the route's headers",
       %{conn: conn} do
    {owner, conn} = signed_in_owner(conn)
    on_exit(fn -> AttachmentFiles.prune(owner, [], 0) end)
    {:ok, [photo]} = CodexChat.store_attachments(owner, [@jpeg])

    conn = conn |> recycle() |> get("/chat/attachments/#{photo.id}")

    assert conn.status == 200
    assert get_resp_header(conn, "content-type") == ["image/jpeg"]
    assert conn.resp_body == @jpeg
    assert get_resp_header(conn, "cache-control") == [@cache_control]
    assert get_resp_header(conn, "content-security-policy") == [@content_security_policy]
    assert get_resp_header(conn, "x-content-type-options") == ["nosniff"]
  end

  test "another visitor's photo, a missing photo and a malformed id are the same empty 404", %{
    conn: conn
  } do
    {owner, conn} = signed_in_owner(conn)
    on_exit(fn -> AttachmentFiles.prune(owner, [], 0) end)
    {:ok, [photo]} = CodexChat.store_attachments(owner, [@png])

    {other_conn, _identity} =
      scenario_authenticated_conn(build_conn(), "chat-attachments-other-visitor", ["admin"])

    {_other, other_conn} = signed_in_owner(other_conn)
    other = get(recycle(other_conn), "/chat/attachments/#{photo.id}")

    missing = conn |> recycle() |> get("/chat/attachments/#{BnestApp.Entropy.hex_id()}")
    malformed = conn |> recycle() |> get("/chat/attachments/not-an-id")

    for refused <- [other, missing, malformed] do
      assert refused.status == 404
      assert refused.resp_body == ""
      assert get_resp_header(refused, "cache-control") == [@cache_control]
      assert get_resp_header(refused, "content-security-policy") == [@content_security_policy]
      assert get_resp_header(refused, "x-content-type-options") == ["nosniff"]
    end
  end

  test "a signed-out request is sent to log in first" do
    conn = get(build_conn(), "/chat/attachments/#{BnestApp.Entropy.hex_id()}")

    assert redirected_to(conn) =~ "/"
  end
end
