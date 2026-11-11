import { derivePasswordKey } from "@j-post/domain/password"
import type { JSX } from "@solidjs/web"
import { createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js"
import { getHealth, getMe } from "../api.ts"
import { ApiKeys } from "../components/ApiKeys.tsx"
import { DeleteAccount } from "../components/DeleteAccount.tsx"
import { ConnectedAgents } from "../components/ConnectedAgents.tsx"
import { Feeds } from "../components/Feeds.tsx"
import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { SignInAgain } from "../components/SignInAgain.tsx"
import { formatDateTime } from "../format.ts"
import { authClient, takeLinkError } from "../session.ts"
import { field, friendlyError } from "../form.ts"
import { Badge } from "../ui/badge.tsx"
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
          <Button class="shrink-0" variant="secondary" type="submit" disabled={busy() || list().isPending}>{busy() ? "Please wait…" : "Add a passkey"}</Button>
        </form>
        <Show when={pending()}>
          {(name) => <div class="mt-3"><SignInAgain email={props.email} providers={props.providers} returnTo="/settings" then={async () => void (await add(name()))} /></div>}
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
      <Badge variant="ochre">Not verified</Badge>
      <span class="t-meta text-muted-foreground">This address is not verified.</span>
      <Show when={state() === "sent"} fallback={
        <Button variant="secondary" size="sm" type="button" disabled={state() === "sending"} onClick={send}>Send a verification link</Button>
      }>
        <span class="t-meta" role="status">Sent. Open the link in this browser within the hour.</span>
      </Show>
      <Show when={error()}>{(m) => <span class="t-meta text-rust-ink" role="alert">{m()}</span>}</Show>
    </div>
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
          <Button variant="secondary" type="submit" disabled={busy()}>{busy() ? "Please wait…" : "Change password"}</Button>
        </div>
      </form>
    </SettingsCard>
  )
}

/** One of the page's three groups: a heading over the cards that belong together. */
const Group = (props: { readonly label: string; readonly children: JSX.Element }) => (
  <section class="space-y-4" aria-label={props.label}>
    <h2 class="t-head">{props.label}</h2>
    {props.children}
  </section>
)

const SECTIONS = [
  ["account", "Account"],
  ["password", "Password"],
  ["passkeys", "Passkeys"],
  ["feeds", "Feeds"],
  ["api-keys", "API keys"],
  ["agents", "Agents"],
] as const

export const Settings = () => {
  const me = createMemo(() => getMe())
  const health = createMemo(() => getHealth())
  /** An email verification link lands here; Better Auth reports a failure as ?error=. */
  const linkError = takeLinkError()
  /** How this account signs in: "credential" (a password), "github", "google". Passkey-only accounts have none of them. */
  const providers = createMemo(async () => new Set(((await authClient.listAccounts()).data ?? []).map((a) => a.providerId)))
  // The section whose top is highest in the upper third of the screen is the one the page is on; a click on its link names it at once.
  const [current, setCurrent] = createSignal<string>(SECTIONS[0][0])
  const visible = () => SECTIONS.filter(([id]) => id !== "password" || providers().has("credential"))

  onSettled(() => {
    const seen = new Set<string>()

    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) seen.add(e.target.id)
          else seen.delete(e.target.id)
        }

        const first = SECTIONS.find(([id]) => seen.has(id))

        if (first) setCurrent(first[0])
      },
      { rootMargin: "0px 0px -66% 0px" },
    )

    for (const [id] of SECTIONS) {
      const section = document.getElementById(id)

      if (section) observer.observe(section)
    }

    return () => observer.disconnect()
  })

  return (
    <>
      <PageHeader title="Settings" finding={me().email} />
      {/* From md up the sections are a 160px column beside the cards, the current one on the sidebar's beige; on a phone one full-width menu that lists them all. */}
      {/* On a phone the section menu stays at the top while the cards scroll under it, and a section it jumps to clears it (64px = its 44px and 8px of padding either side). */}
      <PageBody narrow class="max-md:[&_[id]]:scroll-mt-16 md:grid md:grid-cols-[160px_minmax(0,1fr)] md:items-start md:gap-8">
      <nav class="sticky top-0 z-20 -mx-5 mb-4 bg-background px-5 py-2 md:top-6 md:mx-0 md:mb-0 md:flex md:flex-col md:gap-1 md:bg-transparent md:p-0" aria-label="Settings sections" data-own-current>
        <div class="relative md:hidden">
          <label class="sr-only" for="settings-section">Section</label>
          <span class="t-input pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" aria-hidden="true">Section:</span>
          <select
            id="settings-section"
            class={[inputClass, "h-11 appearance-none pr-9 pl-[5.5rem] t-input! font-medium!"]}
            value={current()}
            onChange={(e) => {
              setCurrent(e.currentTarget.value)
              document.getElementById(e.currentTarget.value)?.scrollIntoView()
            }}
          >
            <For each={visible()}>{([id, label]) => <option value={id}>{label}</option>}</For>
          </select>
          <Icon name="chevron" class="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground" />
        </div>
        <For each={visible()}>
          {([id, label]) => (
            <a
              class={buttonVariants({ variant: "ghost", size: "sm", class: ["max-md:hidden md:justify-start", { "bg-accent font-semibold text-foreground": current() === id }] })}
              href={`#${id}`}
              aria-current={current() === id ? "location" : undefined}
              onClick={() => setCurrent(id)}
            >
              {label}
            </a>
          )}
        </For>
      </nav>
      <div class="min-w-0 space-y-10">
        <Group label="Account & security">
          <SettingsCard id="account" heading="account-heading" title="Account">
            <SettingRow label="Name"><p class="wrap-anywhere">{me().name}</p></SettingRow>
            <SettingRow label="Email" help="You sign in with it and get review replies at it.">
              <p class="wrap-anywhere">{me().email}</p>
              <Show when={!me().emailVerified && health().mail}>
                <div class="mt-2"><VerifyEmail email={me().email} /></div>
              </Show>
              <Show when={linkError}>{(message) => <p class="t-meta mt-2 text-rust-ink" role="alert">{message()}</p>}</Show>
            </SettingRow>
          </SettingsCard>

          <Show when={providers().has("credential")}>
            <PasswordChange email={me().email} />
          </Show>

          <Passkeys email={me().email} providers={providers()} />
        </Group>

        <Group label="Publishing & feeds">
          <Feeds />
        </Group>

        <Group label="Developer access">
          <ApiKeys />

          <div id="agents" class="scroll-mt-4"><ConnectedAgents /></div>
        </Group>

        <div id="danger" class="scroll-mt-4 space-y-3 border-t border-rust-line pt-6">
          <h2 class="t-meta font-semibold tracking-wide text-rust-ink uppercase">Danger zone</h2>
          <DeleteAccount email={me().email} providers={providers()} />
        </div>
      </div>
      </PageBody>
    </>
  )
}
