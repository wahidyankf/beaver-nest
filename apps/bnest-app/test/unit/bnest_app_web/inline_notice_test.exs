defmodule BnestAppWeb.InlineNoticeTest do
  use ExUnit.Case, async: true

  # @scenario specs/apps/bnest/app-fe/behaviours/chat.feature: A file that is not a photo is refused with a message

  import Phoenix.Component

  alias BnestAppWeb.ChatComponents
  alias Phoenix.HTML.Safe

  # Unit tests render the component to HTML without the integration helpers that the behaviour boundary forbids here.
  defp render_html(rendered),
    do: rendered |> Safe.to_iodata() |> IO.iodata_to_binary()

  test "a notice with a dismiss target renders its text and a named dismiss button" do
    assigns = %{}

    html =
      render_html(~H"""
      <ChatComponents.inline_notice
        message="Only PNG, JPEG, GIF or WebP photos can be attached."
        row_role="attachment-error-item"
        text_role="attachment-error"
        dismiss_role="attachment-dismiss"
        dismiss={{"cancel_upload", "ref-1"}}
      />
      """)

    assert html =~ ~s(class="inline-notice")
    assert html =~ ~s(data-role="attachment-error-item")
    assert html =~ ~s(data-role="attachment-error")
    assert html =~ "Only PNG, JPEG, GIF or WebP photos can be attached."
    assert html =~ ~s(class="inline-notice-dismiss")
    assert html =~ ~s(data-role="attachment-dismiss")
    assert html =~ ~s(phx-click="cancel_upload")
    assert html =~ ~s(phx-value-ref="ref-1")
    assert html =~ ~s(aria-label="Dismiss message")
  end

  test "a notice without a dismiss target has no button" do
    assigns = %{}

    html =
      render_html(~H"""
      <ChatComponents.inline_notice
        message="You can attach up to 4 photos."
        text_role="attachment-error"
        dismiss={nil}
      />
      """)

    assert html =~ "You can attach up to 4 photos."
    refute html =~ "<button"
  end
end
