defmodule BnestApp.CodexChat.PhotoBytesTest do
  use ExUnit.Case, async: true

  alias BnestApp.CodexChat.Domain.PhotoBytes

  @png Base.decode64!(
         "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
       )
  @jpeg Base.decode64!(
          "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAAQABADAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q=="
        )
  @gif Base.decode64!("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==")
  @webp Base.decode64!("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA")

  defp chunk(type, data) do
    length = byte_size(data)
    crc = :erlang.crc32(type <> data)
    <<length::unsigned-big-32, type::binary, data::binary, crc::unsigned-big-32>>
  end

  defp ihdr(width \\ 1, height \\ 1) do
    chunk("IHDR", <<width::unsigned-big-32, height::unsigned-big-32, 8, 2, 0, 0, 0>>)
  end

  defp png_bytes(chunks), do: <<0x89, "PNG\r\n", 0x1A, "\n">> <> IO.iodata_to_binary(chunks)

  test "accepts a whole photo of each format" do
    assert PhotoBytes.decodable?(@png, "image/png")
    assert PhotoBytes.decodable?(@jpeg, "image/jpeg")
    assert PhotoBytes.decodable?(@gif, "image/gif")
    assert PhotoBytes.decodable?(@webp, "image/webp")
  end

  test "refuses an unknown media type" do
    refute PhotoBytes.decodable?(@png, "text/html")
  end

  test "refuses bytes that are not of the named format at all" do
    refute PhotoBytes.decodable?("not a png", "image/png")
    refute PhotoBytes.decodable?("not a jpeg", "image/jpeg")
    refute PhotoBytes.decodable?("GIF99a" <> <<1, 0, 1, 0, 0, 0, 0, 0x3B>>, "image/gif")
  end

  describe "PNG structure" do
    test "refuses a truncated file" do
      refute PhotoBytes.decodable?(binary_part(@png, 0, byte_size(@png) - 5), "image/png")
    end

    test "refuses trailing bytes after IEND" do
      refute PhotoBytes.decodable?(@png <> "x", "image/png")
    end

    test "refuses a file with no IDAT" do
      refute PhotoBytes.decodable?(png_bytes([ihdr(), chunk("IEND", "")]), "image/png")
    end

    test "refuses a first chunk that is not a valid IHDR" do
      refute PhotoBytes.decodable?(png_bytes([chunk("IDAT", "x")]), "image/png")
      refute PhotoBytes.decodable?(png_bytes([ihdr(0), chunk("IEND", "")]), "image/png")
    end

    test "refuses a second IHDR and a non-letter chunk type" do
      refute PhotoBytes.decodable?(
               png_bytes([ihdr(), ihdr(), chunk("IDAT", "x"), chunk("IEND", "")]),
               "image/png"
             )

      refute PhotoBytes.decodable?(
               png_bytes([ihdr(), chunk("I3DR", "x"), chunk("IEND", "")]),
               "image/png"
             )
    end
  end

  describe "JPEG structure" do
    test "refuses junk after the end-of-image marker" do
      refute PhotoBytes.decodable?(@jpeg <> "junk", "image/jpeg")
    end

    test "refuses a standalone marker outside a scan and a truncated segment" do
      refute PhotoBytes.decodable?(<<0xFF, 0xD8, 0xFF, 0xD0, 0xFF, 0xD9>>, "image/jpeg")
      refute PhotoBytes.decodable?(<<0xFF, 0xD8, 0xFF, 0xE0, 0x00>>, "image/jpeg")
      refute PhotoBytes.decodable?(<<0xFF, 0xD8, 0xFF>>, "image/jpeg")
    end

    test "refuses a scan before any frame and a scan that never ends" do
      sos = <<0xFF, 0xDA, 0, 4, 0, 0>>
      refute PhotoBytes.decodable?(<<0xFF, 0xD8>> <> sos <> <<0x11, 0xFF, 0xD9>>, "image/jpeg")
      refute PhotoBytes.decodable?(minimal_jpeg(<<0x11, 0x22>>), "image/jpeg")
    end

    test "accepts stuffed bytes and restart markers inside a scan" do
      assert PhotoBytes.decodable?(
               minimal_jpeg(<<0x11, 0xFF, 0x00, 0x22, 0xFF, 0xD0, 0x33>>) <> <<0xFF, 0xD9>>,
               "image/jpeg"
             )
    end

    test "accepts fill bytes before a marker" do
      <<0xFF, 0xD8, rest::binary>> = @jpeg
      assert PhotoBytes.decodable?(<<0xFF, 0xD8, 0xFF, 0xFF>> <> rest, "image/jpeg")
    end
  end

  # SOI + SOF0 (1x1) + SOS + the given entropy bytes, with no EOI appended.
  defp minimal_jpeg(entropy) do
    sof_data = <<8, 0, 1, 0, 1, 1, 0x11, 0>>
    sof = <<0xFF, 0xC0, byte_size(sof_data) + 2::unsigned-big-16, sof_data::binary>>
    sos = <<0xFF, 0xDA, 0, 4, 0, 0>>
    <<0xFF, 0xD8>> <> sof <> sos <> entropy
  end

  describe "GIF structure" do
    test "refuses zero dimensions and a missing trailer" do
      refute PhotoBytes.decodable?("GIF89a" <> <<0, 0, 1, 0, 0, 0, 0, 0x3B>>, "image/gif")
      refute PhotoBytes.decodable?(binary_part(@gif, 0, byte_size(@gif) - 1), "image/gif")
    end

    test "refuses a colour table that overruns the bytes and a lone extension introducer" do
      overrun_table = "GIF89a" <> <<1, 0, 1, 0, 0x80, 0, 0, 1, 2>>
      refute PhotoBytes.decodable?(overrun_table, "image/gif")

      lone_introducer = "GIF89a" <> <<1, 0, 1, 0, 0, 0, 0, 0x21>>
      refute PhotoBytes.decodable?(lone_introducer, "image/gif")

      short_screen = "GIF89a" <> <<1, 0, 1, 0>>
      refute PhotoBytes.decodable?(short_screen, "image/gif")
    end

    test "refuses a truncated sub-block" do
      bytes = "GIF89a" <> <<1, 0, 1, 0, 0, 0, 0, 0x21, 0xF9, 0x04, 0x01>>
      refute PhotoBytes.decodable?(bytes, "image/gif")
    end

    test "accepts an extension-only file and an image with a local colour table" do
      extension_only =
        "GIF89a" <> <<1, 0, 1, 0, 0, 0, 0, 0x21, 0xF9, 0x02, 0x01, 0x00, 0x00, 0x3B>>

      assert PhotoBytes.decodable?(extension_only, "image/gif")

      local_table =
        "GIF89a" <>
          <<1, 0, 1, 0, 0, 0, 0, 0x2C, 0, 0, 0, 0, 1, 0, 1, 0, 0x80, 1, 2, 3, 4, 5, 6, 2, 2, 0x44,
            0x01, 0x00, 0x3B>>

      assert PhotoBytes.decodable?(local_table, "image/gif")
    end
  end

  describe "WebP structure" do
    test "refuses a RIFF size that does not name the file" do
      refute PhotoBytes.decodable?(
               binary_part(@webp, 0, 4) <>
                 <<35, 0, 0, 0>> <> binary_part(@webp, 8, byte_size(@webp) - 8),
               "image/webp"
             )
    end

    test "refuses an overrunning chunk and a file with no image chunk" do
      overrun = riff([{"VP8 ", <<999::little-32>>, <<>>}])
      refute PhotoBytes.decodable?(overrun, "image/webp")

      no_image = riff([{"JUNK", <<3, 0, 0, 0>>, "abc"}])
      refute PhotoBytes.decodable?(no_image, "image/webp")
    end

    test "refuses a VP8L without its signature byte and a VP8 without its start code" do
      bad_lossless = riff([{"VP8L", <<6, 0, 0, 0>>, <<0x00, 1, 2, 3, 4, 5>>}])
      refute PhotoBytes.decodable?(bad_lossless, "image/webp")

      bad_lossy = riff([{"VP8 ", <<10, 0, 0, 0>>, <<0, 0, 0, 0, 0, 0, 1, 0, 1, 0>>}])
      refute PhotoBytes.decodable?(bad_lossy, "image/webp")
    end

    test "refuses a truncated chunk header" do
      truncated = "RIFF" <> <<7::little-32>> <> "WEBP" <> <<1, 2, 3>>
      refute PhotoBytes.decodable?(truncated, "image/webp")
    end

    test "accepts a VP8L chunk with its signature byte" do
      lossless = riff([{"VP8L", <<5, 0, 0, 0>>, <<0x2F, 0, 0, 0, 0>>}])
      assert PhotoBytes.decodable?(lossless, "image/webp")
    end

    test "accepts VP8X and an odd-sized chunk before the image" do
      vp8x_data = <<0, 0, 0, 0, 0, 0, 0, 0, 0, 0>>

      junk_then_vp8x =
        riff([{"JUNK", <<3, 0, 0, 0>>, "abc"}, {"VP8X", <<10, 0, 0, 0>>, vp8x_data}])

      assert PhotoBytes.decodable?(junk_then_vp8x, "image/webp")
      assert PhotoBytes.decodable?(riff([{"VP8X", <<10, 0, 0, 0>>, vp8x_data}]), "image/webp")
    end
  end

  # Builds a RIFF/WEBP body from {fourcc, size-word, data} triples in pick
  # order, inserting the pad byte after odd-sized data.
  defp riff(chunks) do
    body =
      chunks
      |> Enum.map(fn {fourcc, size_word, data} ->
        pad = if rem(byte_size(data), 2) == 1, do: <<0>>, else: <<>>
        fourcc <> size_word <> data <> pad
      end)
      |> IO.iodata_to_binary()

    "RIFF" <> <<byte_size(body) + 4::little-32>> <> "WEBP" <> body
  end
end
