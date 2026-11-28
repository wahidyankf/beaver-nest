defmodule BnestAppWeb.ChatAttachmentController do
  @moduledoc """
  Serves one photo a visitor attached to a Codex message. The route sits in the signed-in browser
  scope, so a signed-out visitor is redirected to log in first.

  The owner is the signed-in visitor, taken from the session and never from the request, so a
  visitor cannot open another visitor's photo by its id. The id must have the shape the domain
  issues. The bytes are sniffed again before they are sent, and the content type is the sniffed one.

  Every answer carries the same two headers as `GeneratedImageController`. A refusal is an empty
  `404` with the same headers, so the route does not reveal which photos exist.
  """

  use BnestAppWeb, :controller

  alias BnestApp.CodexChat

  @cache_control "private, max-age=60"
  @content_security_policy "default-src 'none'; sandbox"

  @spec show(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def show(conn, %{"id" => id}) do
    case CodexChat.attachment(conn.assigns.current_user["userId"], id) do
      {:ok, content_type, bytes} ->
        conn
        |> put_security_headers()
        |> put_resp_content_type(content_type, nil)
        |> send_resp(:ok, bytes)

      :error ->
        refuse(conn)
    end
  end

  def show(conn, _params), do: refuse(conn)

  defp refuse(conn) do
    conn
    |> put_security_headers()
    |> put_resp_content_type("text/plain", nil)
    |> send_resp(:not_found, "")
  end

  defp put_security_headers(conn) do
    conn
    |> put_resp_header("cache-control", @cache_control)
    |> put_resp_header("content-security-policy", @content_security_policy)
  end
end
