defmodule BnestApp.Entropy do
  @moduledoc """
  The random source that application code uses for identifiers and tokens.

  A domain rule never draws randomness: its caller passes the identifier in. A facade or an
  adapter takes the bytes from here. Only `BnestApp.Entropy.Adapters.CryptoEntropy` calls the
  crypto library. This is a shared technical kernel, not a business context.
  """

  use Boundary, top_level?: true, type: :strict, deps: [], exports: []

  alias BnestApp.Entropy.Adapters.CryptoEntropy

  @doc "A random identifier: 128 bits as 32 lowercase hexadecimal characters."
  @spec hex_id() :: String.t()
  def hex_id do
    16
    |> bytes()
    |> Base.encode16(case: :lower)
  end

  @doc "A random URL-safe token drawn from `count` bytes, without padding."
  @spec url_token(pos_integer()) :: String.t()
  def url_token(count) do
    count
    |> bytes()
    |> Base.url_encode64(padding: false)
  end

  @doc "`count` random bytes."
  @spec bytes(pos_integer()) :: binary()
  def bytes(count), do: CryptoEntropy.bytes(count)
end
