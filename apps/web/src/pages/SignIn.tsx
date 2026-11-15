import { createMemo, createSignal, Show } from "solid-js"
import { derivePasswordKey } from "@postjr/domain/password"
import { getHealth } from "../api.ts"
import { Captcha, resetCaptcha } from "../components/Captcha.tsx"
import { Icon, type IconName } from "../components/Icons.tsx"
import { FerryMark, ProviderMark } from "../components/Marks.tsx"
import { authClient, takeLinkError } from "../session.ts"
import { field, useLeaving } from "../form.ts"
import { Button } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"
import { Input } from "../ui/input.tsx"


/**
 * The emailed reset link: /reset-password?token=…&email=…. The email is part
 * of the password key's salt, so the new key is derived for that address.
 */
export const resetLink = () => {
  if (location.pathname !== "/reset-password") return null
  const params = new URLSearchParams(location.search)
  const token = params.get("token")
  const email = params.get("email")

  return token && email ? { token, email } : null
}

type Mode = "sign-in" | "sign-up" | "forgot" | "reset"

/** What the link under the form offers from each mode. */
const SWITCH_LABELS: Record<Mode, string> = { "sign-in": "No account yet? Create one", "sign-up": "Already have an account? Sign in", forgot: "Back to sign in", reset: "Back to sign in" }

const INTROS: Record<Mode, string> = {
  "sign-in": "Sign in to PostJr.",
  "sign-up": "Create your PostJr account.",
  forgot: "We will email you a link to choose a new password.",
  reset: "Choose a new password.",
}

const SUBMITS: Record<Mode, string> = { "sign-in": "Sign in", "sign-up": "Create an account", forgot: "Email me a link", reset: "Save and sign in" }

const SUBMIT_ICONS: Record<Mode, IconName> = { "sign-in": "signIn", "sign-up": "accounts", forgot: "mail", reset: "signIn" }

/** What a refusal from Better Auth says here: the limits and the sign-up check in plain words, anything else as Better Auth worded it. */
const refusal = (mode: Mode, error: { readonly status: number; readonly code?: string | undefined; readonly message?: string | undefined }) => {
  if (error.status === 429) return mode === "sign-in" ? "Too many tries. Wait a minute, then try again." : "Too many tries from this network. Wait an hour, then try again."

  if (error.code === "VERIFICATION_FAILED" || error.code === "MISSING_RESPONSE") return "We could not confirm you are a person. Reload the page and try again."

  return error.message ?? "That did not work."
}

/** Without WebAuthn the browser cannot run a passkey sign-in, so the button is not offered. */
const PASSKEYS = "PublicKeyCredential" in window

