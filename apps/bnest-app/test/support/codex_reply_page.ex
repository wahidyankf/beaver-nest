defmodule BnestApp.Test.CodexReplyPage do
  @moduledoc """
  Reads the Codex reply a rendered chat page shows. The unit driver renders the LiveView's
  template and the integration driver renders its live view; both pass the page here as
  LazyHTML, so the two layers check the same output by the same rules.

  Each function reads only what the page holds: an element, its text, its attributes. None of
  them trusts a value the test stored itself.
  """

  use Boundary, top_level?: true, check: [in: false, out: false]

  @doc "The newest Codex reply on the page. A page with no reply is a failed check."
  @spec latest_reply(LazyHTML.t()) :: LazyHTML.t()
  def latest_reply(page) do
    case page |> LazyHTML.query("[data-role=assistant-message]") |> Enum.at(-1) do
      nil -> raise "the chat page shows no Codex reply"
      reply -> reply
    end
  end

  @spec streaming?(LazyHTML.t()) :: boolean()
  def streaming?(reply), do: LazyHTML.attribute(reply, "data-streaming") == ["true"]

  @spec complete?(LazyHTML.t()) :: boolean()
  def complete?(reply), do: LazyHTML.attribute(reply, "data-streaming") == ["false"]

  @spec contains_element?(LazyHTML.t(), String.t()) :: boolean()
  def contains_element?(reply, element), do: reply |> LazyHTML.query(element) |> Enum.any?()

  @spec contains_element_with_text?(LazyHTML.t(), String.t(), String.t()) :: boolean()
  def contains_element_with_text?(reply, element, text) do
    reply
    |> LazyHTML.query(element)
    |> Enum.any?(&(&1 |> LazyHTML.text() |> String.contains?(text)))
  end

  @spec shows_text?(LazyHTML.t(), String.t()) :: boolean()
  def shows_text?(reply, text), do: reply |> LazyHTML.text() |> String.contains?(text)

  # The text is on the page and no link holds it, so it is shown as plain text.
  @spec shows_text_without_link?(LazyHTML.t(), String.t()) :: boolean()
  def shows_text_without_link?(reply, text) do
    shows_text?(reply, text) and
      not (reply
           |> LazyHTML.query("a")
           |> Enum.any?(&(&1 |> LazyHTML.text() |> String.contains?(text))))
  end

  @spec lacks_link_to_address?(LazyHTML.t(), String.t()) :: boolean()
  def lacks_link_to_address?(reply, prefix) do
    not (reply
         |> LazyHTML.query("a")
         |> LazyHTML.attribute("href")
         |> Enum.any?(&String.starts_with?(&1, prefix)))
  end

  @spec links_to?(LazyHTML.t(), String.t(), String.t()) :: boolean()
  def links_to?(reply, label, address) do
    reply
    |> LazyHTML.query("a")
    |> Enum.any?(fn link ->
      link_label(link) == label and LazyHTML.attribute(link, "href") == [address]
    end)
  end

  # A link opens in a new tab only with the exact target, and a `rel` that drops the opener and
  # the referrer, so the page it opens cannot reach the reply's page.
  @spec opens_in_new_tab_privately?(LazyHTML.t(), String.t()) :: boolean()
  def opens_in_new_tab_privately?(reply, label) do
    reply
    |> LazyHTML.query("a")
    |> Enum.any?(fn link ->
      rel = link |> LazyHTML.attribute("rel") |> List.first("") |> String.split()

      link_label(link) == label and LazyHTML.attribute(link, "target") == ["_blank"] and
        "noopener" in rel and "noreferrer" in rel
    end)
  end

  # The repository image the reply shows points at the image route for exactly this path.
  @spec shows_repository_image?(LazyHTML.t(), String.t()) :: boolean()
  def shows_repository_image?(reply, path) do
    reply
    |> LazyHTML.query("img")
    |> Enum.any?(fn image ->
      case LazyHTML.attribute(image, "src") do
        ["/chat/images/" <> encoded] -> URI.decode(encoded) == path
        _other -> false
      end
    end)
  end

  # The generated image the reply shows points at the generated-image route for this file.
  @spec shows_generated_image?(LazyHTML.t(), String.t()) :: boolean()
  def shows_generated_image?(reply, file) do
    reply
    |> LazyHTML.query("img")
    |> Enum.any?(&generated_image_file?(&1, file))
  end

  defp generated_image_file?(image, file) do
    case LazyHTML.attribute(image, "src") do
      ["/chat/generated-images/" <> encoded] -> generated_file?(encoded, file)
      _other -> false
    end
  end

  defp generated_file?(encoded, file) do
    case encoded |> URI.decode() |> String.split("/") do
      [_thread, ^file] -> true
      _other -> false
    end
  end

  # The reply's task checkboxes: `checked` of them are ticked and `unchecked` are not.
  @spec task_checkboxes?(LazyHTML.t(), non_neg_integer(), non_neg_integer()) :: boolean()
  def task_checkboxes?(reply, checked, unchecked) do
    boxes = LazyHTML.query(reply, "input[type=checkbox]")

    Enum.count(boxes) == checked + unchecked and
      Enum.count(boxes, &(LazyHTML.attribute(&1, "checked") != [])) == checked
  end

  # The structure the browser layout check measures: a table of at least eight columns, task items
  # that hold their text, a link and an image. Layout itself is proved in the browser.
  @spec lays_out_structure?(LazyHTML.t()) :: boolean()
  def lays_out_structure?(reply) do
    task_items = reply |> LazyHTML.query("li") |> Enum.filter(&task_item?/1)

    Enum.count(LazyHTML.query(reply, "table th")) >= 8 and task_items != [] and
      Enum.all?(task_items, &(&1 |> LazyHTML.text() |> String.trim() != "")) and
      contains_element?(reply, "a") and contains_element?(reply, "img")
  end

  # An image the reply shows inline: an `img` with this alt text and a source, and no link around it.
  # The browser decodes it; that a decoded image has a width is proved by the browser layer.
  @spec shows_inline_image?(LazyHTML.t(), String.t()) :: boolean()
  def shows_inline_image?(reply, alt) do
    linked_alts = reply |> LazyHTML.query("a img") |> Enum.map(&image_alt/1)

    reply
    |> LazyHTML.query("img")
    |> Enum.any?(fn image ->
      image_alt(image) == alt and LazyHTML.attribute(image, "src") != [] and
        alt not in linked_alts
    end)
  end

  # The inline image with this alt text has exactly this source address.
  @spec loads_inline_image?(LazyHTML.t(), String.t(), String.t()) :: boolean()
  def loads_inline_image?(reply, alt, address) do
    shows_inline_image?(reply, alt) and
      reply
      |> LazyHTML.query("img")
      |> Enum.any?(&(image_alt(&1) == alt and LazyHTML.attribute(&1, "src") == [address]))
  end

  # The content a phone width must fit: a table of at least eight columns and an image. The unit
  # layer proves that this content is in the reply; the browser layer measures the overflow.
  @spec holds_wide_content?(LazyHTML.t()) :: boolean()
  def holds_wide_content?(reply) do
    Enum.count(LazyHTML.query(reply, "table th")) >= 8 and contains_element?(reply, "img")
  end

  # A diagram the reply keeps as ordinary text: a code block tagged mermaid inside a `pre` that has no
  # drawing marker. The server keeps a diagram this way while the reply streams and when it refuses one.
  @spec plain_diagram_count(LazyHTML.t()) :: non_neg_integer()
  def plain_diagram_count(reply) do
    reply
    |> LazyHTML.query("pre:not([data-bnest-diagram]) > code.language-mermaid")
    |> Enum.count()
  end

  # A diagram the server marks for drawing: a `pre` carrying the one marker value the browser acts on.
  @spec marked_diagram_count(LazyHTML.t()) :: non_neg_integer()
  def marked_diagram_count(reply) do
    reply
    |> LazyHTML.query(~s(pre[data-bnest-diagram="mermaid"]))
    |> Enum.count()
  end

  defp image_alt(image), do: image |> LazyHTML.attribute("alt") |> List.first()

  defp task_item?(item), do: not Enum.empty?(LazyHTML.query(item, "input[type=checkbox]"))

  defp link_label(link), do: link |> LazyHTML.text() |> String.trim()
end
