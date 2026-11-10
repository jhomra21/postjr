import { derivePasswordKey } from "@j-post/domain/password"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { api, getApiKeys, getHealth, getMe, messageOf } from "../api.ts"
import { DeleteAccount } from "../components/DeleteAccount.tsx"
import { ConnectedAgents } from "../components/ConnectedAgents.tsx"
import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { SignInAgain } from "../components/SignInAgain.tsx"
import { formatDateTime } from "../format.ts"
import { authClient, takeLinkError } from "../session.ts"
import { field } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"
import { Input } from "../ui/input.tsx"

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
      setError(err instanceof Error ? err.message : "Passkey update failed. Try again.")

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
    <section class={[cardClass, "space-y-4 p-4"]} aria-labelledby="passkeys-heading">
      <div>
        <h2 class="font-semibold" id="passkeys-heading">Passkeys</h2>
        <p class="text-sm text-muted-foreground">Sign in with your device's fingerprint, face recognition, or security key.</p>
      </div>
      <form class="flex flex-wrap gap-2" onSubmit={async (event) => {
        event.preventDefault()
        const form = event.currentTarget

        if (await add(field(form, "name").trim())) form.reset()
      }}>
        <Input class="min-w-0 flex-1" name="name" aria-label="Passkey name" placeholder="Passkey name, e.g. laptop" required disabled={busy()} />
        <Button type="submit" disabled={busy() || list().isPending}>{busy() ? "Please wait…" : "Add a passkey"}</Button>
      </form>
      <Show when={pending()}>
        {(name) => <SignInAgain email={props.email} providers={props.providers} returnTo="/settings" then={async () => void (await add(name()))} />}
      </Show>
      <Show when={error() || list().error?.message}>
        {(message) => <p class="text-sm text-destructive" role="alert">{message()}</p>}
      </Show>
      <Show when={!list().isPending} fallback={<p class="text-sm text-muted-foreground" role="status">Loading passkeys…</p>}>
        <ul class="divide-y divide-rule text-sm">
          <For each={list().data ?? []} fallback={!list().error && <li class="text-muted-foreground">No passkeys yet.</li>}>
            {(key) => (
              <li class="flex flex-wrap items-center gap-3 py-2">
                <span class="min-w-0 break-words font-medium">{key.name || "Passkey"}</span>
                <Show when={key.createdAt}><span class="text-muted-foreground">Created {formatDateTime(new Date(key.createdAt!).getTime())}</span></Show>
                <Button variant="destructive" class="ml-auto" type="button" disabled={busy()} aria-label={`Delete passkey ${key.name || "Passkey"}`}
                  onClick={() => change(() => authClient.passkey.deletePasskey({ id: key.id }))}>Delete</Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}

/** A verified address lets a GitHub or Google sign-in with the same email join this account. */
const VerifyEmail = (props: { email: string }) => {
  const [state, setState] = createSignal<"idle" | "sending" | "sent">("idle")
  const [error, setError] = createSignal<string | null>(null)

  const send = async () => {
    setState("sending")
    setError(null)
    const result = await authClient.sendVerificationEmail({ email: props.email, callbackURL: "/settings" }).catch((cause: unknown) => ({ error: { message: messageOf(cause) } }))

    if (result.error) {
      setError(result.error.message ?? "The link was not sent. Try again.")
      setState("idle")
    } else setState("sent")
  }

  return (
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-muted-foreground">This address is not verified.</span>
      <Show when={state() === "sent"} fallback={
        <Button variant="secondary" type="button" disabled={state() === "sending"} onClick={send}>Send a verification link</Button>
      }>
        <span role="status">Sent. Open the link in this browser within the hour.</span>
      </Show>
      <Show when={error()}>{(m) => <span class="text-destructive" role="alert">{m()}</span>}</Show>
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
      setResult({ ok: false, message: err instanceof Error ? err.message : "The password was not changed. Try again." })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section class={[cardClass, "space-y-4 p-4"]} aria-labelledby="password-heading">
      <h2 class="font-semibold" id="password-heading">Password</h2>
      <form class="grid gap-3 sm:max-w-sm" onSubmit={submit}>
        <label class="text-sm">
          <span class="label">Current password</span>
          <Input name="current-password" type="password" autocomplete="current-password" required disabled={busy()} />
        </label>
        <label class="text-sm">
          <span class="label">New password</span>
          <Input name="new-password" type="password" minlength="8" autocomplete="new-password" required disabled={busy()} />
        </label>
        <label class="text-sm">
          <span class="label">Repeat new password</span>
          <Input name="repeat-password" type="password" minlength="8" autocomplete="new-password" required disabled={busy()} />
        </label>
        <Show when={result()}>
          {(r) => <p class={`text-sm ${r().ok ? "text-moss" : "text-destructive"}`} role={r().ok ? "status" : "alert"}>{r().message}</p>}
        </Show>
        <Button class="justify-self-start" type="submit" disabled={busy()}>{busy() ? "Please wait…" : "Change password"}</Button>
      </form>
    </section>
  )
}

export const Settings = () => {
  const me = createMemo(() => getMe())
  const health = createMemo(() => getHealth())
  /** An email verification link lands here; Better Auth reports a failure as ?error=. */
  const linkError = takeLinkError()
  const keys = createMemo(() => getApiKeys())
  /** How this account signs in: "credential" (a password), "github", "google". Passkey-only accounts have none of them. */
  const providers = createMemo(async () => new Set(((await authClient.listAccounts()).data ?? []).map((a) => a.providerId)))
  const [created, setCreated] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)

  return (
    <>
      <PageHeader title="Settings" finding={me().email} />
      <PageBody class="max-w-3xl space-y-6">
      <section class={[cardClass, "space-y-2 p-4 text-sm"]}>
        <h2 class="font-semibold">Account</h2>
        <p>{me().name} · {me().email}</p>
        <Show when={!me().emailVerified && health().mail}>
          <VerifyEmail email={me().email} />
        </Show>
        <Show when={linkError}>{(message) => <p class="text-destructive" role="alert">{message()}</p>}</Show>
      </section>

      <Show when={providers().has("credential")}>
        <PasswordChange email={me().email} />
      </Show>

      <Passkeys email={me().email} providers={providers()} />

      <section class={[cardClass, "space-y-4 p-4"]}>
        <div>
          <h2 class="font-semibold">API keys</h2>
          <p class="text-sm text-muted-foreground">
            Send a key as <code>Authorization: Bearer &lt;key&gt;</code> to <code>/v1</code> or to the MCP server at <code>/mcp</code>.
          </p>
        </div>
        <form
          class="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget
            setError(null)

            try {
              const key = await api.createKey(field(form, "name"))
              setCreated(key.key)
              form.reset()
            } catch (err) {
              setError(messageOf(err))
            }
          }}
        >
          <Input name="name" placeholder="Key name, e.g. laptop agent" aria-label="Key name" required />
          <Button class="shrink-0" type="submit">Create key</Button>
        </form>
        <Show when={created()}>
          {(key) => (
            <div class="rounded-field bg-moss-soft p-3 text-sm">
              <p class="mb-1 font-medium">Copy this key now. It is not shown again.</p>
              <code class="break-all" data-testid="new-api-key">{key()}</code>
            </div>
          )}
        </Show>
        <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert">{m()}</p>}</Show>
        <ul class="divide-y divide-rule text-sm">
          <For each={keys()}>
            {(k) => (
              <li class="flex items-center gap-3 py-2">
                <span class="font-medium">{k.name}</span>
                <code class="text-muted-foreground">{k.prefix}…</code>
                <span class="text-muted-foreground">{k.lastUsedAt ? `used ${formatDateTime(k.lastUsedAt)}` : "never used"}</span>
                <Button variant="destructive" class="ml-auto" type="button" onClick={() => void api.revokeKey(k.id)}>Revoke</Button>
              </li>
            )}
          </For>
        </ul>
      </section>

      <ConnectedAgents />
      <DeleteAccount email={me().email} providers={providers()} />
      </PageBody>
    </>
  )
}
