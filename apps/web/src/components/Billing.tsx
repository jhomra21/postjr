import type { BillingStatus } from "@postjr/domain/api"
import { DAY_MS, PLAN } from "@postjr/domain/billing"
import type { JSX } from "@solidjs/web"
import { useLocation } from "@solidjs/router"
import { createMemo, Errored, Show } from "solid-js"
import { api, getBilling } from "../api.ts"
import { formatDayShort } from "../format.ts"
import { useAction } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { PageBody, PageHeader } from "./PageHeader.tsx"
import { SettingRow, SettingsCard } from "./SettingsCard.tsx"

type Billing = BillingStatus

export const BILLING_HREF = "/settings?section=billing"

const PRICE = `$${PLAN.priceCents / 100}`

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
      return b.trialRefused ? "No free trial for this card" : "Cancelled"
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
    ? `This card has already had a free trial. Start the plan to continue; you will be charged ${PRICE} today.`
    : b.trialAvailable
      ? `Card required; you are charged ${PRICE} on ${formatDayShort(Date.now() + PLAN.trialDays * DAY_MS)} unless you cancel.`
      : `Your free trial was already used; you are charged ${PRICE} today.`

const Plan = () => (
  <p class="t-body">
    {PLAN.name} · {PRICE} per month · up to {PLAN.accounts} accounts
  </p>
)

const StartButton = (props: { readonly billing: Billing; readonly size?: "lg" }) => {
  const checkout = useLeave(api.startCheckout)

  return (
    <div class="space-y-2">
      <Button size={props.size} pending={checkout.busy()} onClick={checkout.leave}>
        {props.billing.trialAvailable ? `Start your ${PLAN.trialDays}-day free trial` : `Subscribe for ${PRICE} a month`}
      </Button>
      <ActionError error={checkout.error()} />
    </div>
  )
}

/** The step a workspace without a plan sees: the plan, what it costs and when, and the one button to Checkout. */
const TrialStep = (props: { readonly billing: Billing }) => (
  <>
    <PageHeader title={`Start your ${PLAN.trialDays}-day free trial`} narrow />
    <PageBody narrow>
      <section class="card space-y-4" aria-labelledby="trial-plan">
        <h2 class="t-head" id="trial-plan">{PLAN.name} plan</h2>
        <Plan />
        <p class="t-meta text-muted-foreground">{chargeLine(props.billing)}</p>
        <StartButton billing={props.billing} size="lg" />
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

const Gate = (props: { children?: JSX.Element }) => {
  const billing = createMemo(() => getBilling())
  const location = useLocation()
  const needsPlan = () => billing().enabled && !billing().exempt && billing().status === "none" && location.pathname !== "/settings"

  return (
    <Show when={!needsPlan()} fallback={<TrialStep billing={billing()} />}>
      <Show when={billing().status === "past_due" && billing().graceEndsAt}>
        {(day) => (
          <div class="border-b border-rust-ink/30 bg-rust-soft page-x py-3 text-rust-ink" role="status">
            <p class="t-body">
              {billing().lapsed ? "Your last payment failed, so scheduling and connecting are paused. Update your card in " : `Your last payment failed. You can schedule posts until ${formatDayShort(day())}; update your card in `}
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
  const managed = () => billing().status === "trialing" || billing().status === "active" || billing().status === "past_due"
  const location = useLocation()
  // Back from Stripe with a payment whose confirmation (a webhook) has not arrived: the plan is on its way, so Checkout is not offered again. The server refuses it too.
  const finishing = () => billing().status === "incomplete" || (billing().status === "none" && new URLSearchParams(location.search).get("checkout") === "success")

  return (
    <SettingsCard id="billing" heading="billing-heading" title="Billing" help="One plan for the whole workspace.">
      <SettingRow compact label="Plan">
        <Plan />
      </SettingRow>
      <SettingRow compact label="Status">
        <p class="t-body" data-testid="billing-status">{statusLine(billing(), finishing())}</p>
      </SettingRow>
      <SettingRow compact label="Accounts">
        <p class="t-body" data-testid="billing-accounts">
          {billing().accountsUsed} of {billing().accountLimit ?? PLAN.accounts} used
        </p>
      </SettingRow>
      <Show when={billing().enabled && !billing().exempt && !finishing()}>
        <SettingRow compact label={managed() ? "Manage" : "Start"} help={managed() ? "Change your card, see invoices or cancel." : chargeLine(billing())}>
          <Show when={managed()} fallback={<StartButton billing={billing()} />}>
            <div class="space-y-2">
              <Button variant="secondary" pending={portal.busy()} onClick={portal.leave}>Manage billing</Button>
              <ActionError error={portal.error()} />
            </div>
          </Show>
        </SettingRow>
      </Show>
    </SettingsCard>
  )
}
