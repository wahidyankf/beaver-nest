defmodule BnestAppWeb.ChatAttachmentsLiveTest do
  @moduledoc """
  The Codex composer's photo attachments through LiveView: attaching from the library, removing a photo before it is
  sent, the remove button names, sending with and without text, the size refusal, and the photo files after a delete, a
  clear, or a missing file. The events are the ones the browser sends.
  """
  use BnestAppWeb.ConnCase, async: false

  import Phoenix.ConnTest
  import Phoenix.LiveViewTest

  alias BnestApp.CodexChat
  alias BnestApp.Test.ChatPhotos

  @form "form#chat-composer-form"
  @too_large "Each photo must be 5 MiB or smaller."

  setup %{conn: conn} do
    previous = Application.fetch_env!(:bnest_app, :identity_cutover_enabled)
    Application.put_env(:bnest_app, :identity_cutover_enabled, false)
    on_exit(fn -> Application.put_env(:bnest_app, :identity_cutover_enabled, previous) end)

    {conn, identity} = scenario_authenticated_conn(conn, "chat-admin-attachments-live", ["admin"])
    {:ok, view, _html} = live(conn, "/chat")
    {:ok, conn: conn, identity: identity, view: view}
  end

  defp photo(name), do: %{name: name, content: ChatPhotos.bytes(:photo), type: "image/png"}

  # The browser's change event for a file choice; LiveView then lists each chosen entry.
  defp choose(view, files) do
    input = file_input(view, @form, :images, files)
    view |> form(@form) |> render_change(input)
    input
  end

  # The browser uploads one chosen entry under the reference the change event gave it.
  defp upload_chosen(view, input, name) do
    [chosen] = Enum.filter(input.entries, &(&1["name"] == name))
    client = file_input(view, @form, :images, [photo(name)])
    render_upload(%{client | entries: [Map.put(hd(client.entries), "ref", chosen["ref"])]}, name)
  end

  defp attach(view, name) do
    input = choose(view, [photo(name)])
    upload_chosen(view, input, name)
  end

  defp page(view), do: view |> render() |> LazyHTML.from_fragment()

  defp send_prompt(view, prompt),
    do: render_hook(view, "send", %{"chat" => %{"prompt" => prompt}})

  # The photo the newest visitor message shows, read from its source.
  defp latest_photo_id(html) do
    [id] = html |> ChatPhotos.latest_visitor_message() |> ChatPhotos.photo_ids()
    id
  end

  # A turn that is still running blocks a clear, so the reply completes first, as the browser's reply would.
  defp complete_turn(view), do: send(view.pid, {:codex, view.pid, :turn_completed})

  # The signed-in owner, read from the LiveView the test drives, names the photo directory.
  defp owner_id(view) do
    %{socket: %{assigns: %{current_user: %{"userId" => user_id}}}} = :sys.get_state(view.pid)
    user_id
  end

  defp photo_status(conn, id),
    do: conn |> recycle() |> get("/chat/attachments/#{id}") |> Map.fetch!(:status)

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor attaches a photo from the library and sees its preview
  test "A visitor attaches a photo from the library and sees its preview", %{view: view} do
    attach(view, "library-photo.png")

    assert ChatPhotos.preview_count(page(view)) == 1
  end

  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor removes an attached photo before sending
  test "A visitor removes an attached photo before sending", %{view: view} do
    attach(view, "removed.png")
    assert ChatPhotos.preview_count(page(view)) == 1

    view |> element("[data-role=attachment-remove]") |> render_click()

    assert ChatPhotos.preview_count(page(view)) == 0
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Each attached photo's remove button names its place in the composer
  test "Each attached photo's remove button names its place in the composer", %{view: view} do
    input = choose(view, [photo("first.png"), photo("second.png")])
    upload_chosen(view, input, "first.png")
    upload_chosen(view, input, "second.png")

    assert ChatPhotos.remove_button_names(page(view)) == [
             "Remove photo 1 of 2",
             "Remove photo 2 of 2"
           ]
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a photo with a message and Codex receives it
  test "A visitor sends a photo with a message and Codex receives it", %{view: view} do
    attach(view, "lunch.png")
    send_prompt(view, "What is on this plate?")

    html = page(view)
    message = ChatPhotos.latest_visitor_message(html)

    assert LazyHTML.text(message) =~ "What is on this plate?"
    assert ChatPhotos.photo_count(message) == 1
    assert ChatPhotos.preview_count(html) == 0
  end

  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A visitor sends a photo without a message
  test "A visitor sends a photo without a message", %{view: view} do
    attach(view, "only-photo.png")
    send_prompt(view, "")

    html = page(view)

    assert ChatPhotos.photo_count(ChatPhotos.latest_visitor_message(html)) == 1
    refute ChatPhotos.latest_visitor_message_raw_toggle?(html)
  end

  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A photo over 5 MiB is refused with a message
  test "A photo over 5 MiB is refused with a message", %{view: view} do
    oversized = %{name: "too-large.png", content: ChatPhotos.bytes(:oversized), type: "image/png"}
    choose(view, [oversized])

    assert @too_large in ChatPhotos.error_texts(page(view))
  end

  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Deleting a conversation removes its photos
  test "Deleting a conversation removes its photos", %{conn: conn, view: view} do
    attach(view, "deleted-chat.png")
    send_prompt(view, "Keep this photo")
    complete_turn(view)
    photo_id = latest_photo_id(page(view))

    [delete] = page(view) |> LazyHTML.query("[data-role=delete-conversation]") |> Enum.to_list()
    [conversation_id] = LazyHTML.attribute(delete, "phx-value-id")

    view
    |> element("[data-role=delete-conversation][phx-value-id=\"#{conversation_id}\"]")
    |> render_click()

    assert photo_status(conn, photo_id) == 404
  end

  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Clearing the chat removes its photos
  test "Clearing the chat removes its photos", %{conn: conn, view: view} do
    attach(view, "cleared-chat.png")
    send_prompt(view, "Keep this photo too")
    complete_turn(view)
    photo_id = latest_photo_id(page(view))

    view |> element("[data-role=clear-chat-yes]") |> render_click()

    assert photo_status(conn, photo_id) == 404
  end

  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A missing photo shows a placeholder
  test "A missing photo shows a placeholder", %{conn: conn, view: view} do
    attach(view, "vanished.png")
    send_prompt(view, "Where did the photo go?")
    complete_turn(view)
    photo_id = latest_photo_id(page(view))

    {:ok, path} = view |> owner_id() |> CodexChat.attachment_path(photo_id)
    File.rm!(path)

    {:ok, reloaded, _html} = live(recycle(conn), "/chat")

    assert ChatPhotos.missing_placeholder?(ChatPhotos.latest_visitor_message(page(reloaded)))
  end
end
