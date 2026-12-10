import { derivePasswordKey } from "@postjr/domain/password"
import { useNavigate, useSearchParams } from "@solidjs/router"
import { createMemo, createSignal, For, Loading, Match, onCleanup, Show, Switch } from "solid-js"
import { getBilling, getHealth, getMe } from "../api.ts"
import { refresh } from "../freshness.ts"
import { ApiKeys } from "../components/ApiKeys.tsx"
import { Webhooks } from "../components/Webhooks.tsx"
import { DeleteAccount } from "../components/DeleteAccount.tsx"
import { BillingCard } from "../components/Billing.tsx"
import { ConnectedAgents } from "../components/ConnectedAgents.tsx"
import { Feeds } from "../components/Feeds.tsx"
import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { SignInAgain } from "../components/SignInAgain.tsx"
import { HelpCard } from "../components/Support.tsx"
import { formatDateTime } from "../format.ts"
import { Skeleton } from "../ui/skeleton.tsx"
import { authClient, takeLinkError } from "../session.ts"
import { field, friendlyError, useLeaving } from "../form.ts"
import type { JSX } from "@solidjs/web"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Icon } from "../components/Icons.tsx"
import { SettingRow, SettingsCard } from "../components/SettingsCard.tsx"
import { Input, inputClass } from "../ui/input.tsx"

