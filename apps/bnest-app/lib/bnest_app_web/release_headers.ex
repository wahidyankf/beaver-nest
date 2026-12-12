defmodule BnestAppWeb.ReleaseHeaders do
  @moduledoc false

  import Plug.Conn

  alias BnestApp.Operations

  @spec init(keyword()) :: keyword()
  def init(options), do: options
  @spec call(Plug.Conn.t(), keyword()) :: Plug.Conn.t()
  def call(conn, _options), do: put_resp_header(conn, "x-bnest-revision", Operations.revision())
end
