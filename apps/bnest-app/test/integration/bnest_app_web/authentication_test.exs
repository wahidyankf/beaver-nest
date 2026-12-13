defmodule BnestAppWeb.AuthenticationTest do
  use BnestAppWeb.ConnCase, async: false

  import Phoenix.LiveViewTest

  alias BnestApp.FreshDatabaseCase
  alias BnestApp.Identity
  alias BnestApp.Identity.Ports.IdentityStore
  alias BnestApp.Preferences
  alias BnestApp.Storage.Records
  alias BnestApp.Test.BehaviourEvidence

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: A logged-out visitor is sent to login from any protected page
  @tag :unauthenticated
  test "redirects protected navigation before product data is accessed", %{conn: conn} do
    conn = get(conn, "/chat")
    assert redirected_to(conn) == "/login?return_to=%2Fchat"
    assert conn.assigns[:current_user] == nil
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/authentication.feature: Setup opens only with cutover on and no account yet
  @tag :unauthenticated
  test "setup answers its form only with cutover on and no account", %{conn: conn} do
    previous = Application.fetch_env!(:bnest_app, :identity_cutover_enabled)
    on_exit(fn -> Application.put_env(:bnest_app, :identity_cutover_enabled, previous) end)

    FreshDatabaseCase.drop_current()
    FreshDatabaseCase.spawn_for!(%{phase: :flat_primary}, [])

    Application.put_env(:bnest_app, :identity_cutover_enabled, true)
    open = get(conn, "/setup")
    assert open.status == 200
    assert open.resp_body =~ "bootstrap-form"

    Application.put_env(:bnest_app, :identity_cutover_enabled, false)
    assert get(conn, "/setup").status == 404
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/authentication.feature: Initial setup creates the accounts once and then closes
  test "one-time setup and registration routes are unavailable after closure", %{conn: conn} do
    # Seeded accounts on a SQLite instance leave no bootstrap journal, so the status is a conflict rather than
    # `:closed`. Either way setup is never open again, and the route answers 404.
    assert Identity.setup_status() == {:error, :conflict}
    assert get(conn, "/setup").status == 404
    assert post(recycle(conn), "/setup", %{}).status == 404
  end

  # The responses are sent with `x-content-type-options: nosniff`, so a body without a content
  # type is offered to the visitor as a file download instead of being shown.
  test "a page that is not available is shown as text, not offered as a download", %{conn: conn} do
    for conn <- [get(conn, "/setup"), get(recycle(conn), "/family-chat/tidak-ada")] do
      assert conn.status == 404
      assert ["text/plain" <> _charset] = get_resp_header(conn, "content-type")
    end
  end

  test "theme preference is written and cleared only in the authenticated server store", %{
    conn: conn,
    test_identity: identity
  } do
    owner_id = identity.user_id
    assert conn |> put("/preferences/theme", %{"theme" => "light"}) |> response(204)

    assert {:ok,
            %{
              "schemaVersion" => 1,
              "recordType" => "theme-preference",
              "ownerId" => ^owner_id,
              "theme" => "light",
              "sourceImportId" => nil,
              "updatedAt" => updated_at,
              "revision" => 0
            }} = Records.read(:theme, owner_id)

    assert updated_at =~ ~r/\A\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\z/
    assert Preferences.theme(owner_id) == "light"

    assert conn |> recycle() |> put("/preferences/theme", %{"theme" => "dark"}) |> response(204)

    assert {:ok, %{"theme" => "dark", "sourceImportId" => nil, "revision" => 1}} =
             Records.read(:theme, owner_id)

    assert Preferences.theme(owner_id) == "dark"

    # The stored preference is still written; the page no longer shows a theme or a theme control (ADR 005).
    home = conn |> recycle() |> get("/") |> html_response(200)
    refute home =~ ~s(data-theme=)
    assert home =~ ~s(data-browser-persistence="false")

    assert conn |> recycle() |> put("/preferences/theme", %{"theme" => "system"}) |> response(204)
    assert {:error, :missing} = Records.read(:theme, owner_id)
    assert Preferences.theme(owner_id) == "system"
    assert conn |> recycle() |> put("/preferences/theme", %{"theme" => "sepia"}) |> response(422)
  end

  @tag :unauthenticated
  test "valid login sets one persistent hardened opaque cookie", %{conn: conn} do
    {username, password} = test_credentials()

    conn =
      post(conn, "/login", %{
        "login" => %{"username" => String.upcase(username), "password" => password},
        "return_to" => "/chat"
      })

    assert redirected_to(conn) == "/chat"
    cookie = get_resp_cookies(conn)["_bnest_identity"]
    assert cookie.http_only
    assert cookie.same_site == "Lax"
    assert cookie.max_age > 60 * 60 * 24 * 365
    refute cookie.secure
    refute cookie.value =~ username

    persisted =
      build_conn()
      |> put_req_cookie("_bnest_identity", cookie.value)
      |> get("/")

    assert html_response(persisted, 200) =~ username
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/authentication.feature: Logging in never exposes the password in storage, logs, or pages
  test "a login keeps the password out of the stored bytes, the log, and the rendered pages", %{
    conn: conn,
    test_identity: identity
  } do
    {username, password} = test_credentials()

    identity_store =
      BnestApp.Identity.adapter(:identity_store).new(BnestApp.Storage.active_store())

    assert {:ok, %{"passwordVerifier" => verifier}} =
             IdentityStore.read_account(identity_store, identity.user_id)

    assert String.starts_with?(verifier, "$argon2id$")

    {response, log} =
      BehaviourEvidence.with_debug_log(fn ->
        post(conn, "/login", %{
          "login" => %{"username" => username, "password" => password},
          "return_to" => "/chat"
        })
      end)

    assert redirected_to(response) == "/chat"
    assert log =~ "Processing with BnestAppWeb.SessionController.create"
    refute log =~ password

    cookie = get_resp_cookies(response)["_bnest_identity"].value
    refute cookie =~ password

    home =
      build_conn()
      |> put_req_cookie("_bnest_identity", cookie)
      |> get("/")

    assert html_response(home, 200) =~ username
    refute home.resp_body =~ password

    {_failed, failed_log} =
      BehaviourEvidence.with_debug_log(fn ->
        post(build_conn(), "/login", %{
          "login" => %{"username" => username, "password" => "wrong password value"}
        })
      end)

    refute failed_log =~ password
    refute failed_log =~ "wrong password value"

    stored =
      Records.store().root
      |> Path.join("**/*.json")
      |> Path.wildcard()
      |> Enum.map_join(&File.read!/1)

    refute stored =~ password
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-be/behaviours/authentication.feature: The production cookie is `_bnest_identity`, secure, Lax, HttpOnly
  @tag :unauthenticated
  test "routed HTTPS configuration marks the identity cookie secure", %{conn: conn} do
    previous = Application.fetch_env!(:bnest_app, :session_cookie)
    on_exit(fn -> Application.put_env(:bnest_app, :session_cookie, previous) end)
    Application.put_env(:bnest_app, :session_cookie, Keyword.put(previous, :secure, true))

    {username, password} = test_credentials()

    conn =
      post(conn, "/login", %{
        "login" => %{"username" => username, "password" => password}
      })

    cookie = get_resp_cookies(conn)["_bnest_identity"]
    assert cookie.secure
    assert cookie.same_site == "Lax"
    assert cookie.http_only
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: A login return path stays on this site
  @tag :unauthenticated
  test "a login return path stays on this site", %{conn: conn} do
    {username, password} = test_credentials()

    for {return_to, expected} <- [
          {"/chat", "/chat"},
          {"//outside.invalid/private", "/"},
          {"https://evil.example", "/"},
          {"chat", "/"},
          {"", "/"}
        ] do
      response =
        post(recycle(conn), "/login", %{
          "login" => %{"username" => username, "password" => password},
          "return_to" => return_to
        })

      assert redirected_to(response) == expected
      assert get_resp_cookies(response)["_bnest_identity"].value != nil
    end
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: A wrong login stays on the login page and says it is not valid
  @tag :unauthenticated
  test "a wrong login stays on the login page and says it is not valid", %{conn: conn} do
    {username, password} = test_credentials()

    wrong =
      post(conn, "/login", %{
        "login" => %{"username" => username, "password" => "Definitely the wrong password 0!"}
      })

    unknown =
      post(recycle(conn), "/login", %{
        "login" => %{"username" => "test-user-integration-unknown", "password" => password}
      })

    for response <- [wrong, unknown] do
      assert redirected_to(response) == "/login"

      assert Phoenix.Flash.get(response.assigns.flash, :error) ==
               "Username or password is not valid."

      assert get_resp_cookies(response)["_bnest_identity"] == nil
    end

    followed = wrong |> recycle() |> get(redirected_to(wrong))
    assert html_response(followed, 200) =~ "Username or password is not valid."
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: A protected route flashes a prompt to log in
  @tag :unauthenticated
  test "a protected route flashes a prompt to log in", %{conn: conn} do
    response = get(conn, "/chat")

    assert redirected_to(response) == "/login?return_to=%2Fchat"
    assert Phoenix.Flash.get(response.assigns.flash, :error) == "Please log in to continue."
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: With identity cutover off an unsigned browser acts as the local user
  @tag :unauthenticated
  test "with identity cutover off an unsigned browser acts as the local user", %{conn: conn} do
    previous = Application.fetch_env!(:bnest_app, :identity_cutover_enabled)
    on_exit(fn -> Application.put_env(:bnest_app, :identity_cutover_enabled, previous) end)

    Application.put_env(:bnest_app, :identity_cutover_enabled, false)
    body = conn |> get("/") |> html_response(200)
    assert body =~ "Local browser"
    assert body =~ "remain in this browser"
    refute body =~ "Log out"

    Application.put_env(:bnest_app, :identity_cutover_enabled, true)
    assert redirected_to(get(recycle(conn), "/")) =~ "/login"
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: A setup submission that breaks a rule is refused and creates no account
  @tag :unauthenticated
  test "a setup submission that breaks a rule is refused and creates no account", %{conn: _conn} do
    FreshDatabaseCase.drop_current()
    FreshDatabaseCase.spawn_for!(%{phase: :flat_primary}, [])

    password = FreshDatabaseCase.account_password()

    account = fn username, confirmation, roles ->
      %{
        "username" => username,
        "password" => password,
        "password_confirmation" => confirmation,
        "roles" => Map.new(roles, &{&1, "true"})
      }
    end

    cases = [
      {"no admin",
       %{
         "confirm" => "closed",
         "accounts" => %{
           "0" => account.("test-user-setup-one", password, ["children"]),
           "1" => account.("test-user-setup-two", password, ["parents"])
         }
       }, "At least one initial account must have the admin role."},
      {"duplicate username",
       %{
         "confirm" => "closed",
         "accounts" => %{
           "0" => account.("Test-User-Setup", password, ["admin"]),
           "1" => account.("test-user-setup", password, ["admin"])
         }
       }, "Each username must be unique regardless of letter case."},
      {"empty username",
       %{
         "confirm" => "closed",
         "accounts" => %{"0" => account.("", password, ["admin"])}
       }, "Use 1–32 letters, numbers, dots, dashes, or underscores."},
      {"long username",
       %{
         "confirm" => "closed",
         "accounts" => %{"0" => account.(String.duplicate("a", 33), password, ["admin"])}
       }, "Use 1–32 letters, numbers, dots, dashes, or underscores."},
      {"password mismatch",
       %{
         "confirm" => "closed",
         "accounts" => %{
           "0" =>
             account.("test-user-setup-one", password, ["admin"])
             |> Map.put("password_confirmation", "A different password 0!")
         }
       }, "Each password and confirmation must match."},
      {"unchecked box",
       %{
         "accounts" => %{"0" => account.("test-user-setup-one", password, ["admin"])}
       }, "Confirm that setup closes permanently before continuing."}
    ]

    for {setup_case, params, message} <- cases do
      response = post(build_conn(), "/setup", params)

      assert redirected_to(response) == "/setup", setup_case
      assert Phoenix.Flash.get(response.assigns.flash, :error) == message, setup_case
      assert Identity.setup_status() == :open, setup_case
    end
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: A failed setup keeps the names and roles and clears every password
  @tag :unauthenticated
  test "a failed setup keeps the names and roles and clears every password", %{conn: _conn} do
    FreshDatabaseCase.drop_current()
    FreshDatabaseCase.spawn_for!(%{phase: :flat_primary}, [])

    password = FreshDatabaseCase.account_password()

    params = %{
      "confirm" => "closed",
      "accounts" => %{
        "0" => %{
          "username" => "test-user-setup-one",
          "password" => "Setup password 1!",
          "password_confirmation" => "Setup mismatch 9!",
          "roles" => %{"children" => "true"}
        },
        "1" => %{
          "username" => "test-user-setup-two",
          "password" => "Setup password 2!",
          "password_confirmation" => "Setup mismatch 8!",
          "roles" => %{"admin" => "true"}
        }
      }
    }

    response = post(build_conn(), "/setup", params)
    assert redirected_to(response) == "/setup"

    assert Phoenix.Flash.get(response.assigns.flash, :error) ==
             "Each password and confirmation must match."

    assert Identity.setup_status() == :open

    page = response |> recycle() |> get("/setup") |> html_response(200)
    assert page =~ "test-user-setup-one"
    assert page =~ "test-user-setup-two"
    assert page =~ "Each password and confirmation must match."
    assert page =~ "setup-error"
    refute page =~ "Setup password 1!"
    refute page =~ "Setup password 2!"
    refute page =~ "Setup mismatch 9!"
    refute page =~ "Setup mismatch 8!"
    refute page =~ password
  end

  @tag :unauthenticated
  test "login verification and session reads do not queue behind identity coordination" do
    {username, password} = test_credentials()
    :ok = :sys.suspend(Identity)

    try do
      task = Task.async(fn -> Identity.login(username, password) end)
      assert {:ok, token} = Task.await(task, 5_000)
      assert {:ok, %{"normalizedUsername" => ^username}} = Identity.current_user(token)
      assert :ok = Identity.logout(token)
    after
      :ok = :sys.resume(Identity)
    end
  end

  @tag :unauthenticated
  test "parallel browser logins create independent valid sessions" do
    {username, password} = test_credentials()

    results =
      1..12
      |> Task.async_stream(
        fn _attempt ->
          build_conn()
          |> post("/login", %{"login" => %{"username" => username, "password" => password}})
        end,
        max_concurrency: 12,
        ordered: false,
        timeout: 15_000
      )
      |> Enum.to_list()

    assert Enum.all?(results, fn
             {:ok, conn} -> redirected_to(conn) == "/"
             _failure -> false
           end)

    cookies =
      Enum.map(results, fn {:ok, conn} -> get_resp_cookies(conn)["_bnest_identity"].value end)

    assert cookies |> Enum.uniq() |> length() == 12
    assert Enum.all?(cookies, &match?({:ok, _account}, Identity.current_user(&1)))
  end

  @tag :unauthenticated
  test "invalid usernames and passwords share one safe error", %{conn: conn} do
    {username, password} = test_credentials()

    missing =
      post(conn, "/login", %{
        "login" => %{"username" => "test-user-missing", "password" => password}
      })

    wrong =
      post(recycle(conn), "/login", %{
        "login" => %{"username" => username, "password" => "wrong password value"}
      })

    assert redirected_to(missing) == "/login"
    assert redirected_to(wrong) == "/login"

    assert Phoenix.Flash.get(missing.assigns.flash, :error) ==
             Phoenix.Flash.get(wrong.assigns.flash, :error)
  end

  @tag :unauthenticated
  test "sanitizes an external post-login return path", %{conn: conn} do
    {username, password} = test_credentials()

    conn =
      post(conn, "/login", %{
        "login" => %{"username" => username, "password" => password},
        "return_to" => "//outside.invalid/private"
      })

    assert redirected_to(conn) == "/"
  end

  @tag :unauthenticated
  test "logout revokes only the presented browser session", %{conn: conn} do
    {username, password} = test_credentials()
    {:ok, token_a} = Identity.login(username, password)
    {:ok, token_b} = Identity.login(username, password)

    conn_a = conn |> put_req_cookie("_bnest_identity", token_a) |> delete("/logout")
    assert redirected_to(conn_a) == "/login"
    assert {:error, :unauthenticated} = Identity.current_user(token_a)
    assert {:ok, _user} = Identity.current_user(token_b)

    browser_b = build_conn() |> put_req_cookie("_bnest_identity", token_b) |> get("/")
    assert html_response(browser_b, 200) =~ username
  end

  @tag :unauthenticated
  test "an unauthenticated LiveView mount cannot trust a client owner", %{conn: conn} do
    assert {:error, {:redirect, %{to: "/login?return_to=%2Fchat"}}} = live(conn, "/chat")
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: Approved user logs in and logs out
  @tag :unauthenticated
  test "an approved user logs in and logs out", %{conn: conn} do
    {username, password} = test_credentials()

    logged_in =
      post(conn, "/login", %{
        "login" => %{"username" => username, "password" => password}
      })

    assert redirected_to(logged_in) == "/"
    cookie = get_resp_cookies(logged_in)["_bnest_identity"].value

    home = build_conn() |> put_req_cookie("_bnest_identity", cookie) |> get("/")
    assert html_response(home, 200) =~ username

    logged_out =
      build_conn() |> put_req_cookie("_bnest_identity", cookie) |> delete("/logout")

    assert redirected_to(logged_out) == "/login"

    # The product clears the cookie with an expired deletion cookie (max-age
    # zero), not by omitting it, and revokes the server session behind it.
    assert get_resp_cookies(logged_out)["_bnest_identity"].max_age == 0
    assert Identity.current_user(cookie) == {:error, :unauthenticated}

    replayed = build_conn() |> put_req_cookie("_bnest_identity", cookie) |> get("/")
    assert redirected_to(replayed) =~ "/login"

    assert build_conn() |> get("/chat") |> redirected_to() =~ "/login"
  end

  # Reason: a scenario binding stays on one line, since the coverage parser reads the name from the rest of it.
  # credo:disable-for-next-line Credo.Check.Readability.MaxLineLength
  # @scenario specs/apps/bnest/app-fe/behaviours/authentication.feature: First-time setup warns that accounts cannot be managed or recovered later, then closes
  @tag :unauthenticated
  test "first-time setup warns that accounts cannot be managed or recovered later, then closes" do
    FreshDatabaseCase.drop_current()
    FreshDatabaseCase.spawn_for!(%{phase: :flat_primary}, [])

    password = FreshDatabaseCase.account_password()

    setup_page = build_conn() |> get("/setup") |> html_response(200)
    assert setup_page =~ "irreversible"
    assert setup_page =~ "account creation, role changes"
    assert setup_page =~ "password reset, and recovery are unavailable"
    assert setup_page =~ "closes permanently"

    params = %{
      "confirm" => "closed",
      "accounts" => %{
        "0" => %{
          "username" => "test-user-setup-warn",
          "password" => password,
          "password_confirmation" => password,
          "roles" => %{"admin" => "true"}
        }
      }
    }

    response = post(build_conn(), "/setup", params)
    assert redirected_to(response) == "/login"

    assert Phoenix.Flash.get(response.assigns.flash, :info) ==
             "Initial accounts created. Setup is now permanently closed."

    assert Identity.setup_status() != :open
    assert build_conn() |> get("/setup") |> Map.get(:status) == 404
  end
end