export const SignIn = () => {
  const health = createMemo(() => getHealth())
  const reset = resetLink()
  const [mode, setMode] = createSignal<Mode>(reset ? "reset" : "sign-in")
  const [error, setError] = createSignal<string | null>(takeLinkError())
  const [notice, setNotice] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  /** Which button waits: the form's own, or the passkey's. */
  const [via, setVia] = createSignal<"form" | "passkey">("form")
  const [leaving, setLeaving] = useLeaving<"github" | "google">()
  /** Sign-up carries Cloudflare's token when the instance asks for the check (health.captchaSiteKey). */
  const [captchaToken, setCaptchaToken] = createSignal<string | null>(null)
  const captchaOn = () => health().captchaSiteKey !== null

  const switchTo = (next: Mode) => {
    // Leaving the reset page reloads at /, so signing in lands on a real route.
    if (mode() === "reset") return location.assign("/")
    setError(null)
    setNotice(null)
    setMode(next)
  }

  const submit = async (event: SubmitEvent) => {
    event.preventDefault()

    if (!(event.currentTarget instanceof HTMLFormElement)) return
    const form = new FormData(event.currentTarget)
    const email = reset && mode() === "reset" ? reset.email : field(form, "email").trim().toLowerCase()
    const checked = mode() === "sign-up" && captchaOn()
    setBusy(true)
    setVia("form")
    setError(null)
    setNotice(null)

    try {
      if (mode() === "forgot") {
        const result = await authClient.requestPasswordReset({ email })

        if (result.error) setError(refusal(mode(), result.error))
        else setNotice("If an account uses that address, a link to choose a new password is on its way. It works for an hour.")

        return
      }

      const password = await derivePasswordKey(field(form, "password"), email, location.origin)

      if (mode() === "reset") {
        const result = await authClient.resetPassword({ newPassword: password, token: reset!.token })

        if (result.error) return setError(result.error.code === "INVALID_TOKEN" ? "This link has expired or was already used. Ask for a new one." : (result.error.message ?? "That did not work."))
      }

      const resetting = mode() === "reset"

      const result = mode() === "sign-up"
        ? await authClient.signUp.email({ email, password, name: field(form, "name") || email, ...(checked && { fetchOptions: { headers: { "x-captcha-response": captchaToken() ?? "" } } }) })
        : await authClient.signIn.email({ email, password })

      if (result.error && resetting) {
        // The reset link is spent: the form goes back to a plain sign-in, which the new password opens.
        setMode("sign-in")
        setNotice("Your password is changed. Sign in with the new one.")
      } else if (result.error) setError(refusal(mode(), result.error))
      // The reset page has no route of its own once signed in; leave its token out of the history too.
      else if (reset) location.replace("/")
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work.")
    } finally {
      // A captcha token is good for one check, whatever became of the attempt (a refusal, or a request that never answered).
      if (checked) {
        setCaptchaToken(null)
        resetCaptcha()
      }

      setBusy(false)
    }
  }

  const signInPasskey = async () => {
    setBusy(true)
    setVia("passkey")
    setError(null)

    try {
      const result = await authClient.signIn.passkey()

      if (result.error) setError(result.error.message ?? "Passkey sign-in did not finish.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey sign-in did not finish.")
    } finally {
      setBusy(false)
    }
  }

  const social = async (provider: "github" | "google") => {
    setLeaving(provider)

    try {
      const result = await authClient.signIn.social({ provider, callbackURL: "/" })

      if (result?.error) throw new Error(result.error.message ?? "That did not work.")
    } catch (err) {
      setLeaving(null)
      setError(err instanceof Error ? err.message : "That did not work.")
    }
  }

  return (
    <main class="mx-auto mt-16 max-w-sm px-4 md:mt-24">
      <div class="mb-1 flex items-center gap-2.5">
        <FerryMark size={30} />
        <h1 class="title">PostJr</h1>
      </div>
      <p class="mb-6 t-meta text-muted-foreground">{INTROS[mode()]}</p>
      <form class={[cardClass, "space-y-4 p-5"]} onSubmit={submit} onInput={() => setError(null)}>
        <Show when={mode() === "sign-up"}>
          <div>
            <label class="label" for="name">Name</label>
            <Input id="name" name="name" autocomplete="name" />
          </div>
        </Show>
        <Show when={mode() === "reset"} fallback={
          <div>
            <label class="label" for="email">Email</label>
            <Input id="email" name="email" type="email" autocomplete="email" value={reset?.email ?? ""} required />
          </div>
        }>
          <p class="t-meta">For <span class="font-medium">{reset?.email}</span></p>
          {/* Lets password managers save the new password under the right account. */}
          <input type="hidden" name="email" autocomplete="username" value={reset?.email ?? ""} />
        </Show>
        <Show when={mode() !== "forgot"}>
          <div>
            <label class="label" for="password">{mode() === "reset" ? "New password" : "Password"}</label>
            <Input
              id="password"
              name="password"
              type="password"
              // Sign-in leaves the length to the server; the browser's bubble would block its answer.
              minlength={mode() === "sign-in" ? undefined : "8"}
              autocomplete={mode() === "sign-in" ? "current-password" : "new-password"}
              required
            />
          </div>
        </Show>
        <Show when={mode() === "sign-up" ? health().captchaSiteKey : null}>{(siteKey) => <Captcha siteKey={siteKey()} onToken={setCaptchaToken} />}</Show>
        <Show when={error()}>{(message) => <p class="t-meta text-rust-ink" role="alert">{message()}</p>}</Show>
        <Show when={notice()}>{(message) => <p class="t-meta text-foreground" role="status">{message()}</p>}</Show>
        <Button class="w-full" type="submit" icon={<Icon name={SUBMIT_ICONS[mode()]} />} pending={busy() && via() === "form"} disabled={busy() || leaving() !== null}>
          {SUBMITS[mode()]}
        </Button>
        <Show when={mode() === "sign-in" && health().mail}>
          <button class="t-meta text-muted-foreground underline" type="button" disabled={busy() || leaving() !== null} onClick={() => switchTo("forgot")}>Forgot your password?</button>
        </Show>
        <Show when={mode() === "sign-in" && PASSKEYS}>
          <Button variant="secondary" class="w-full" type="button" icon={<Icon name="key" />} pending={busy() && via() === "passkey"} disabled={busy() || leaving() !== null} onClick={signInPasskey}>Sign in with a passkey</Button>
        </Show>
        <Show when={(mode() === "sign-in" || mode() === "sign-up") && (health().signIn.github || health().signIn.google)}>
          <div class="flex gap-2">
            <Show when={health().signIn.github}>
              <Button variant="secondary" class="flex-1" type="button" icon={<ProviderMark provider="github" />} pending={leaving() === "github"} disabled={busy() || leaving() !== null} onClick={() => void social("github")}>GitHub</Button>
            </Show>
            <Show when={health().signIn.google}>
              <Button variant="secondary" class="flex-1" type="button" icon={<ProviderMark provider="google" />} pending={leaving() === "google"} disabled={busy() || leaving() !== null} onClick={() => void social("google")}>Google</Button>
            </Show>
          </div>
        </Show>
      </form>
      <button class="mt-4 t-meta text-muted-foreground underline" type="button" disabled={busy() || leaving() !== null} onClick={() => switchTo(mode() === "sign-in" ? "sign-up" : "sign-in")}>
        {SWITCH_LABELS[mode()]}
      </button>
      <p class="mt-8 t-meta text-muted-foreground">
        <a class="underline" href={`${health().siteUrl}/privacy`}>Privacy</a> · <a class="underline" href={`${health().siteUrl}/terms`}>Terms</a> · <a class="underline" href={`${health().siteUrl}/data-deletion`}>Deleting your data</a>
      </p>
    </main>
  )
}
