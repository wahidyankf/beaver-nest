defmodule BnestAppWeb.ChatComponents do
  @moduledoc """
  The one piece of markup for a message body rendered by `BnestAppWeb.ChatMarkdown` (ADR 003,
  Decision 2). Both chat rooms render Markdown through `markdown_body/1`.

  `markdown_body_html/2` renders the same component to a binary, for a place that needs a string,
  such as a GraphQL field. Both paths produce the same bytes for the same input.
  """

  use Phoenix.Component

  alias BnestAppWeb.ChatMarkdown
  alias Phoenix.HTML.Safe

  attr :content, :string, required: true, doc: "the Markdown source"
  attr :streaming, :boolean, default: false, doc: "true while the reply is still being written"

  attr :hard_breaks, :boolean,
    default: false,
    doc: "true to keep a single newline as a line break"

  attr :codex_images, :boolean,
    default: false,
    doc: "true to show a codex-image: reference to a Codex-generated image (ADR 007)"

  attr :class, :any, default: nil, doc: "classes added after `message-content markdown-body`"
  attr :rest, :global, doc: "other HTML attributes for the wrapper element"

  # Markup placed before the reply, inside the wrapper (a visitor's photos). With no slot the wrapper is unchanged.
  slot :leading, doc: "markup placed before the rendered Markdown"

  # The HTML is computed first and placed with `{@html}`, so the template holds no whitespace text
  # around the message: the wrapper is exactly `<div ...>` + the rendered reply + `</div>`.
  @spec markdown_body(map()) :: Phoenix.LiveView.Rendered.t()
  def markdown_body(assigns) do
    assigns =
      assign(
        assigns,
        :html,
        ChatMarkdown.to_html(assigns.content, assigns.streaming,
          hard_breaks: assigns.hard_breaks,
          codex_images: assigns.codex_images
        )
      )

    # Without a leading slot the wrapper is exactly the one line the bytes contract compares (see markdown_body_html/2).
    if assigns.leading == [] do
      ~H"""
      <div class={["message-content markdown-body", @class]} {@rest}>{@html}</div>
      """
    else
      ~H"""
      <div class={["message-content markdown-body", @class]} {@rest}>
        {render_slot(@leading)}{@html}
      </div>
      """
    end
  end

  @doc """
  A visitor's own message: the Markdown view, the typed text, and the toggle between them (ADR 005, decision 4).

  The raw text is a second element. `chat_controls.js` switches between the two on the client, so LiveView patches
  leave the view the visitor chose. The raw text sits between its tags, so the formatter must not split it.
  """
  attr :id, :any, required: true, doc: "the message id"
  attr :content, :string, required: true, doc: "the message as the visitor typed it"

  attr :attachments, :list,
    default: [],
    doc: "the photos the message carries, each as `%{id, available?}`"

  @spec own_message(map()) :: Phoenix.LiveView.Rendered.t()
  def own_message(assigns) do
    ~H"""
    <div class="own-message" data-role="own-message" data-view="rendered">
      <.markdown_body
        id={"visitor-message-#{@id}"}
        content={@content}
        streaming={false}
        hard_breaks={true}
        class="own-rendered"
        data-role="user-message"
      >
        <:leading :if={@attachments != []}>
          <div data-role="message-attachments">
            <.message_photo :for={photo <- @attachments} photo={photo} />
          </div>
        </:leading>
      </.markdown_body>
      <%!-- No `hidden` attribute here: Tailwind's preflight makes [hidden] display:none !important, which would keep
           the raw text hidden in raw view. The CSS hides it until data-view is "raw". A photo-only message has no text,
           so it has no raw text and no toggle (the `:if` below). --%>
      <p
        :if={@content != ""}
        class="message-content whitespace-pre-wrap own-raw"
        data-role="user-message-raw"
        phx-no-format
      >{@content}</p>
      <button
        :if={@content != ""}
        type="button"
        class="own-raw-toggle"
        data-role="raw-toggle"
        aria-controls={"visitor-message-#{@id}"}
      >
        <span class="own-raw-show">Show raw</span>
        <span class="own-raw-hide">Show rendered</span>
      </button>
    </div>
    """
  end

  # A photo the server still keeps opens in a new tab. A photo it no longer keeps shows a placeholder of the same size,
  # so the message keeps its height when the page loads.
  attr :photo, :map, required: true, doc: "the photo's id and whether the server still keeps it"

  defp message_photo(%{photo: %{available?: true}} = assigns) do
    ~H"""
    <a
      href={"/chat/attachments/#{@photo.id}"}
      target="_blank"
      rel="noopener noreferrer"
      data-role="message-attachment-link"
    >
      <img
        src={"/chat/attachments/#{@photo.id}"}
        alt="Attached photo"
        width="160"
        height="160"
        loading="lazy"
        decoding="async"
        data-role="message-attachment"
      />
    </a>
    """
  end

  defp message_photo(assigns) do
    ~H"""
    <span role="img" aria-label="Photo no longer available" data-role="message-attachment-missing"></span>
    """
  end

  @doc "The accessible name of a pending photo's remove button: its place among the photos and their count."
  @spec attachment_remove_label(pos_integer(), pos_integer()) :: String.t()
  def attachment_remove_label(position, total), do: "Remove photo #{position} of #{total}"

  @doc """
  Renders `markdown_body/1` with `content` to a binary, with the same bytes the component writes.

  `attrs` is a keyword list:

    * `:hard_breaks`, `:streaming` and `:codex_images` (booleans, default `false`), as on the component.
    * `:class`, classes added after the fixed ones.
    * `:attrs`, the other HTML attributes of the wrapper element, as a map or a keyword list. A
      `:class` key inside `:attrs` joins `:class`, so the wrapper never has two class attributes.

  The wrapper is written here, not by the template engine: in dev the engine adds debug comments and
  `data-phx-loc` attributes, and this binary is stored as the GraphQL `bodyHtml`, which must not carry them.
  The class list and the root marker are escaped by `Phoenix.HTML.attributes_escape/1` in the same form the
  template uses, so the two paths write the same bytes (chat_components_test.exs proves it in the test environment).
  """
  @spec markdown_body_html(String.t(), keyword()) :: String.t()
  def markdown_body_html(content, attrs) when is_binary(content) and is_list(attrs) do
    global = attrs |> Keyword.get(:attrs, %{}) |> Map.new()
    {global_class, rest} = Map.pop(global, :class)
    classes = ["message-content markdown-body", [Keyword.get(attrs, :class), global_class]]

    # LiveView marks the root of a rendered component with its root attribute (config.exs), before `class`.
    marker =
      Enum.map(
        List.wrap(Application.get_env(:phoenix_live_view, :root_tag_attribute)),
        &{&1, true}
      )

    {:safe, wrapper} =
      Phoenix.HTML.attributes_escape(marker ++ [{:class, classes} | Map.to_list(rest)])

    html =
      ChatMarkdown.to_html(
        content,
        Keyword.get(attrs, :streaming, false),
        hard_breaks: Keyword.get(attrs, :hard_breaks, false),
        codex_images: Keyword.get(attrs, :codex_images, false)
      )

    IO.iodata_to_binary(["<div", wrapper, ">", Safe.to_iodata(html), "</div>"])
  end

  @doc """
  A message row with an optional dismiss button: the one markup for a refusal or any other inline notice. The text comes
  first and the button after it. The button is 2.75 rem square (the shared touch target, `--touch-min`) and its face is
  1.5 rem, so the row stays as tall as its text. `dismiss` is nil for no button, or `{event, ref}` for a `phx-click`
  event whose `phx-value-ref` is `ref`.
  """
  attr :message, :string, required: true
  attr :row_role, :string, default: nil
  attr :text_role, :string, default: nil
  attr :dismiss_role, :string, default: nil
  attr :dismiss, :any, default: nil

  @spec inline_notice(map()) :: Phoenix.LiveView.Rendered.t()
  def inline_notice(assigns) do
    ~H"""
    <div class="inline-notice" data-role={@row_role}>
      <p class="inline-notice-text" data-role={@text_role} role="alert">{@message}</p>
      <button
        :if={@dismiss}
        type="button"
        class="inline-notice-dismiss"
        data-role={@dismiss_role}
        phx-click={elem(@dismiss, 0)}
        phx-value-ref={elem(@dismiss, 1)}
        aria-label="Dismiss message"
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
    """
  end
end
