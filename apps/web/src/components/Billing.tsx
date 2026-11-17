import type { BillingStatus } from "@postjr/domain/api"
import { CARD_CHECK_CENTS, CARD_CHECK_FAILED_MESSAGE, DAY_MS, PLANS, TRIAL_DAYS, TRIAL_POSTS_PER_DAY } from "@postjr/domain/billing"
import type { JSX } from "@solidjs/web"
import { useLocation } from "@solidjs/router"
import { createMemo, createSignal, Errored, Show } from "solid-js"
import { api, getBilling } from "../api.ts"
import { formatDayShort } from "../format.ts"
import { useAction } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { PageBody, PageHeader } from "./PageHeader.tsx"
import { PlanPicker, priceLine } from "./PlanPicker.tsx"
import { SettingRow, SettingsCard } from "./SettingsCard.tsx"

type Billing = BillingStatus

export const BILLING_HREF = "/settings?section=billing"

/** The link a refused connect or schedule shows beside its plain message. */
export const BillingLink = () => <a class="t-meta text-primary underline underline-offset-3 hover:text-primary-hover" href={BILLING_HREF}>Open Billing</a>

/** What the plan's state says in plain words, with its date. `returned`: the person is back from a Checkout they paid, and its confirmation has not arrived. */
export const statusLine = (b: Billing, returned = false): string => {
  if (!b.enabled) return "Billing is off on this server"

  if (b.exempt) return "Included with this workspace"

  switch (b.status) {
    case "none":
      return returned ? "Finishing setup" : "No plan yet"
    case "incomplete":
      return "Finishing setup"
    case "trialing":
      return `Trial ends ${formatDayShort(b.trialEnd ?? Date.now())}${b.cancelAtPeriodEnd ? " · cancelled, no charge" : ""}`
    case "active":
      return b.cancelAtPeriodEnd ? `Active · ends ${formatDayShort(b.currentPeriodEnd ?? Date.now())}` : `Active · renews ${formatDayShort(b.currentPeriodEnd ?? Date.now())}`
    case "past_due":
      return b.lapsed ? "Payment failed · scheduling and connecting are paused until you update your card" : `Payment failed · update your card by ${formatDayShort(b.graceEndsAt ?? Date.now())}`
    case "canceled":
      return b.cardCheckFailed ? "Card check failed" : b.trialRefused ? "No free trial for this card" : "Cancelled"
  }
}

/** Sends the browser to Stripe: Checkout to start or restart the plan, the portal to manage it. */
const useLeave = (start: () => Promise<{ readonly url: string }>) => {
  const { busy, error, run } = useAction()

  return { busy, error, leave: () => void run(async () => void (window.location.href = (await start()).url), true) }
}

/** An action's refusal in words; the plan's refusal (`refused`) also links to Billing. */
export const ActionError = (props: { readonly error: string | null; readonly refused?: boolean }) => (
  <Show when={props.error}>
    {(m) => (
      <p class="t-meta text-rust-ink" role="alert">
        {m()} <Show when={props.refused}><BillingLink /></Show>
      </p>
    )}
  </Show>
)

/** The charge line: the day the card is charged when a trial comes first, today when the workspace had its trial already. */
const chargeLine = (b: Billing) =>
  b.trialRefused
    ? "This card has already had a free trial. Choose a plan to continue; you are charged today."
    : b.trialAvailable
      ? `Card required; $${CARD_CHECK_CENTS / 100} is held to check it and released at once. Your first charge is on ${formatDayShort(Date.now() + TRIAL_DAYS * DAY_MS)} unless you cancel.`
      : "Your free trial was already used; you are charged today."

/** The plan the workspace is on, as one line; Starter until it has started one. */
const Plan = (props: { readonly billing: Billing }) => {
  const plan = () => PLANS[props.billing.plan]
  const cents = () => (props.billing.interval === "year" ? plan().yearlyCents : plan().monthlyCents)

  return (
    <p class="t-body" data-testid="billing-plan">
      {plan().name} · ${cents() / 100} per {props.billing.interval} · up to {plan().accounts} accounts
    </p>
  )
}

/** The step a workspace without a plan sees: the plans, what they cost and when, and a button to Checkout on each. */
const TrialStep = (props: { readonly billing: Billing }) => (
  <>
    <PageHeader title={`Start your ${TRIAL_DAYS}-day free trial`} narrow="rail" />
    <PageBody template="rail">
      <section class="space-y-4" aria-labelledby="trial-plan">
        <h2 class="t-head" id="trial-plan">Choose a plan</h2>
        <PlanPicker billing={props.billing} mode="start" />
        <p class="t-meta text-muted-foreground">{chargeLine(props.billing)}</p>
      </section>
    </PageBody>
  </>
)

/** Over every page: a workspace with no plan sees the trial step (Settings stays open, where Billing is), and a failed payment shows one banner with the day scheduling stops. A plan that cannot be read leaves the pages as they are: the server still refuses what the plan does not allow. */
export const BillingGate = (props: { children?: JSX.Element }) => (
  <Errored fallback={() => props.children}>
    <Gate>{props.children}</Gate>
  </Errored>
)

/** What a workspace's plan lets it do, read once from the billing status: every gate, banner and button below asks this and not the status. */
export type Access =
  | { readonly kind: "Open" }
  /** No plan yet: the trial step stands in for the pages. */
  | { readonly kind: "NeedsPlan" }
  /** A failed payment still inside its grace. */
  | { readonly kind: "Grace"; readonly until: number }
  /** Scheduling and connecting are closed: the grace is over, or the plan ended. */
  | { readonly kind: "Paused"; readonly reason: "past_due" | "canceled" }

