defmodule BnestApp.CodexChat.Ports.AttachmentStore do
  @moduledoc """
  Keeps the photos a visitor attached to a Codex message, one file per photo, reachable only by
  its owner. An implementation names a photo by its owner and its id (see
  `BnestApp.CodexChat.Domain.Attachment`); it never trusts a path from a caller.

  `put/3` writes a photo and returns its new id. `read_upload/1` reads the bytes of a staged upload
  file the LiveView wrote. `read/3` returns the bytes of a photo no larger than `max_bytes`, and `path/2`
  the absolute path the Codex agent reads. `delete/2` removes one photo at once, whatever its age.
  `prune/3` removes every photo of an owner that none of the kept ids names and that is at least
  `min_age_seconds` old, so a photo another tab has uploaded but not sent survives a sweep. Every
  refusal of `read/3` and `path/2` is `{:error, :not_found}`, so a caller cannot tell a missing
  photo from a refused one.
  """

  @callback read_upload(path :: Path.t()) :: {:ok, binary()} | {:error, atom()}

  @callback put(owner_id :: String.t(), extension :: String.t(), bytes :: binary()) ::
              {:ok, id :: String.t()} | {:error, :write_failed}

  @callback read(owner_id :: String.t(), id :: String.t(), max_bytes :: pos_integer()) ::
              {:ok, binary()} | {:error, :not_found}

  @callback path(owner_id :: String.t(), id :: String.t()) ::
              {:ok, Path.t()} | {:error, :not_found}

  @callback delete(owner_id :: String.t(), id :: String.t()) :: :ok | {:error, :write_failed}

  @callback prune(
              owner_id :: String.t(),
              keep_ids :: [String.t()],
              min_age_seconds :: non_neg_integer()
            ) ::
              {:ok, removed :: non_neg_integer()} | {:error, :write_failed}
end
