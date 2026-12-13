defmodule BnestAppWeb.ChatAttachmentRefusalsLiveTest do
  @moduledoc """
  A refusal in the Codex composer is kept until the visitor dismisses it. LiveView puts every chosen file in the upload
  list at once, starts the upload of the first four, and leaves any other entry waiting without an upload. The refusal
  for those files must not depend on that list.
  """
  use BnestAppWeb.ConnCase, async: false

  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A file that is not a photo is refused with a message
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A corrupt photo is refused with a message
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A file that is not a photo is never kept
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A fifth photo is refused and the first four stay attached
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: Identical refusals show once
  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: The two newest refusals show when a third one arrives

  import Phoenix.ConnTest
  import Phoenix.LiveViewTest

  alias BnestApp.Test.ChatPhotos

  @form "form#chat-composer-form"
  @too_many "You can attach up to 4 photos."
  @unsupported "Only PNG, JPEG, GIF or WebP photos can be attached."
  @too_large "Each photo must be 5 MiB or smaller."

  setup %{conn: conn} do
    previous = Application.fetch_env!(:bnest_app, :identity_cutover_enabled)
    Application.put_env(:bnest_app, :identity_cutover_enabled, false)
    on_exit(fn -> Application.put_env(:bnest_app, :identity_cutover_enabled, previous) end)

    {conn, _identity} =
      scenario_authenticated_conn(conn, "chat-admin-attachment-refusals", ["admin"])

    {:ok, view, _html} = live(conn, "/chat")
    {:ok, view: view}
  end

  defp photo(name), do: %{name: name, content: ChatPhotos.bytes(:photo), type: "image/png"}
  defp text(name), do: %{name: name, content: ChatPhotos.bytes(:not_photo), type: "text/plain"}
  defp corrupt(name), do: %{name: name, content: ChatPhotos.bytes(:corrupt), type: "image/png"}

  defp oversized(name),
    do: %{name: name, content: ChatPhotos.bytes(:oversized), type: "image/png"}

  # The browser's change event for a file choice: the form's values and the chosen entries.
  defp choose(view, files) do
    input = file_input(view, @form, :images, files)

    view |> form(@form) |> render_change(input)

    input
  end

  defp page(view), do: view |> render() |> LazyHTML.from_fragment()

  defp refusals(view), do: view |> page() |> ChatPhotos.error_texts()

  defp previews(view), do: view |> page() |> ChatPhotos.preview_count()

  # The entries LiveView still holds, as the file input lists them for the browser. A browser uploads only these.
  defp held_entries(view) do
    [refs] =
      view
      |> page()
      |> LazyHTML.query("input[data-role=attach-input]")
      |> LazyHTML.attribute("data-phx-active-refs")

    String.split(refs, ",", trim: true)
  end

  # The revision the file input carries. It changes whenever a change event cancels an entry, so that the reply to the
  # event repeats the input's current refs (see ChatLive.bump_upload_revision/2).
  defp upload_revision(view) do
    [revision] =
      view
      |> page()
      |> LazyHTML.query("input[data-role=attach-input]")
      |> LazyHTML.attribute("data-upload-revision")

    revision
  end

  # The browser uploads one chosen entry under the reference the change event gave it. A test upload client ends with
  # the first finished entry, so each upload gets its own client for the same entry.
  defp upload_chosen(view, input, name) do
    [chosen] = Enum.filter(input.entries, &(&1["name"] == name))
    client = file_input(view, @form, :images, [photo(name)])

    render_upload(%{client | entries: [Map.put(hd(client.entries), "ref", chosen["ref"])]}, name)
  end

  describe "a fifth photo chosen together with four others" do
    test "is refused and the refusal stays while the other four finish", %{view: view} do
      names = for n <- 1..5, do: "photo-#{n}.png"
      input = choose(view, Enum.map(names, &photo/1))

      assert refusals(view) == [@too_many]
      assert length(held_entries(view)) == 4
      assert upload_revision(view) == "1"

      # The browser uploads the four entries LiveView still holds.
      four = Enum.take(names, 4)
      for name <- four, do: upload_chosen(view, input, name)

      assert previews(view) == 4
      assert held_entries(view) == []
      assert refusals(view) == [@too_many]
    end
  end

  describe "files that are not photos" do
    test "a corrupt photo is refused like a non-photo", %{view: view} do
      input = choose(view, [corrupt("corrupt-photo.png")])

      # A .png entry passes the change event; the refusal comes when its
      # uploaded bytes are validated, as with any other photo upload.
      client = file_input(view, @form, :images, [corrupt("corrupt-photo.png")])

      render_upload(
        %{client | entries: [Map.put(hd(client.entries), "ref", hd(input.entries)["ref"])]},
        "corrupt-photo.png"
      )

      assert refusals(view) == [@unsupported]
      assert previews(view) == 0
    end

    test "do not keep photos chosen with them from uploading", %{view: view} do
      names = for n <- 1..4, do: "photo-#{n}.png"

      input =
        choose(view, [text("notes-1.txt"), text("notes-2.txt")] ++ Enum.map(names, &photo/1))

      # Both text files are refused once, and all four photos stay in the upload list.
      assert refusals(view) == [@unsupported]
      assert length(held_entries(view)) == 4

      for name <- names, do: upload_chosen(view, input, name)

      assert previews(view) == 4
      assert refusals(view) == [@unsupported]
    end
  end

  describe "a third refusal" do
    test "pushes out the oldest, and the newest two show", %{view: view} do
      choose(view, [text("notes-1.txt")])
      choose(view, [oversized("huge-photo.png")])

      assert refusals(view) == [@unsupported, @too_large]

      choose(view, for(n <- 1..5, do: photo("more-#{n}.png")))

      assert refusals(view) == [@too_large, @too_many]
    end
  end

  describe "dismissing a refusal" do
    test "removes that refusal only", %{view: view} do
      choose(view, [text("notes-1.txt"), photo("photo-1.png")])
      choose(view, for(n <- 1..5, do: photo("more-#{n}.png")))

      assert refusals(view) == [@unsupported, @too_many]

      view
      |> element("[data-role=attachment-dismiss][phx-value-ref=\"#{@unsupported}\"]")
      |> render_click()

      assert refusals(view) == [@too_many]
    end
  end
end
