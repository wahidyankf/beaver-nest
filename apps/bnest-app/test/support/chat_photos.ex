defmodule BnestApp.Test.ChatPhotos do
  @moduledoc """
  Synthetic photo bytes and readers of the chat's photo markup, shared by the unit and integration
  behaviour drivers. Every byte is synthetic: a PNG signature with padding, or plain text that is
  not a photo.
  """

  @png_signature <<0x89, "PNG\r\n", 0x1A, "\n">>
  @max_bytes 5 * 1024 * 1024

  @doc "Synthetic bytes of one kind: a photo, a file that is not a photo, or a photo one byte over the limit."
  @spec bytes(:photo | :not_photo | :oversized) :: binary()
  def bytes(:photo), do: @png_signature <> "synthetic photo"
  def bytes(:not_photo), do: "<html><script>alert(1)</script></html>"

  def bytes(:oversized),
    do: @png_signature <> :binary.copy(<<0>>, @max_bytes + 1 - byte_size(@png_signature))

  @doc "How many photo previews the composer shows."
  def preview_count(page),
    do: page |> LazyHTML.query("[data-role=attachment-preview]") |> Enum.count()

  @doc "The text of every refusal the composer shows."
  def error_texts(page),
    do: page |> LazyHTML.query("[data-role=attachment-error]") |> Enum.map(&text/1)

  @doc "Every visitor message whose text is `message`."
  def visitor_messages(page, message),
    do: page |> LazyHTML.query("[data-role=user-message]") |> Enum.filter(&(text(&1) == message))

  @doc "The newest visitor message, or nil when the conversation has none."
  def latest_visitor_message(page),
    do: page |> LazyHTML.query("[data-role=user-message]") |> Enum.to_list() |> List.last()

  @doc "How many photos a visitor message shows."
  def photo_count(element),
    do: element |> LazyHTML.query("[data-role=message-attachment]") |> Enum.count()

  @doc "The photo ids a visitor message shows, read from the `/chat/attachments/<id>` sources."
  def photo_ids(element) do
    element
    |> LazyHTML.query("[data-role=message-attachment]")
    |> Enum.flat_map(&LazyHTML.attribute(&1, "src"))
    |> Enum.map(&(&1 |> String.split("/") |> List.last()))
  end

  @doc "Whether a visitor message shows the placeholder of a photo the server no longer has."
  def missing_placeholder?(element),
    do: not Enum.empty?(LazyHTML.query(element, "[data-role=message-attachment-missing]"))

  @doc "Whether the newest visitor message shows a Show raw toggle."
  def latest_visitor_message_raw_toggle?(page) do
    case page |> LazyHTML.query("[data-role=own-message]") |> Enum.to_list() |> List.last() do
      nil -> false
      element -> not Enum.empty?(LazyHTML.query(element, "[data-role=raw-toggle]"))
    end
  end

  @doc "Whether the composer shows a dismiss button with the accessible name `name`."
  def dismiss_button_named?(page, name),
    do:
      page
      |> LazyHTML.query("[data-role=attachment-dismiss]")
      |> Enum.any?(&(LazyHTML.attribute(&1, "aria-label") == [name]))

  @doc "The accessible names of the composer's photo remove buttons, in order."
  def remove_button_names(page),
    do:
      page
      |> LazyHTML.query("[data-role=attachment-remove]")
      |> Enum.flat_map(&LazyHTML.attribute(&1, "aria-label"))

  @doc "Whether the attach control sits inside the message composer form."
  def attach_row_in_composer?(page),
    do: not Enum.empty?(LazyHTML.query(page, "form#chat-composer-form [data-role=attach-toggle]"))

  defp text(element), do: element |> LazyHTML.text() |> String.trim()
end
