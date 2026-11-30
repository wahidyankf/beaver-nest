defmodule BnestApp.Behaviour.ProtectedRouteFlashSteps do
  use ExBdd.StepDefinition

  import ExUnit.Assertions

  # The protected-route response of the last visit. The unit adapter keeps it under
  # `protected_response`, the integration adapter under `response`.
  step "the login page flashes {string}", %{args: [message]} = context do
    response = Map.get(context, :response) || Map.fetch!(context, :protected_response)
    assert Phoenix.Flash.get(response.assigns.flash, :error) == message
    context
  end
end
