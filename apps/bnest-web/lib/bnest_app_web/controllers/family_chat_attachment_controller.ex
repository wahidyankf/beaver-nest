defmodule BnestAppWeb.FamilyChatAttachmentController do
  @moduledoc """
  The photo endpoints of Family Chat, deliberately outside the GraphQL
  pipeline: an upload is a multipart body far larger than that pipeline's
  64 KiB cap, so `POST /family-chat/attachments` and
  `DELETE /family-chat/attachments/:id` sit behind the session, the
  `use_family_chat` capability, and CSRF checks of their own pipeline
  instead. `GET /family-chat/attachments/:id` serves a photo the way the
  Codex chat serves its own: signed-in only, sniffed bytes, safe headers.

  A pending photo is readable only by the member who uploaded it. Once a
  committed message carries it, every member who may use Family Chat may
  read it: the committed message names its sender, and the sender is the
  photo's owner in the store. Every other answer is the same empty 404, so
  the route does not reveal which photos exist.
  """

  use BnestAppWeb, :controller

  alias BnestApp.CodexChat.Domain.Attachment
  alias BnestApp.FamilyChat
  alias BnestApp.Identity

  @cache_control "private, no-store"
  @content_security_policy "default-src 'none'; sandbox"

  @spec create(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def create(conn, params) do
    case authorize(conn) do
      {:ok, user_id} -> store_photo(conn, user_id, params)
      {:error, refused} -> refused
    end
  end

  @spec delete(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def delete(conn, %{"id" => id}) do
    case authorize(conn) do
      {:ok, user_id} -> delete_photo(conn, user_id, id)
      {:error, refused} -> refused
    end
  end

  def delete(conn, _params),
    do: refuse_json(conn, 400, "VALIDATION_FAILED", "A photo id is required.")

  @spec show(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def show(conn, %{"id" => id}) do
    case readable_photo(conn, id) do
      {:ok, content_type, bytes} ->
        conn
        |> put_security_headers()
        |> put_resp_content_type(content_type, nil)
        |> send_resp(:ok, bytes)

      :error ->
        refuse_photo(conn)
    end
  end

  def show(conn, _params), do: refuse_photo(conn)

  defp store_photo(conn, user_id, params) do
    case params["photo"] do
      %Plug.Upload{path: path} -> store_uploaded(conn, user_id, path)
      _missing -> refuse_json(conn, 400, "VALIDATION_FAILED", "A photo file is required.")
    end
  end

  defp store_uploaded(conn, user_id, path) do
    case FamilyChat.upload_bytes(path) do
      {:ok, bytes} -> store_bytes(conn, user_id, bytes)
      _unreadable -> refuse_json(conn, 422, "VALIDATION_FAILED", "The photo could not be read.")
    end
  end

  defp store_bytes(conn, user_id, bytes) do
    case FamilyChat.store_attachment(user_id, bytes) do
      {:ok, photo} ->
        conn
        |> put_resp_content_type("application/json")
        |> send_resp(
          :created,
          Jason.encode!(%{
            "id" => photo.id,
            "content_type" => photo.content_type,
            "bytes" => photo.bytes
          })
        )

      {:error, refusal} ->
        refuse_json(conn, 422, "VALIDATION_FAILED", Attachment.refusal_message(refusal))
    end
  end

  defp delete_photo(conn, user_id, id) do
    cond do
      not Attachment.valid_id?(id) ->
        refuse_json(conn, 404, "NOT_FOUND", "The photo was not found.")

      FamilyChat.attachment_committed?(id) ->
        refuse_json(conn, 409, "ATTACHMENT_COMMITTED", "This photo is already on a sent message.")

      true ->
        case FamilyChat.delete_attachment(user_id, id) do
          :ok ->
            conn
            |> put_resp_content_type("application/json")
            |> send_resp(:no_content, "")

          {:error, :committed} ->
            refuse_json(
              conn,
              409,
              "ATTACHMENT_COMMITTED",
              "This photo is already on a sent message."
            )

          {:error, _write_failed} ->
            refuse_json(conn, 500, "WRITE_FAILED", "The photo could not be removed.")
        end
    end
  end

  defp readable_photo(conn, id) do
    case authorize(conn) do
      {:ok, user_id} ->
        owner_id =
          if FamilyChat.attachment_available?(user_id, id) do
            user_id
          else
            FamilyChat.committed_attachment_owner(id)
          end

        if owner_id, do: FamilyChat.attachment(owner_id, id), else: :error

      {:error, _refused} ->
        :error
    end
  end

  # The same gate the GraphQL resolver applies, answered as JSON: a missing
  # or ended session is unauthenticated, a member without the capability is
  # forbidden. The user comes from the session, never the request.
  defp authorize(conn) do
    case conn.assigns[:current_user] do
      %{"userId" => user_id} = user ->
        if Identity.authorize(user, :use_family_chat, user_id) do
          {:ok, user_id}
        else
          {:error, refuse_json(conn, 403, "FORBIDDEN", "Not authorized for this operation.")}
        end

      _no_session_user ->
        {:error, refuse_json(conn, 401, "UNAUTHENTICATED", "Authentication required.")}
    end
  end

  defp refuse_json(conn, status, code, message) do
    body =
      Jason.encode!(%{
        "error" => %{"code" => code, "message" => message}
      })

    conn
    |> put_resp_content_type("application/json", nil)
    |> send_resp(status, body)
    |> halt()
  end

  defp refuse_photo(conn) do
    conn
    |> put_security_headers()
    |> put_resp_content_type("text/plain", nil)
    |> send_resp(:not_found, "")
  end

  defp put_security_headers(conn) do
    conn
    |> put_resp_header("cache-control", @cache_control)
    |> put_resp_header("content-security-policy", @content_security_policy)
    |> put_resp_header("x-content-type-options", "nosniff")
  end
end
