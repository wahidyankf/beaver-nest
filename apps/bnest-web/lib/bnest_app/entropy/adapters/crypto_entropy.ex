defmodule BnestApp.Entropy.Adapters.CryptoEntropy do
  @moduledoc "The crypto library's random source: the only module that draws random bytes."

  @spec bytes(pos_integer()) :: binary()
  def bytes(count), do: :crypto.strong_rand_bytes(count)
end
