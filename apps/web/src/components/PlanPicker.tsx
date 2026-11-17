import type { BillingStatus } from "@postjr/domain/api"
import { type Interval, isUpgrade, type PlanChoice, type PlanId, PLANS, priceCentsOf } from "@postjr/domain/billing"
import { createSignal, For, Show } from "solid-js"
import { api } from "../api.ts"
import { useAction } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { ActionError } from "./Billing.tsx"

const dollars = (cents: number) => `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`

export const priceLine = (plan: PlanId, interval: Interval) => `${dollars(priceCentsOf(plan, interval))} per ${interval}`

const chip = "inline-flex h-7 items-center justify-center rounded-field border border-control bg-card px-2.5 t-meta font-medium hover:bg-accent aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:px-3"

/** What a change of plan does, in plain words, before the person confirms it. */
const consequence = (b: BillingStatus, to: PlanChoice) => {
  const target = PLANS[to.plan]
  const sentences: Array<string> = []

  if (to.plan === b.plan) sentences.push(`Your billing period restarts today, and the unused time of the current one is credited.`)
  else if (isUpgrade(b.plan, to.plan)) sentences.push(`${target.name} starts now.${b.status === "trialing" ? " You are still in your free trial, so nothing is charged yet." : " The difference for the rest of this period is charged now."}`)
  else {
    sentences.push(`${target.name} starts now and the unused time is credited to your next invoice.`)
    sentences.push(`Nothing is disconnected: you keep your ${b.accountsUsed} connected ${b.accountsUsed === 1 ? "account" : "accounts"}, but one post goes to at most ${target.accounts}${b.accountsUsed >= target.accounts ? ", and no new account can be connected until you are under that" : ""}.`)
  }

  return sentences.join(" ")
}

const actionLabel = (b: BillingStatus, to: PlanChoice) =>
  to.plan === b.plan ? (to.interval === "year" ? "Switch to yearly" : "Switch to monthly") : isUpgrade(b.plan, to.plan) ? "Upgrade" : "Downgrade"

/**
 * The plans on offer as cards with a Monthly/Yearly switch. `start` sends the person to Checkout with the plan they pick;
 * `change` moves a running plan through Stripe's subscription update, after one confirmation that says what it does.
 */
export const PlanPicker = (props: { readonly billing: BillingStatus; readonly mode: "start" | "change" }) => {
  const intervals = () => (["month", "year"] as const).filter((i) => props.billing.offered.some((o) => o.intervals.includes(i)))
  const [chosen, setChosen] = createSignal<Interval>(props.mode === "change" ? props.billing.interval : "month")
  const interval = () => (intervals().includes(chosen()) ? chosen() : (intervals()[0] ?? "month"))
  const cards = () => props.billing.offered.filter((o) => o.intervals.includes(interval()))
  const [confirming, setConfirming] = createSignal<PlanChoice | null>(null)
  const [picked, setPicked] = createSignal<PlanId | null>(null)
  const action = useAction()
  const isCurrent = (plan: PlanId) => props.mode === "change" && props.billing.plan === plan && props.billing.interval === interval()

  const start = (plan: PlanId) => {
    setPicked(plan)
    void action.run(async () => void (window.location.href = (await api.startCheckout({ plan, interval: interval() })).url), true)
  }

  const confirm = (to: PlanChoice) => action.run(async () => void (await api.changePlan(to))).then((ok) => ok && setConfirming(null))

  return (
    <div class="space-y-3" data-testid="plan-picker">
      <Show when={intervals().length > 1}>
        <div class="flex flex-wrap gap-1.5" role="group" aria-label="Billing period">
          <For each={intervals()}>
            {(i) => (
              <button class={chip} type="button" aria-pressed={interval() === i ? "true" : "false"} data-interval={i} onClick={() => { setChosen(i); setConfirming(null) }}>
                {i === "month" ? "Monthly" : "Yearly"}
              </button>
            )}
          </For>
        </div>
      </Show>
      <ul class="grid gap-3 md:grid-cols-3">
        <For each={cards()}>
          {(offer) => {
            const plan = PLANS[offer.plan]
            const saving = plan.monthlyCents * 12 - plan.yearlyCents

            return (
              <li class="card-surface flex flex-col gap-3 p-4" data-testid="plan-card" data-plan={offer.plan} aria-current={isCurrent(offer.plan) ? "true" : undefined}>
                <div class="space-y-1">
                  <h4 class="t-head">{plan.name}</h4>
                  <p class="t-body" data-testid="plan-price">{priceLine(offer.plan, interval())}</p>
                  <Show when={interval() === "year"}><p class="t-meta text-muted-foreground">{`Saves ${dollars(saving)} a year`}</p></Show>
                </div>
                <ul class="t-meta space-y-0.5 text-muted-foreground">
                  <li>Up to {plan.accounts} connected accounts</li>
                  <li>One post to up to {plan.accounts} accounts</li>
                  <li>Post numbers refresh every {plan.metricsRefreshMinutes} minutes</li>
                </ul>
                <div class="mt-auto">
                  <Show
                    when={props.mode === "change"}
                    fallback={<Button variant="secondary" class="w-full" pending={action.busy() && picked() === offer.plan} disabled={action.busy()} onClick={() => start(offer.plan)}>{props.billing.trialAvailable ? "Start free trial" : "Subscribe"}</Button>}
                  >
                    <Show when={!isCurrent(offer.plan)} fallback={<p class="t-task text-primary">Current plan</p>}>
                      <Button variant="secondary" class="w-full" onClick={() => setConfirming({ plan: offer.plan, interval: interval() })}>{actionLabel(props.billing, { plan: offer.plan, interval: interval() })}</Button>
                    </Show>
                  </Show>
                </div>
              </li>
            )
          }}
        </For>
      </ul>
      <Show when={props.mode === "change" && confirming()}>
        {(to) => (
          <div class="space-y-2 rounded-field border border-control bg-card p-3" role="group" aria-label="Confirm plan change" data-testid="plan-confirm">
            <p class="t-task">{`${actionLabel(props.billing, to())} to ${PLANS[to().plan].name}, ${priceLine(to().plan, to().interval)}`}</p>
            <p class="t-meta text-muted-foreground">{consequence(props.billing, to())}</p>
            <div class="flex flex-wrap gap-2">
              <Button pending={action.busy()} onClick={() => void confirm(to())}>Confirm</Button>
              <Button variant="ghost" disabled={action.busy()} onClick={() => setConfirming(null)}>Cancel</Button>
            </div>
          </div>
        )}
      </Show>
      <ActionError error={action.error()} />
      <Show when={props.mode === "change"}>
        <p class="t-meta text-muted-foreground">A downgrade disconnects nothing. You keep every connected account, but one post goes to at most the new plan's accounts.</p>
      </Show>
    </div>
  )
}
