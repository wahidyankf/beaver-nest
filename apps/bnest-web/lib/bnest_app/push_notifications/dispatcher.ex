defmodule BnestApp.PushNotifications.Dispatcher do
  @moduledoc """
  Owns the delivery's claim/attempt/transition lifecycle (tech-doc 002's
  "Delivery claim and transition"). `BnestApp.PushNotifications.dispatch_all_due!/0`
  is the production entry point (called from the periodic sweep, see
  `BnestApp.Scheduler`'s tick).

  Each `attempt/0` claims the due delivery with the lowest ID through the configured
  `Ports.DeliveryStore`, sends its message to its subscription through the configured
  `Ports.PushSender`, and records the transition `Domain.Policy` classifies the outcome
  as, disabling a subscription the provider reports gone. A delivery claimed past the
  one-hour ceiling is retired as `"ceiling"` without being sent.
  """

  alias BnestApp.FamilyChat
  alias BnestApp.PushNotifications
  alias BnestApp.PushNotifications.Domain.Policy
  alias BnestApp.PushNotifications.Ports.DeliveryStore
  alias BnestApp.PushNotifications.Ports.SubscriptionStore

  @lease_seconds 120

  @doc """
  Claims the one due delivery with the lowest ID and runs its next attempt.

  Takes the sweep time as `now` so unit tests stamp their stores with the same
  test-owned time instead of the system clock; production callers omit it.
  """
  @spec attempt(DateTime.t()) :: {:ok, map()} | {:error, :no_due_delivery}
  def attempt(now \\ DateTime.utc_now()) do
    FamilyChat.ensure_ready!()
    deliveries = PushNotifications.adapter(:delivery_store).new()
    subscriptions = PushNotifications.adapter(:subscription_store).new()

    case DeliveryStore.claim_due(deliveries, now, DateTime.add(now, @lease_seconds, :second)) do
      nil ->
        {:error, :no_due_delivery}

      delivery ->
        outcome = outcome(deliveries, subscriptions, delivery, now)
        transition(deliveries, subscriptions, delivery, outcome, now)
    end
  end

  # The one-hour ceiling is absolute: a delivery claimed past it (a late sweep) is retired
  # without being sent.
  defp outcome(deliveries, subscriptions, delivery, now) do
    if Policy.past_ceiling?(delivery.created_at, now),
      do: :ceiling,
      else: outcome(deliveries, subscriptions, delivery)
  end

  defp outcome(deliveries, subscriptions, delivery) do
    with %{} = message <- DeliveryStore.message(deliveries, delivery.message_id),
         %{} = subscription <- SubscriptionStore.fetch(subscriptions, delivery.subscription_id) do
      payload =
        Policy.build_payload(
          message.id,
          message.sender_display_name,
          message.body,
          message.room_slug
        )

      result = PushNotifications.adapter(:push_sender).send(subscription, payload)
      Policy.classify_result(result)
    else
      nil -> :terminal
    end
  end

  defp transition(deliveries, _subscriptions, delivery, :delivered, now) do
    :ok = DeliveryStore.finalize!(deliveries, delivery.id, "delivered", nil, now, now)
    {:ok, %{state: "delivered", next_attempt_at: nil, attempt: delivery.attempt}}
  end

  defp transition(deliveries, subscriptions, delivery, :gone, now) do
    :ok = DeliveryStore.finalize!(deliveries, delivery.id, "terminal", "gone", nil, now)
    :ok = SubscriptionStore.disable_gone!(subscriptions, delivery.subscription_id, now)
    {:ok, %{state: "terminal", next_attempt_at: nil, attempt: delivery.attempt}}
  end

  defp transition(deliveries, _subscriptions, delivery, :terminal, now) do
    :ok = DeliveryStore.finalize!(deliveries, delivery.id, "terminal", "provider", nil, now)
    {:ok, %{state: "terminal", next_attempt_at: nil, attempt: delivery.attempt}}
  end

  defp transition(deliveries, _subscriptions, delivery, :ceiling, now) do
    :ok = DeliveryStore.finalize!(deliveries, delivery.id, "terminal", "ceiling", nil, now)
    {:ok, %{state: "terminal", next_attempt_at: nil, attempt: delivery.attempt}}
  end

  defp transition(deliveries, subscriptions, delivery, :retryable, now) do
    case Policy.next_wait_seconds(delivery.attempt, delivery.created_at, now) do
      nil ->
        transition(deliveries, subscriptions, delivery, :ceiling, now)

      wait_seconds ->
        next_attempt_at = DateTime.add(now, wait_seconds, :second)
        :ok = DeliveryStore.retry!(deliveries, delivery.id, next_attempt_at, now)
        {:ok, %{state: "retryable", next_attempt_at: next_attempt_at, attempt: delivery.attempt}}
    end
  end
end
