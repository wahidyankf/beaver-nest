defmodule BnestApp.EntropyTest do
  use ExUnit.Case, async: true

  alias BnestApp.Entropy

  test "hex_id is 128 random bits as 32 lowercase hexadecimal characters" do
    assert Entropy.hex_id() =~ ~r/\A[0-9a-f]{32}\z/
    refute Entropy.hex_id() == Entropy.hex_id()
  end

  test "url_token encodes the drawn bytes without padding" do
    token = Entropy.url_token(18)

    assert byte_size(Base.url_decode64!(token, padding: false)) == 18
    refute String.contains?(token, "=")
  end

  test "bytes draws the requested number of bytes" do
    assert byte_size(Entropy.bytes(7)) == 7
  end
end