/** Adding a passkey needs a sign-in from the last 10 minutes; an older session is asked to sign in again first. */
const Passkeys = (props: { email: string; providers: ReadonlySet<string> }) => {
  const [list, setList] = createSignal(authClient.useListPasskeys.get())
  onCleanup(authClient.useListPasskeys.subscribe((value) => setList(() => value)))
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  /** The name of a passkey waiting on a fresh sign-in. */
  const [pending, setPending] = createSignal<string | null>(null)

  const change = async (run: () => Promise<{ error: { code?: string; message?: string } | null }>) => {
    setBusy(true)
    setError(null)

    try {
      const result = await run()

      if (result.error) setError(result.error.message ?? "Passkey update failed. Try again.")

      return result.error?.code ?? null
    } catch (err) {
      setError(friendlyError(err))

      return "FAILED"
    } finally {
      setBusy(false)
    }
  }

  /** True once the passkey is saved. */
  const add = async (name: string) => {
    const code = await change(() => authClient.passkey.addPasskey({ name }))

    if (code === "SIGN_IN_AGAIN") {
      setError(null)
      setPending(name)
    } else if (code === null) setPending(null)

    return code === null
  }

  return (
    <SettingsCard id="passkeys" heading="passkeys-heading" title="Passkeys" help="Sign in with your device's fingerprint, face recognition, or security key.">
      <SettingRow label="Passkey name" help="Names the device or key you add." for="passkey-name">
        <form class="flex gap-2 md:max-w-md" onSubmit={async (event) => {
          event.preventDefault()
          const form = event.currentTarget

          if (await add(field(form, "name").trim())) form.reset()
        }}>
          <Input id="passkey-name" class="min-w-0 flex-1" name="name" aria-label="Passkey name" placeholder="Passkey name" required disabled={busy()} />
          <Button class="shrink-0" variant="secondary" type="submit" pending={busy()} disabled={list().isPending}>Add a passkey</Button>
        </form>
        <Show when={pending()}>
          {(name) => <div class="mt-3"><SignInAgain email={props.email} providers={props.providers} returnTo="/settings?section=security" then={async () => void (await add(name()))} /></div>}
        </Show>
        <Show when={error() || list().error?.message}>
          {(message) => <p class="t-meta mt-2 text-rust-ink" role="alert">{message()}</p>}
        </Show>
      </SettingRow>
      <Show when={!list().isPending} fallback={<p class="t-meta py-3 text-muted-foreground" role="status">Loading passkeys…</p>}>
        <ul class="divide-y divide-rule">
          <For each={list().data ?? []} fallback={!list().error && <li class="t-meta py-3 text-muted-foreground">No passkeys yet.</li>}>
            {(key) => (
              <li>
                <SettingRow label={key.name || "Passkey"} help={key.createdAt ? `Created ${formatDateTime(new Date(key.createdAt).getTime())}` : undefined}>
                  <div class="flex justify-end">
                    <Button variant="destructive" type="button" disabled={busy()} aria-label={`Delete passkey ${key.name || "Passkey"}`}
                      onClick={() => change(() => authClient.passkey.deletePasskey({ id: key.id }))}>Delete</Button>
                  </div>
                </SettingRow>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </SettingsCard>
  )
}

/** A verified address lets a GitHub or Google sign-in with the same email join this account. */
const VerifyEmail = (props: { email: string }) => {
  const [state, setState] = createSignal<"idle" | "sending" | "sent">("idle")
  const [error, setError] = createSignal<string | null>(null)

  const send = async () => {
    setState("sending")
    setError(null)
    const result = await authClient.sendVerificationEmail({ email: props.email, callbackURL: "/settings" }).catch((cause: unknown) => ({ error: { message: friendlyError(cause) } }))

    if (result.error) {
      setError(result.error.message ?? "The link was not sent. Try again.")
      setState("idle")
    } else setState("sent")
  }

  return (
    <div class="flex flex-wrap items-center gap-2">
      <span class="t-meta inline-flex items-center gap-1.5 text-ochre-ink">
        <i class="size-1.5 shrink-0 rounded-full bg-ochre" aria-hidden="true" />
        Not verified
      </span>
      <Show when={state() === "sent"} fallback={
        <Button variant="secondary" size="sm" type="button" pending={state() === "sending"} onClick={send}>Send a verification link</Button>
      }>
        <span class="t-meta" role="status">Sent. Open the link in this browser within the hour.</span>
        <Button variant="ghost" size="sm" type="button" onClick={send}>Send again</Button>
      </Show>
      <Show when={error()}>{(m) => <span class="t-meta text-rust-ink" role="alert">{m()}</span>}</Show>
    </div>
  )
}

/** The name row with an Edit action like the sign-in rows; Better Auth's update-user call saves it and the "me" query refetches. */
const NameRow = (props: { name: string }) => {
  const [editing, setEditing] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const save = async (event: SubmitEvent) => {
    event.preventDefault()

    if (!(event.currentTarget instanceof HTMLFormElement)) return
    const name = field(event.currentTarget, "name").trim()

    if (name === props.name) return setEditing(false)
    setBusy(true)
    setError(null)
    const result = await authClient.updateUser({ name }).catch((cause: unknown) => ({ error: { message: friendlyError(cause) } }))

    setBusy(false)

    if (result.error) return setError(result.error.message ?? "The name was not saved. Try again.")
    refresh(["me"])
    setEditing(false)
  }

  return (
    <SettingRow
      compact
      label={editing() ? <label for="profile-name">Name</label> : "Name"}
      action={editing() ? undefined : <Button variant="secondary" size="sm" type="button" aria-label="Edit name" onClick={() => setEditing(true)}>Edit</Button>}
    >
      <Show when={editing()} fallback={<p class="t-body wrap-anywhere">{props.name}</p>}>
        <form class="flex flex-wrap gap-2" onSubmit={save}>
          <Input id="profile-name" class="min-w-0 flex-1 basis-48" name="name" value={props.name} required maxlength="100" autocomplete="name" disabled={busy()} />
          <Button variant="secondary" type="submit" pending={busy()}>Save</Button>
          <Button variant="ghost" type="button" disabled={busy()} onClick={() => (setError(null), setEditing(false))}>Cancel</Button>
        </form>
        <Show when={error()}>{(message) => <p class="t-meta mt-2 text-rust-ink" role="alert">{message()}</p>}</Show>
      </Show>
    </SettingRow>
  )
}

/** Both keys are derived here: the Worker refuses raw passwords. Changing it signs out every other session. */
const PasswordChange = (props: { email: string }) => {
  const [busy, setBusy] = createSignal(false)
  const [result, setResult] = createSignal<{ readonly ok: boolean; readonly message: string } | null>(null)

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()

    if (!(event.currentTarget instanceof HTMLFormElement)) return
    const form = event.currentTarget
    const data = new FormData(form)
    const next = field(data, "new-password")

    if (next !== field(data, "repeat-password")) return setResult({ ok: false, message: "The new passwords do not match." })
    setBusy(true)
    setResult(null)

    try {
      const [currentPassword, newPassword] = await Promise.all(
        [field(data, "current-password"), next].map((password) => derivePasswordKey(password, props.email, location.origin)),
      )

      const response = await authClient.changePassword({ currentPassword: currentPassword!, newPassword: newPassword!, revokeOtherSessions: true })

      if (response.error) return setResult({ ok: false, message: response.error.message ?? "The password was not changed. Try again." })
      form.reset()
      setResult({ ok: true, message: "Password changed. Other devices were signed out." })
    } catch (err) {
      setResult({ ok: false, message: friendlyError(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsCard id="password" heading="password-heading" title="Password" help="Changing it signs out every other device.">
      <form class="divide-y divide-rule" onSubmit={submit}>
        <SettingRow label="Current password" for="current-password">
          <Input id="current-password" class="md:max-w-sm" name="current-password" type="password" autocomplete="current-password" required disabled={busy()} />
        </SettingRow>
        <SettingRow label="New password" help="At least 8 characters." for="new-password">
          <Input id="new-password" class="md:max-w-sm" name="new-password" type="password" minlength="8" autocomplete="new-password" required disabled={busy()} />
        </SettingRow>
        <SettingRow label="Repeat new password" for="repeat-password">
          <Input id="repeat-password" class="md:max-w-sm" name="repeat-password" type="password" minlength="8" autocomplete="new-password" required disabled={busy()} />
        </SettingRow>
        <div class="flex items-center justify-end gap-3 py-3">
          <Show when={result()}>
            {(r) => <p class={`t-meta ${r().ok ? "text-moss-ink" : "text-rust-ink"}`} role={r().ok ? "status" : "alert"}>{r().message}</p>}
          </Show>
          <Button variant="secondary" type="submit" pending={busy()}>Change password</Button>
        </div>
      </form>
    </SettingsCard>
  )
}

const PROVIDERS = [["github", "GitHub"], ["google", "Google"]] as const

/** How the account signs in, each with its state and its own action: password and passkeys change in Security, GitHub and Google link here. */
const SignInMethods = (props: { providers: ReadonlySet<string>; offered: { readonly github: boolean; readonly google: boolean } }) => {
  const [list, setList] = createSignal(authClient.useListPasskeys.get())
  onCleanup(authClient.useListPasskeys.subscribe((value) => setList(() => value)))
  const passkeys = () => list().data?.length ?? 0
  const [error, setError] = createSignal<string | null>(null)
  const [linking, setLinking] = useLeaving<string>()

  /** Leaves for the provider's consent page; a refusal comes back as words. */
  const link = async (provider: "github" | "google") => {
    setError(null)
    setLinking(provider)
    const result = await authClient.linkSocial({ provider, callbackURL: "/settings" }).catch((cause: unknown) => ({ error: { message: friendlyError(cause) } }))

    if (result.error) {
      setLinking(null)
      setError(result.error.message ?? "The account was not linked. Try again.")
    }
  }

  const action = (label: string, href: string) => <a class={buttonVariants({ variant: "secondary", size: "sm" })} href={href}>{label}</a>

  const row = (label: string, state: string, act?: JSX.Element) => (
    <SettingRow compact label={label} action={act}>
      <p class="t-body">{state}</p>
    </SettingRow>
  )

  return (
    <SettingsCard id="sign-in" heading="sign-in-heading" title="Sign-in methods" help="What you can use to sign in.">
      {row("Password", props.providers.has("credential") ? "Password set" : "No password", props.providers.has("credential") ? action("Change password", sectionHref("security")) : undefined)}
      {row("Passkeys", passkeys() > 0 ? `${passkeys()} added` : "None added", action("Add passkey", `${sectionHref("security")}#passkeys`))}
      {/* A provider this server does not offer and the account never linked is not a method, so it is not listed. An account signs in
          with one of GitHub or Google (the server refuses a second), so once one is linked the other is not offered. */}
      <For each={PROVIDERS.filter(([id]) => props.providers.has(id) || (props.offered[id] && !PROVIDERS.some(([other]) => props.providers.has(other))))}>
        {([id, label]) => row(
          label,
          props.providers.has(id) ? "Linked" : "Not linked",
          !props.providers.has(id) ? <Button variant="secondary" size="sm" type="button" pending={linking() === id} disabled={linking() !== null} onClick={() => void link(id)}>Link {label}</Button> : undefined,
        )}
      </For>
      <Show when={error()}>{(message) => <p class="t-meta py-3 text-rust-ink" role="alert">{message()}</p>}</Show>
    </SettingsCard>
  )
}

/** One panel at a time; the id is the `?section=` that opens it, and Account (the first) is the page without one. Delete account is in Account's danger zone. */
const SECTIONS = [
  ["account", "Account"],
  ["security", "Security"],
  ["publishing", "Publishing"],
  ["billing", "Billing"],
  ["developer", "Developer access"],
  ["help", "Help"],
] as const

type SectionId = (typeof SECTIONS)[number][0]

const sectionHref = (id: string) => (id === "account" ? "/settings" : `/settings?section=${id}`)

/** A tab in a row from md; a rail item from lg, where the current section is the tinted one. */
const tab = buttonVariants({ variant: "ghost", class: "relative h-11 shrink-0 px-3 whitespace-nowrap t-meta text-muted-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full hover:bg-transparent hover:text-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground aria-[current=page]:after:bg-primary md:h-10 lg:rounded-field lg:after:hidden lg:aria-[current=page]:bg-accent" })

export const Settings = () => {
  const me = createMemo(() => getMe())
  const health = createMemo(() => getHealth())
  const navigate = useNavigate()
  const [search] = useSearchParams<{ section?: string }>()
  /** An email verification link lands here; Better Auth reports a failure as ?error=. */
  const linkError = takeLinkError()
  /** How this account signs in: "credential" (a password), "github", "google". Passkey-only accounts have none of them. */
  const providers = createMemo(async () => new Set(((await authClient.listAccounts()).data ?? []).map((a) => a.providerId)))
  const billing = createMemo(() => getBilling())
  /** Billing is a section only where Stripe is on. */
  const sections = () => SECTIONS.filter(([id]) => id !== "billing" || billing().enabled)
  const current = (): SectionId => sections().find(([id]) => id === search.section)?.[0] ?? "account"

  return (
    <>
      <PageHeader title="Settings" narrow="rail" bare />
      <PageBody template="rail" class="lg:grid lg:grid-cols-[176px_minmax(0,1fr)] lg:items-start lg:gap-8">
        {/* The sections are a left rail from lg, tabs in one sticky row under the title from md (in the page, not a second sidebar); on a phone one full-width menu that lists them all. */}
        <nav data-rule="max-lg" class="sticky top-[calc(var(--head-pinned)-1px)] z-20 -mx-5 mb-4 bg-background px-5 py-2 [--rule-end:20px] [--rule-start:20px] md:mx-0 md:mb-6 md:px-0 md:py-0 md:[--rule-end:0px] md:[--rule-start:0px] lg:top-[calc(var(--head-pinned)+16px)] lg:mb-0" aria-label="Settings sections" data-own-current>
          <div class="relative md:hidden">
            <span class="t-input pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" aria-hidden="true">Section:</span>
            <select
              id="settings-section"
              aria-label="Section"
              class={[inputClass, "h-11 appearance-none pr-9 pl-[5.5rem] t-input! font-medium!"]}
              value={current()}
              onChange={(e) => navigate(sectionHref(e.currentTarget.value))}
            >
              <For each={sections()}>{([id, label]) => <option value={id}>{label}</option>}</For>
            </select>
            <Icon name="chevron" class="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground" />
          </div>
          <div class="flex gap-1 max-md:hidden lg:flex-col lg:gap-0.5">
            <For each={sections()}>
              {([id, label]) => (
                <a class={tab} href={sectionHref(id)} aria-current={current() === id ? "page" : undefined}>{label}</a>
              )}
            </For>
          </div>
        </nav>
        <div class="min-w-0 space-y-4">
          <Switch>
            <Match when={current() === "account"}>
              <SettingsCard id="account" heading="account-heading" title="Profile">
                <NameRow name={me().name} />
                <SettingRow compact label="Email" help="You sign in with it and get review replies at it.">
                  <p class="t-body wrap-anywhere">{me().email}</p>
                  <Show when={!me().emailVerified && health().mail}>
                    <div class="mt-2"><VerifyEmail email={me().email} /></div>
                  </Show>
                  <Show when={linkError}>{(message) => <p class="t-meta mt-2 text-rust-ink" role="alert">{message()}</p>}</Show>
                </SettingRow>
              </SettingsCard>
              <SignInMethods providers={providers()} offered={health().signIn} />
              <DeleteAccount email={me().email} providers={providers()} />
            </Match>
            <Match when={current() === "security"}>
              <Show when={providers().has("credential")}>
                <PasswordChange email={me().email} />
              </Show>
              <Passkeys email={me().email} providers={providers()} />
            </Match>
            <Match when={current() === "publishing"}><Feeds /></Match>
            <Match when={current() === "billing"}><BillingCard /></Match>
            <Match when={current() === "developer"}>
              <Loading fallback={<Skeleton class="h-48 w-full" />}><ApiKeys /></Loading>
              <Loading fallback={<Skeleton class="h-48 w-full" />}><Webhooks /></Loading>
              <Loading fallback={<Skeleton class="h-48 w-full" />}><ConnectedAgents /></Loading>
            </Match>
            <Match when={current() === "help"}><HelpCard /></Match>
          </Switch>
        </div>
      </PageBody>
    </>
  )
}
