defmodule BnestApp.Test.ChatPhotos do
  @moduledoc """
  Real one-by-one photo bytes and readers of the chat's photo markup, shared by the unit and
  integration behaviour drivers. A photo must decode, not only start with a PNG signature, or
  plain text that is not a photo.
  """

  @png_signature <<0x89, "PNG\r\n", 0x1A, "\n">>
  @max_bytes 5 * 1024 * 1024
  @real_png Base.decode64!(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
            )

  @doc "Synthetic bytes of one kind: a photo, a corrupt photo, a file that is not a photo, or a photo one byte over the limit."
  @spec bytes(:photo | :corrupt | :not_photo | :oversized) :: binary()
  def bytes(:photo), do: @real_png
  def bytes(:corrupt), do: @png_signature <> "junk-bytes-not-a-png"
  def bytes(:not_photo), do: "<html><script>alert(1)</script></html>"

  def bytes(:oversized),
    do: @png_signature <> :binary.copy(<<0>>, @max_bytes + 1 - byte_size(@png_signature))

  @doc "How many photo previews the composer shows."
  @spec preview_count(LazyHTML.t()) :: non_neg_integer()
  def preview_count(page),
    do: page |> LazyHTML.query("[data-role=attachment-preview]") |> Enum.count()

  @doc "The text of every refusal the composer shows."
  @spec error_texts(LazyHTML.t()) :: [String.t()]
  def error_texts(page),
    do: page |> LazyHTML.query("[data-role=attachment-error]") |> Enum.map(&text/1)

  @doc "Every visitor message whose text is `message`."
  @spec visitor_messages(LazyHTML.t(), String.t()) :: [String.t()]
  def visitor_messages(page, message),
    do: page |> LazyHTML.query("[data-role=user-message]") |> Enum.filter(&(text(&1) == message))

  @doc "The newest visitor message, or nil when the conversation has none."
  @spec latest_visitor_message(LazyHTML.t()) :: LazyHTML.t() | nil
  def latest_visitor_message(page),
    do: page |> LazyHTML.query("[data-role=user-message]") |> Enum.to_list() |> List.last()

  @doc "How many photos a visitor message shows."
  @spec photo_count(LazyHTML.t()) :: non_neg_integer()
  def photo_count(element),
    do: element |> LazyHTML.query("[data-role=message-attachment]") |> Enum.count()

  @doc "The photo ids a visitor message shows, read from the `/chat/attachments/<id>` sources."
  @spec photo_ids(LazyHTML.t()) :: [String.t()]
  def photo_ids(element) do
    element
    |> LazyHTML.query("[data-role=message-attachment]")
    |> Enum.flat_map(&LazyHTML.attribute(&1, "src"))
    |> Enum.map(&(&1 |> String.split("/") |> List.last()))
  end

  @doc "Whether a visitor message shows the placeholder of a photo the server no longer has."
  @spec missing_placeholder?(LazyHTML.t()) :: boolean()
  def missing_placeholder?(element),
    do: not Enum.empty?(LazyHTML.query(element, "[data-role=message-attachment-missing]"))

  @doc "Whether the newest visitor message shows a Show raw toggle."
  @spec latest_visitor_message_raw_toggle?(LazyHTML.t()) :: boolean()
  def latest_visitor_message_raw_toggle?(page) do
    case page |> LazyHTML.query("[data-role=own-message]") |> Enum.to_list() |> List.last() do
      nil -> false
      element -> not Enum.empty?(LazyHTML.query(element, "[data-role=raw-toggle]"))
    end
  end

  @doc "Whether the composer shows a dismiss button with the accessible name `name`."
  @spec dismiss_button_named?(LazyHTML.t(), String.t()) :: boolean()
  def dismiss_button_named?(page, name),
    do:
      page
      |> LazyHTML.query("[data-role=attachment-dismiss]")
      |> Enum.any?(&(LazyHTML.attribute(&1, "aria-label") == [name]))

  @doc "The accessible names of the composer's photo remove buttons, in order."
  @spec remove_button_names(LazyHTML.t()) :: [String.t()]
  def remove_button_names(page),
    do:
      page
      |> LazyHTML.query("[data-role=attachment-remove]")
      |> Enum.flat_map(&LazyHTML.attribute(&1, "aria-label"))

  @doc "Whether the attach control sits inside the message composer form."
  @spec attach_row_in_composer?(LazyHTML.t()) :: boolean()
  def attach_row_in_composer?(page),
    do: not Enum.empty?(LazyHTML.query(page, "form#chat-composer-form [data-role=attach-toggle]"))

  defp text(element), do: element |> LazyHTML.text() |> String.trim()
end
