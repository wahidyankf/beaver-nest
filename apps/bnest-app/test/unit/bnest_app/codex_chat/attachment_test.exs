defmodule BnestApp.CodexChat.AttachmentTest do
  use ExUnit.Case, async: true

  alias BnestApp.CodexChat.Domain.Attachment

  @png <<0x89, "PNG\r\n", 0x1A, "\n">> <> "synthetic"
  @jpeg <<0xFF, 0xD8, 0xFF, 0xE0>> <> "synthetic"
  @gif "GIF89a" <> "synthetic"
  @webp "RIFF" <> <<12, 0, 0, 0>> <> "WEBPVP8 "
  @oversized <<0x89, "PNG\r\n", 0x1A, "\n">> <> :binary.copy(<<0>>, Attachment.max_bytes())

  test "a message may carry four photos of at most 5 MiB" do
    assert Attachment.max_count() == 4
    assert Attachment.max_bytes() == 5 * 1024 * 1024
  end

  test "accepts each supported raster by its bytes and names its extension" do
    assert {:ok, [%{content_type: "image/png", extension: "png", bytes: @png}]} =
             Attachment.validate([@png])

    assert {:ok, [%{content_type: "image/jpeg", extension: "jpg"}]} = Attachment.validate([@jpeg])
    assert {:ok, [%{content_type: "image/gif", extension: "gif"}]} = Attachment.validate([@gif])

    assert {:ok, [%{content_type: "image/webp", extension: "webp"}]} =
             Attachment.validate([@webp])
  end

  test "refuses empty, oversized and non-photo uploads" do
    assert Attachment.validate([""]) == {:error, :empty}
    assert Attachment.validate([@oversized]) == {:error, :too_large}
    assert Attachment.validate(["<html></html>"]) == {:error, :unsupported}
    assert Attachment.photo(:not_binary) == {:error, :unsupported}
  end

  test "the first refused upload decides the refusal, and nothing is accepted in part" do
    assert Attachment.validate([@png, "<html></html>"]) == {:error, :unsupported}
  end

  test "counts the photos a message already carries" do
    assert {:ok, [_, _]} = Attachment.validate([@png, @png], 2)
    assert Attachment.validate([@png], 4) == {:error, :too_many}
    assert Attachment.validate([@png, @png, @png, @png, @png]) == {:error, :too_many}
  end

  test "maps each accepted media type to its extension" do
    assert Attachment.extension("image/png") == {:ok, "png"}
    assert Attachment.extension("image/webp") == {:ok, "webp"}
    assert Attachment.extension("text/html") == :error

    assert Attachment.extensions() == %{
             "image/png" => "png",
             "image/jpeg" => "jpg",
             "image/gif" => "gif",
             "image/webp" => "webp"
           }
  end

  test "a photo id is 32 lowercase hexadecimal characters from the random source" do
    id = BnestApp.Entropy.hex_id()

    assert Attachment.valid_id?(id)
    assert id != BnestApp.Entropy.hex_id()
    refute Attachment.valid_id?(String.upcase(id))
    refute Attachment.valid_id?("../" <> String.slice(id, 3..-1//1))
    refute Attachment.valid_id?(id <> "0")
    refute Attachment.valid_id?(nil)
  end

  test "refusals say what the visitor can do" do
    assert Attachment.refusal_message(:unsupported) ==
             "Only PNG, JPEG, GIF or WebP photos can be attached."

    assert Attachment.refusal_message(:too_large) == "Each photo must be 5 MiB or smaller."
    assert Attachment.refusal_message(:too_many) == "You can attach up to 4 photos."
    assert Attachment.refusal_message(:empty) == "This file is empty."

    assert Attachment.refusal_message(:write_failed) ==
             "The photo could not be saved. Try again."
  end

  test "a stored attachment entry needs a photo id, a supported type and a size in range" do
    id = BnestApp.Entropy.hex_id()

    assert Attachment.valid_attachment?(%{id: id, content_type: "image/png", bytes: 10})
    refute Attachment.valid_attachment?(%{id: "bad", content_type: "image/png", bytes: 10})
    refute Attachment.valid_attachment?(%{id: id, content_type: "text/html", bytes: 10})
    refute Attachment.valid_attachment?(%{id: id, content_type: "image/png", bytes: 0})

    refute Attachment.valid_attachment?(%{
             id: id,
             content_type: "image/png",
             bytes: Attachment.max_bytes() + 1
           })

    refute Attachment.valid_attachment?(:nope)
  end
end