export const accessOf = (b: Billing): Access => {
  if (!b.enabled || b.exempt) return { kind: "Open" }

  switch (b.status) {
    case "none":
      return { kind: "NeedsPlan" }
    case "past_due":
      return b.lapsed ? { kind: "Paused", reason: "past_due" } : { kind: "Grace", until: b.graceEndsAt ?? Date.now() }
    case "canceled":
      return { kind: "Paused", reason: "canceled" }
    case "trialing":
    case "active":
    case "incomplete":
      return { kind: "Open" }
  }
}

/** The banner's words up to its link to Billing, or null while nothing is closed or about to be. */
const bannerOf = (a: Access) => {
  if (a.kind === "Grace") return `Your last payment failed. You can schedule posts until ${formatDayShort(a.until)}; update your card in `

  if (a.kind !== "Paused") return null

  return a.reason === "past_due" ? "Your last payment failed, so scheduling and connecting are paused. Update your card in " : "Your plan has ended, so scheduling and connecting are paused. Restart it in "
}

const Gate = (props: { children?: JSX.Element }) => {
  const billing = createMemo(() => getBilling())
  const location = useLocation()
  const access = () => accessOf(billing())
  const needsPlan = () => access().kind === "NeedsPlan" && location.pathname !== "/settings"

  return (
    <Show when={!needsPlan()} fallback={<TrialStep billing={billing()} />}>
      <Show when={bannerOf(access())}>
        {(words) => (
          <div class="border-b border-rust-ink/30 bg-rust-soft page-x py-3 text-rust-ink" role="status">
            <p class="t-body">
              {words()}
              <a class="underline underline-offset-3" href={BILLING_HREF}>Billing</a>.
            </p>
          </div>
        )}
      </Show>
      {props.children}
    </Show>
  )
}

/** Settings > Billing: the plan, its state in words, the accounts used, and the one place to manage or start it. */
export const BillingCard = () => {
  const billing = createMemo(() => getBilling())
  const portal = useLeave(api.openPortal)
  const trial = useAction()
  // Starting the plan charges the card today, so it asks once, as a plan change does.
  const [ending, setEnding] = createSignal(false)
  const managed = () => billing().status === "trialing" || billing().status === "active" || billing().status === "past_due"
  const location = useLocation()
  // Back from Stripe with a payment whose confirmation (a webhook) has not arrived: the plan is on its way, so Checkout is not offered again. The server refuses it too.
  const finishing = () => billing().status === "incomplete" || (billing().status === "none" && new URLSearchParams(location.search).get("checkout") === "success")

  return (
    <SettingsCard id="billing" heading="billing-heading" title="Billing" help="Your plan covers the whole workspace.">
      <Show when={managed()}>
        <SettingRow compact label="Plan">
          <Plan billing={billing()} />
        </SettingRow>
      </Show>
      <SettingRow compact label="Status">
        <div class="space-y-1">
          <p class="t-body" data-testid="billing-status">{statusLine(billing(), finishing())}</p>
          <Show when={billing().cardCheckFailed}>
            <p class="t-meta text-muted-foreground" data-testid="billing-card-check">{CARD_CHECK_FAILED_MESSAGE}</p>
          </Show>
        </div>
      </SettingRow>
      <Show when={billing().status === "trialing" && !billing().exempt}>
        <SettingRow compact label="Trial" help={`Until the trial ends: up to ${TRIAL_POSTS_PER_DAY} posts a day, ${billing().accountLimit ?? PLANS[billing().plan].accounts} different accounts, and X numbers start with your plan.`}>
          <div class="space-y-2">
            <Show
              when={ending()}
              fallback={<Button variant="secondary" onClick={() => setEnding(true)}>Start plan now</Button>}
            >
              <div class="space-y-2 rounded-field border border-control bg-card p-3" role="group" aria-label="Confirm starting the plan" data-testid="end-trial-confirm">
                <p class="t-task">{`Start ${PLANS[billing().plan].name} now, ${priceLine(billing().plan, billing().interval)}`}</p>
                <p class="t-meta text-muted-foreground">Your card is charged today and the trial's limits end.</p>
                <div class="flex flex-wrap gap-2">
                  <Button pending={trial.busy()} onClick={() => void trial.run(async () => void (await api.endTrial())).then((ok) => ok && setEnding(false))}>Confirm</Button>
                  <Button variant="ghost" disabled={trial.busy()} onClick={() => setEnding(false)}>Cancel</Button>
                </div>
              </div>
            </Show>
            <ActionError error={trial.error()} />
          </div>
        </SettingRow>
      </Show>
      <SettingRow compact label="Accounts">
        <p class="t-body" data-testid="billing-accounts">
          {billing().accountsUsed} of {billing().accountLimit ?? PLANS[billing().plan].accounts} used
        </p>
      </SettingRow>
      <Show when={billing().enabled && !billing().exempt && !finishing()}>
        <Show when={billing().status !== "past_due"}>
          <SettingRow label={managed() ? "Change plan" : "Choose a plan"} help={managed() ? "Upgrades start now. Switching between monthly and yearly is prorated." : chargeLine(billing())}>
            <PlanPicker billing={billing()} mode={managed() ? "change" : "start"} />
          </SettingRow>
        </Show>
        <Show when={managed()}>
          <SettingRow compact label="Manage" help="Change your card, see invoices or cancel.">
            <div class="space-y-2">
              <Button variant="secondary" pending={portal.busy()} onClick={portal.leave}>Manage billing</Button>
              <ActionError error={portal.error()} />
            </div>
          </SettingRow>
        </Show>
      </Show>
    </SettingsCard>
  )
}
