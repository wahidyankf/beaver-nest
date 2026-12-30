defmodule BnestApp.Behaviour.AuthenticationSteps do
  use ExBdd.StepDefinition

  import ExUnit.Assertions

  step "an approved user is logged in", context do
    context.behaviour_driver.establish_identity(context, :user)
  end

  step "an approved admin is logged in", context do
    context.behaviour_driver.establish_identity(context, :admin)
  end

  step "an approved parent is logged in", context do
    context.behaviour_driver.establish_identity(context, :parent)
  end

  step "an approved child is logged in", context do
    context.behaviour_driver.establish_identity(context, :child)
  end

  step "an approved child administrator is logged in", context do
    context.behaviour_driver.establish_identity(context, :child_admin)
  end

  step("a visitor has no authenticated Bnest session", context,
    do: prepare(context, :unauthenticated)
  )

  step("the visitor opens the protected route {string}", %{args: [route]} = context,
    do: perform(context, :open_protected_route, [route])
  )

  step("Bnest redirects the visitor to login", context,
    do: outcome(context, :redirected_to_login)
  )

  step("the login form replaces protected home actions", context,
    do: outcome(context, :login_form_only)
  )

  step("the visitor sees no user data", context, do: outcome(context, :login_form_only))

  step("Bnest does not read or write user data", context,
    do: outcome(context, :no_user_data_access)
  )

  step("Bnest has not been set up yet", context, do: prepare(context, :uninitialized))

  step("the maintainer submits all initial accounts including an administrator", context,
    do: perform(context, :bootstrap_accounts)
  )

  step("Bnest warns that later account management and password recovery are unavailable", context,
    do: outcome(context, :irreversible_warning)
  )

  step("Bnest creates the accounts exactly once", context,
    do: outcome(context, :accounts_created_once)
  )

  step("setup and public registration are unavailable afterward", context,
    do: outcome(context, :setup_closed)
  )

  step("Bnest accepts the passwords without a character-count rule", context,
    do: outcome(context, :passwords_without_length_rule)
  )

  step("Bnest rejects a password missing a letter, number, or punctuation mark", context,
    do: outcome(context, :password_requirements_enforced)
  )

  step("an approved user account exists", context, do: prepare(context, :approved_account))

  step("an approved user account exists with an Argon2id verifier", context,
    do: prepare(context, :approved_argon2_account)
  )

  step("the user logs in with valid credentials", context, do: perform(context, :login))

  step("the user logs in with return path {string}", %{args: [return_to]} = context,
    do: perform(context, :login_with_return_path, [return_to])
  )

  step("the user lands on {string}", %{args: [path]} = context,
    do: outcome(context, :landed_on, [path])
  )

  step("the user logs in with the wrong password", context,
    do: perform(context, :login_wrong_password)
  )

  step("an unknown user logs in", context, do: perform(context, :login_unknown_user))

  step("the login page says the login is not valid", context,
    do: outcome(context, :invalid_login_alert)
  )

  step("no identity cookie is set", context, do: outcome(context, :no_identity_cookie))

  step("the visitor opens the setup page", context, do: perform(context, :open_setup_page))

  step("the setup page answers not found", context, do: outcome(context, :setup_not_found))

  step("the setup page answers the setup form", context, do: outcome(context, :setup_form_open))

  step("the user logs in over the routed HTTPS origin", context,
    do: perform(context, :login_over_https)
  )

  step(
    "the identity cookie is {string} and is secure, Lax, and HttpOnly",
    %{args: [name]} = context,
    do: outcome(context, :hardened_identity_cookie, [name])
  )

  step("identity cutover is off", context, do: prepare(context, :cutover_off))

  step("identity cutover is on", context, do: prepare(context, :cutover_on))

  step("the visitor opens this site's home page", context, do: perform(context, :visit_home))

  step("the visitor acts as the local browser user", context,
    do: outcome(context, :local_browser_user)
  )

  step("the setup page is shown", context, do: perform(context, :show_setup))

  step("it opens with one administrator card", context, do: outcome(context, :one_admin_card))

  step("the first card offers no remove control", context,
    do: outcome(context, :first_card_no_remove)
  )

  step("it offers to add another initial account", context,
    do: outcome(context, :offers_add_account)
  )

  step("the card template numbers a new family member card", context,
    do: outcome(context, :template_numbers_card)
  )

  step("the maintainer submits the {string} setup", %{args: [setup_case]} = context,
    do: perform(context, :submit_setup_case, [setup_case])
  )

  step("setup stays open with {string}", %{args: [message]} = context,
    do: outcome(context, :setup_refused, [message])
  )

  step("no account is created", context, do: outcome(context, :no_account_created))

  step("the maintainer submits two accounts with mismatched passwords", context,
    do: perform(context, :submit_mismatched_setup)
  )

  step("the setup form keeps both usernames and ticked roles", context,
    do: outcome(context, :setup_keeps_names_roles)
  )

  step("every password field is empty", context, do: outcome(context, :passwords_cleared))

  step("the refusal shows in an alert", context, do: outcome(context, :refusal_alert))

  step("the protected home page is available", context,
    do: outcome(context, :protected_home_available)
  )

  step("the user logs out from that browser", context,
    do: perform(context, :logout_current_browser)
  )

  step("that browser must log in again", context,
    do: outcome(context, :current_browser_logged_out)
  )

  step("no plaintext password is stored, logged, or rendered", context,
    do: outcome(context, :no_plaintext_password)
  )

  step("the user reloads and reopens Bnest in the same browser", context,
    do: perform(context, :reload_same_browser)
  )

  step("the same browser remains authenticated", context,
    do: outcome(context, :same_browser_authenticated)
  )

  step("one approved user is logged in on browser A and browser B", context,
    do: prepare(context, :two_browser_sessions)
  )

  step("the user logs out from browser A", context, do: perform(context, :logout_browser_a))

  step("browser A must log in again", context, do: outcome(context, :browser_a_logged_out))

  step("browser B remains authenticated", context, do: outcome(context, :browser_b_authenticated))

  step(
    "an approved user has the roles {string} and {string}",
    %{args: roles} = context,
    do: prepare(context, :multi_role_user, roles)
  )

  step("Bnest authorizes that user's own data operation", context,
    do: perform(context, :authorize_own_data)
  )

  step("the operation is allowed", context, do: outcome(context, :operation_allowed))

  step("an out-of-scope administration operation is denied", context,
    do: outcome(context, :administration_denied)
  )

  step("two approved users own separate Bnest data", context,
    do: prepare(context, :two_isolated_users)
  )

  step("the first user attempts the second user's data operation", context,
    do: perform(context, :cross_user_operation)
  )

  step("Bnest keeps the second user's data unchanged", context,
    do: outcome(context, :second_user_data_unchanged)
  )

  step("the Argon2id cost settings are configured", context,
    do:
      Map.put(context, :argon2_cost, {
        Application.fetch_env!(:argon2_elixir, :m_cost),
        Application.fetch_env!(:argon2_elixir, :t_cost),
        Application.fetch_env!(:argon2_elixir, :parallelism)
      })
  )

  step("a password is hashed for a new account", context, do: hash_new_password(context))

  step(
    "the stored verifier is Argon2id and records the configured memory, iterations, and parallelism",
    context,
    do: assert_verifier_cost(context)
  )

  defp hash_new_password(context) do
    verifier = Argon2.hash_pwd_salt("Synthetic Password 123!")
    Map.put(context, :verifier, verifier)
  end

  defp assert_verifier_cost(%{argon2_cost: {m, t, p}, verifier: verifier} = context) do
    assert verifier =~ "$argon2id$v=19$m=#{Integer.pow(2, m)},t=#{t},p=#{p}$"
    context
  end

  defp prepare(context, state, args \\ []),
    do: context.behaviour_driver.prepare_behaviour(context, state, args)

  defp perform(context, action, args \\ []),
    do: context.behaviour_driver.perform_behaviour(context, action, args)

  defp outcome(context, expected, args \\ []) do
    assert context.behaviour_driver.behaviour_outcome?(context, expected, args)
    context
  end
end
