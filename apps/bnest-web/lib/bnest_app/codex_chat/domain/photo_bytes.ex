defmodule BnestApp.CodexChat.Domain.PhotoBytes do
  @moduledoc """
  Whether bytes that start with a raster signature are a decodable photo, not
  only signed like one. Pure: no file, process or clock access.

  A signature alone accepts PNG magic followed by junk, which no decoder can
  open. This module walks each format's own structure instead: PNG chunks
  with their CRCs and an IDAT before IEND, JPEG markers up to the
  end-of-image with a frame size seen, GIF blocks up to the trailer, and a
  WebP RIFF whose declared size and chunks fit the bytes. Anything
  truncated, overrun or mis-checksummed is refused, so a corrupt upload
  never reaches a chat.
  """

  @doc """
  Whether `bytes` of media type `content_type` (one a signature sniff named)
  hold a whole photo in that format.
  """
  @spec decodable?(binary(), String.t()) :: boolean()
  def decodable?(bytes, "image/png") when is_binary(bytes), do: png?(bytes)
  def decodable?(bytes, "image/jpeg") when is_binary(bytes), do: jpeg?(bytes)
  def decodable?(bytes, "image/gif") when is_binary(bytes), do: gif?(bytes)
  def decodable?(bytes, "image/webp") when is_binary(bytes), do: webp?(bytes)
  def decodable?(_bytes, _content_type), do: false

  # PNG: every chunk fits, its CRC matches, IHDR is first with real
  # dimensions, at least one IDAT is present, and IEND ends the file exactly.
  defp png?(<<_signature::binary-size(8), rest::binary>>),
    do: png_chunks(rest, _first = true, _seen_idat = false)

  defp png?(_bytes), do: false

  defp png_chunks(
         <<length::unsigned-big-32, type::binary-size(4), rest::binary>>,
         first,
         seen_idat
       )
       when byte_size(rest) >= length + 4 do
    <<data::binary-size(^length), crc::unsigned-big-32, tail::binary>> = rest

    cond do
      not chunk_valid?(type, data, crc, first) -> false
      type == "IEND" -> length == 0 and tail == "" and seen_idat
      type == "IDAT" -> png_chunks(tail, false, true)
      true -> png_chunks(tail, false, seen_idat)
    end
  end

  defp png_chunks(_bytes, _first, _seen_idat), do: false

  defp chunk_valid?(type, data, crc, first) do
    chunk_type?(type) and :erlang.crc32(type <> data) == crc and header_ok?(type, data, first)
  end

  defp header_ok?(type, data, true), do: ihdr?(type, data)
  defp header_ok?(type, _data, false), do: type != "IHDR"

  defp chunk_type?(type) do
    type
    |> :binary.bin_to_list()
    |> Enum.all?(fn byte ->
      byte in ?A..?Z or byte in ?a..?z
    end)
  end

  defp ihdr?(
         "IHDR",
         <<width::unsigned-big-32, height::unsigned-big-32, bit_depth, color_type, 0, 0,
           interlace>>
       )
       when width > 0 and height > 0 and width < 2_147_483_648 and height < 2_147_483_648 and
              bit_depth in [1, 2, 4, 8, 16] and color_type in [0, 2, 3, 4, 6] and
              interlace in 0..1,
       do: true

  defp ihdr?(_type, _data), do: false

  # No payload inflate here: a small compressed photo can legitimately
  # inflate to a very large raster, so checking the IDAT stream would spend
  # unbounded memory on an upload. Chunk bounds and CRCs already refuse
  # junk and truncation; the browser's own decoder refuses payloads whose
  # compressed data is corrupt when it previews them.

  # JPEG: markers walk segment by segment, a frame (SOF) with real dimensions
  # precedes every scan, entropy data runs stuffed bytes and restart markers
  # until the next marker, and EOI ends the file exactly.
  defp jpeg?(<<0xFF, 0xD8, rest::binary>>), do: jpeg_markers(rest, _seen_sof = false)
  defp jpeg?(_bytes), do: false

  defp jpeg_markers(<<0xFF, 0xFF, rest::binary>>, seen_sof),
    do: jpeg_markers(<<0xFF, rest::binary>>, seen_sof)

  defp jpeg_markers(<<0xFF, 0xD9, rest::binary>>, seen_sof),
    do: seen_sof and rest == ""

  defp jpeg_markers(<<0xFF, marker, _rest::binary>>, _seen_sof)
       when marker in 0xD0..0xD7 or marker == 0x01,
       do: false

  defp jpeg_markers(<<0xFF, 0xDA, length::unsigned-big-16, rest::binary>>, true)
       when length >= 2 and byte_size(rest) >= length - 2 do
    <<_data::binary-size(^length - 2), tail::binary>> = rest
    jpeg_scan(tail, true)
  end

  defp jpeg_markers(<<0xFF, 0xDA, _rest::binary>>, _seen_sof), do: false

  defp jpeg_markers(<<0xFF, marker, length::unsigned-big-16, rest::binary>>, seen_sof)
       when length >= 2 and byte_size(rest) >= length - 2 do
    <<data::binary-size(^length - 2), tail::binary>> = rest
    jpeg_markers(tail, seen_sof or sof?(marker, data))
  end

  defp jpeg_markers(_bytes, _seen_sof), do: false

  defp sof?(marker, <<precision, height::unsigned-big-16, width::unsigned-big-16, _rest::binary>>)
       when marker in [
              0xC0,
              0xC1,
              0xC2,
              0xC3,
              0xC5,
              0xC6,
              0xC7,
              0xC9,
              0xCA,
              0xCB,
              0xCD,
              0xCE,
              0xCF
            ] and
              precision in [8, 9, 10, 11, 12] and
              height > 0 and width > 0,
       do: true

  defp sof?(_marker, _data), do: false

  defp jpeg_scan(<<0xFF, 0x00, rest::binary>>, seen_sof), do: jpeg_scan(rest, seen_sof)

  defp jpeg_scan(<<0xFF, marker, _rest::binary>> = bytes, seen_sof)
       when marker in 0xD0..0xD7,
       do: jpeg_scan(binary_part(bytes, 2, byte_size(bytes) - 2), seen_sof)

  defp jpeg_scan(<<0xFF, _marker, _rest::binary>> = bytes, seen_sof),
    do: jpeg_markers(bytes, seen_sof)

  defp jpeg_scan(<<_byte, rest::binary>>, seen_sof), do: jpeg_scan(rest, seen_sof)
  defp jpeg_scan(<<>>, _seen_sof), do: false

  # GIF: the logical screen has real dimensions, blocks and sub-blocks fit
  # their bytes, and the trailer ends the file exactly.
  defp gif?(<<header::binary-size(6), rest::binary>>) when header in ["GIF87a", "GIF89a"] do
    case rest do
      <<width::little-16, height::little-16, packed, _background, _aspect, after_screen::binary>>
      when width > 0 and height > 0 ->
        case skip_bytes(after_screen, color_table_size(packed, 0x80)) do
          {:ok, blocks} -> gif_blocks(blocks)
          :error -> false
        end

      _other ->
        false
    end
  end

  defp gif?(_bytes), do: false

  defp gif_blocks(<<0x3B>>), do: true
  defp gif_blocks(<<0x21, _label, rest::binary>>), do: gif_sub_blocks(rest)
  defp gif_blocks(<<0x21, _rest::binary>>), do: false

  defp gif_blocks(
         <<0x2C, _left::little-16, _top::little-16, width::little-16, height::little-16, packed,
           rest::binary>>
       )
       when width > 0 and height > 0 do
    with {:ok, after_table} <- skip_bytes(rest, color_table_size(packed, 0x80)),
         <<_lzw_minimum, blocks::binary>> <- after_table do
      gif_sub_blocks(blocks)
    else
      _other -> false
    end
  end

  defp gif_blocks(_bytes), do: false

  defp gif_sub_blocks(<<0, rest::binary>>), do: gif_blocks(rest)

  defp gif_sub_blocks(<<size, rest::binary>>) when byte_size(rest) >= size do
    <<_data::binary-size(^size), tail::binary>> = rest
    gif_sub_blocks(tail)
  end

  defp gif_sub_blocks(_bytes), do: false

  defp color_table_size(packed, flag) when Bitwise.band(packed, flag) != 0,
    do: 3 * Integer.pow(2, Bitwise.band(packed, 0x07) + 1)

  defp color_table_size(_packed, _flag), do: 0

  defp skip_bytes(bytes, count) when byte_size(bytes) >= count do
    {:ok, binary_part(bytes, count, byte_size(bytes) - count)}
  end

  defp skip_bytes(_bytes, _count), do: :error

  # WebP: the RIFF size names the whole file, each chunk fits (with its pad
  # byte), and at least one image chunk carries a frame.
  defp webp?(<<"RIFF", declared::little-32, "WEBP", rest::binary>>)
       when declared == byte_size(rest) + 4,
       do: webp_chunks(rest, _seen_image = false)

  defp webp?(_bytes), do: false

  defp webp_chunks(<<>>, seen_image), do: seen_image

  defp webp_chunks(<<fourcc::binary-size(4), length::little-32, rest::binary>>, seen_image) do
    padded = length + rem(length, 2)

    cond do
      padded > byte_size(rest) ->
        false

      fourcc in ["VP8X", "VP8L", "VP8 "] and not webp_frame?(fourcc, rest, length) ->
        false

      true ->
        <<_chunk::binary-size(^padded), tail::binary>> = rest
        webp_chunks(tail, seen_image or fourcc in ["VP8X", "VP8L", "VP8 "])
    end
  end

  defp webp_chunks(_bytes, _seen_image), do: false

  defp webp_frame?("VP8X", _rest, length), do: length >= 10

  defp webp_frame?("VP8L", <<0x2F, _rest::binary>>, length), do: length >= 5
  defp webp_frame?("VP8L", _rest, _length), do: false

  defp webp_frame?(
         "VP8 ",
         <<_tag::binary-size(3), 0x9D, 0x01, 0x2A, width::little-16, height::little-16,
           _rest::binary>>,
         length
       )
       when length >= 10,
       do: Bitwise.band(width, 0x3FFF) > 0 and Bitwise.band(height, 0x3FFF) > 0

  defp webp_frame?("VP8 ", _rest, _length), do: false
end
