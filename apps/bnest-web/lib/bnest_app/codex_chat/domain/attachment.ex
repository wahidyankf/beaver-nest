defmodule BnestApp.CodexChat.Domain.Attachment do
  @moduledoc """
  The rules for a photo a visitor attaches to a Codex message: how many photos a message may
  carry, how large each may be, which bytes are a photo, how a photo is named, and what a
  refusal says. Pure: no file, process or clock access.

  A photo is decided by its bytes alone. `RepositoryImage.signature/1` sniffs the four raster
  formats a chat photo may be (PNG, JPEG, GIF and WebP), and
  `BnestApp.CodexChat.Domain.PhotoBytes` walks that format's structure, so the client's MIME
  type, file name, and mere signature-prefix junk never count.
  """

  alias BnestApp.CodexChat.Domain.PhotoBytes
  alias BnestApp.CodexChat.Domain.RepositoryImage

  @max_count 4
  @max_bytes 5 * 1024 * 1024
  @extensions %{
    "image/png" => "png",
    "image/jpeg" => "jpg",
    "image/gif" => "gif",
    "image/webp" => "webp"
  }
  @id_pattern ~r/\A[0-9a-f]{32}\z/

  @type photo :: %{bytes: binary(), content_type: String.t(), extension: String.t()}
  @type attachment :: %{id: String.t(), content_type: String.t(), bytes: pos_integer()}
  @type refusal :: :empty | :too_large | :unsupported | :too_many | :write_failed

  @doc "The most photos one message may carry."
  @spec max_count() :: pos_integer()
  def max_count, do: @max_count

  @doc "The largest photo accepted, in bytes (5 MiB)."
  @spec max_bytes() :: pos_integer()
  def max_bytes, do: @max_bytes

  @doc """
  Checks the uploads of one message. `existing` counts the photos the same message already
  carries. The first refused upload decides the refusal, and nothing is accepted in part.
  """
  @spec validate([binary()], non_neg_integer()) :: {:ok, [photo()]} | {:error, refusal()}
  def validate(uploads, existing \\ 0) when is_list(uploads) and is_integer(existing) do
    if existing + length(uploads) > @max_count,
      do: {:error, :too_many},
      else: validate_each(uploads, [])
  end

  defp validate_each([], photos), do: {:ok, Enum.reverse(photos)}

  defp validate_each([bytes | rest], photos) do
    case photo(bytes) do
      {:ok, photo} -> validate_each(rest, [photo | photos])
      {:error, reason} -> {:error, reason}
    end
  end

  @doc "Checks one upload: not empty, within the size limit, and a photo by its bytes."
  @spec photo(term()) :: {:ok, photo()} | {:error, refusal()}
  def photo(bytes) when is_binary(bytes) do
    cond do
      bytes == "" ->
        {:error, :empty}

      byte_size(bytes) > @max_bytes ->
        {:error, :too_large}

      true ->
        accepted_photo(bytes)
    end
  end

  def photo(_bytes), do: {:error, :unsupported}

  # The signature only names the format; the bytes must also hold a whole
  # photo of it, or magic-plus-junk would send broken.
  @spec accepted_photo(binary()) :: {:ok, photo()} | {:error, refusal()}
  defp accepted_photo(bytes) do
    case RepositoryImage.signature(bytes) do
      {:ok, content_type} ->
        if PhotoBytes.decodable?(bytes, content_type) do
          {:ok,
           %{
             bytes: bytes,
             content_type: content_type,
             extension: Map.fetch!(@extensions, content_type)
           }}
        else
          {:error, :unsupported}
        end

      :error ->
        {:error, :unsupported}
    end
  end

  @doc "The file extension of each accepted media type."
  @spec extensions() :: %{String.t() => String.t()}
  def extensions, do: @extensions

  @doc "The file extension of a photo's media type, from the set the sniffer accepts."
  @spec extension(String.t()) :: {:ok, String.t()} | :error
  def extension(content_type) do
    case Map.fetch(@extensions, content_type) do
      {:ok, extension} -> {:ok, extension}
      :error -> :error
    end
  end

  @doc "Whether `id` has the shape of a photo id: 128 random bits as 32 lowercase hexadecimal characters."
  @spec valid_id?(term()) :: boolean()
  def valid_id?(id) when is_binary(id), do: Regex.match?(@id_pattern, id)
  def valid_id?(_id), do: false

  @doc "The message a visitor reads for a refused upload."
  @spec refusal_message(refusal()) :: String.t()
  def refusal_message(:unsupported), do: "Only PNG, JPEG, GIF or WebP photos can be attached."
  def refusal_message(:too_large), do: "Each photo must be 5 MiB or smaller."
  def refusal_message(:too_many), do: "You can attach up to #{@max_count} photos."
  def refusal_message(:empty), do: "This file is empty."
  def refusal_message(:write_failed), do: "The photo could not be saved. Try again."

  @doc "Whether a stored attachment entry has the shape a transcript snapshot keeps."
  @spec valid_attachment?(term()) :: boolean()
  def valid_attachment?(%{id: id, content_type: content_type, bytes: bytes}),
    do:
      valid_id?(id) and match?({:ok, _extension}, extension(content_type)) and
        is_integer(bytes) and bytes in 1..@max_bytes

  def valid_attachment?(_attachment), do: false
end
