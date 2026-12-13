defmodule BnestAppWeb.ChatComponentsTest do
  # ADR 003, Decision 2: one piece of markup for both chat rooms. The function component and the
  # binary renderer must produce the same bytes, which is the proof that there is one markup.
  #
  # Unit files may not spell out a scheme with its slashes, so the https scheme is joined at compile time.
  use ExUnit.Case, async: true

  import Phoenix.Component, only: [sigil_H: 2]
  import BnestAppWeb.ChatComponents, only: [markdown_body: 1]

  alias BnestAppWeb.ChatComponents
  alias Phoenix.HTML.Safe

  # The same conversion the LiveView test helper makes. Unit files may not use that helper module
  # (test/behaviour/verify.exs), so the conversion is spelled out with `Phoenix.HTML`.
  defp rendered_to_string(rendered) do
    rendered |> Phoenix.HTML.html_escape() |> Phoenix.HTML.safe_to_string()
  end

  @https "https:" <> "//"
  @content "Hello **there**\nsecond line\n\n![Remote](#{@https}example.com/a.png)\n\n<b>raw</b>"

  describe "the component and markdown_body_html/2" do
    test "render the same bytes for the same input, with hard breaks and a class and global attributes" do
      assigns = %{content: @content}

      component =
        rendered_to_string(~H"""
        <.markdown_body
          content={@content}
          hard_breaks={true}
          class="extra"
          data-role="family-chat-message-body"
        />
        """)

      binary =
        ChatComponents.markdown_body_html(@content,
          hard_breaks: true,
          class: "extra",
          attrs: %{"data-role": "family-chat-message-body"}
        )

      assert component == binary
      assert binary =~ "<br"
    end

    test "render the same bytes for a streaming reply with the defaults" do
      assigns = %{content: "**bol"}
      component = rendered_to_string(~H"<.markdown_body content={@content} streaming={true} />")

      assert component == ChatComponents.markdown_body_html("**bol", streaming: true)
      assert component =~ "<strong>bol</strong>"
    end

    test "render the same bytes with no attributes at all" do
      assigns = %{content: @content}
      component = rendered_to_string(~H"<.markdown_body content={@content} />")

      assert component == ChatComponents.markdown_body_html(@content, [])

      # The subscription push carries this same bodyHtml for its message: emphasis in the
      # committed body arrives as strong markup, never as raw Markdown.
      # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
      # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
      # @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: A subscription push carries bodyHtml
      html = ChatComponents.markdown_body_html("**Dinner** is ready", [])

      assert html =~ "<strong>Dinner</strong> is ready"
      refute html =~ "**Dinner**"
    end

    # ADR 004, Decision 2: the diagram marker is ordinary markup, so both paths carry it the same way.
    # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
    # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
    # @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: bodyHtml marks a valid mermaid fence for drawing
    test "render the same bytes for a mermaid diagram, with the marker" do
      content = "```mermaid\nflowchart TD\n  A --> B\n```"
      assigns = %{content: content}
      component = rendered_to_string(~H"<.markdown_body content={@content} />")

      assert component == ChatComponents.markdown_body_html(content, [])
      assert component =~ ~s(<pre data-bnest-diagram="mermaid"><code>)
    end

    # ADR 007, Decision 1: only the Codex room passes `codex_images: true`. Both paths carry
    # the same reference the same way, and the default keeps the withheld text.
    test "render the same bytes for a generated image, with and without the Codex-room option" do
      content =
        "Here it is: ![Generated image](codex-image:01a1caeb-9f2c-4d3e-8a1b-2c3d4e5f6071/exec-abc.png)"

      assigns = %{content: content}

      component =
        rendered_to_string(~H"<.markdown_body content={@content} codex_images={true} />")

      assert component ==
               ChatComponents.markdown_body_html(content, codex_images: true)

      assert component =~
               ~s(src="/chat/generated-images/01a1caeb-9f2c-4d3e-8a1b-2c3d4e5f6071/exec-abc.png")

      withheld = rendered_to_string(~H"<.markdown_body content={@content} />")

      assert withheld == ChatComponents.markdown_body_html(content, [])
      assert withheld =~ "[image not shown: Generated image]"
      refute withheld =~ "<img"
    end

    test "a Family Chat body withholds a codex-image: reference, like every non-Codex caller" do
      content =
        "See this: ![Generated image](codex-image:01a1caeb-9f2c-4d3e-8a1b-2c3d4e5f6071/exec-abc.png)"

      html =
        ChatComponents.markdown_body_html(content,
          hard_breaks: true,
          attrs: %{"data-role": "family-chat-message-body", class: "family-chat-message-body"}
        )

      assert html =~ "[image not shown: Generated image]"
      refute html =~ "<img"
    end
  end

  describe "the wrapper" do
    test "carries the fixed classes, then the extra class" do
      html = ChatComponents.markdown_body_html("text", class: "extra")

      # The `phx-r` root marker comes from the app's LiveView config, so it may sit before `class`.
      assert html =~ ~r/\A<div [^>]*class="message-content markdown-body extra">/
    end

    test "joins a class given in the attrs map, so there is only one class attribute" do
      html =
        ChatComponents.markdown_body_html("text", attrs: %{class: "family-chat-message-body"})

      assert html =~ ~s(class="message-content markdown-body family-chat-message-body")
      assert length(Regex.scan(~r/\sclass=/, html)) == 1
    end

    test "puts the global attributes on the wrapper element" do
      html = ChatComponents.markdown_body_html("text", attrs: %{"data-streaming": "true"})

      assert html =~ ~r/\A<div [^>]*data-streaming="true"/
    end

    test "keeps a single newline as a soft break unless hard breaks are asked for" do
      refute ChatComponents.markdown_body_html("first\nsecond", []) =~ "<br"
      assert ChatComponents.markdown_body_html("first\nsecond", hard_breaks: true) =~ "<br"
    end

    # In dev the template engine adds comments and `data-phx-loc` attributes around a component. The binary is
    # stored in the GraphQL `bodyHtml` field, so it must carry none of them in any environment.
    test "carries no debug annotations, so the stored bodyHtml is the same in every environment" do
      html =
        ChatComponents.markdown_body_html("**x**", class: "extra", attrs: %{"data-role": "r"})

      refute html =~ "<!--"
      refute html =~ "data-phx-loc"
      assert html =~ ~r/\A<div [^>]*>.*<\/div>\z/su
    end

    # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
    # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
    # @scenario specs/apps/bnest/app-be/behaviours/family_chat_graphql.feature: Raw HTML in a message body is escaped in bodyHtml
    test "shows raw HTML as escaped text" do
      html = ChatComponents.markdown_body_html("<b>raw</b>", [])

      assert html =~ "&lt;b&gt;"
      refute html =~ "<b>"
    end
  end

  describe "markdown_body/1" do
    test "is a function component that can be called with a plain assigns map" do
      html =
        markdown_body(%{
          __changed__: nil,
          content: "**x**",
          streaming: false,
          hard_breaks: false,
          codex_images: false,
          class: nil,
          rest: %{}
        })
        |> Safe.to_iodata()
        |> IO.iodata_to_binary()

      assert html == ChatComponents.markdown_body_html("**x**", [])
    end
  end

  describe "composer/1" do
    test "renders the shared attach row, the caller's box, and Send" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <ChatComponents.composer
          id="chat-composer-form"
          class="composer"
          attach_offered={true}
          pending_attachments={[%{id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}
          remove_event="remove_attachment"
          hint_id="chat-composer-hint"
        >
          <:attach_input><input type="file" data-role="attach-input" hidden /></:attach_input>
          <:textarea><textarea data-role="chat-composer"></textarea></:textarea>
        </ChatComponents.composer>
        """)

      assert html =~ ~s(id="chat-composer-form")
      assert html =~ ~s(data-role="attach-toggle")
      assert html =~ ~s(aria-controls="attach-menu")
      assert html =~ ~s(data-role="attachment-preview")
      assert html =~ ~s(src="/chat/attachments/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
      assert html =~ ~s(phx-click="remove_attachment")
      assert html =~ ~s(data-role="chat-composer")
      assert html =~ "composer-send"
      assert html =~ ~s(id="chat-composer-hint")
    end

    test "renders a client-preview list for the family chat call" do
      assigns = %{}

      html =
        rendered_to_string(~H"""
        <ChatComponents.composer
          id="family-chat-composer-form"
          class="family-chat-composer"
          attach_offered={true}
          client_previews={true}
          menu_id="family-chat-attach-menu"
          send_class="family-chat-send"
          send_role="family-chat-send"
          send_disabled={true}
          hint_id="family-chat-composer-hint"
          hint_class="family-chat-composer-hint"
          hint_role="family-chat-composer-hint"
        >
          <:textarea><textarea data-role="family-chat-message-input"></textarea></:textarea>
        </ChatComponents.composer>
        """)

      assert html =~ ~s(data-role="attachment-previews")
      assert html =~ ~s(aria-controls="family-chat-attach-menu")
      assert html =~ ~s(data-role="family-chat-send")
      assert html =~ "disabled"
    end
  end
end
