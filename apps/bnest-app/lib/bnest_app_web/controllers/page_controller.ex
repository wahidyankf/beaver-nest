defmodule BnestAppWeb.PageController do
  use BnestAppWeb, :controller

  @spec home(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def home(conn, _params) do
    render(conn, :home, current_user: conn.assigns.current_user)
  end
end
