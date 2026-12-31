import { createAuthClient } from "better-auth/client"
import { passkeyClient } from "@better-auth/passkey/client"
import { oauthProviderClient } from "@better-auth/oauth-provider/client"
import { createMemo, createSignal, onCleanup } from "solid-js"
import { retryAfterMs, retryRead, retryableStatus } from "./retry.ts"

export const authClient = createAuthClient({
  plugins: [passkeyClient(), oauthProviderClient()],
  fetchOptions: {
    customFetchImpl: (input, init) => {
      const method = init?.method ?? (input instanceof Request ? input.method : "GET")

      return method.toUpperCase() === "GET"
        ? retryRead(
            () => fetch(input, init),
            (response) => response.status === 429 || retryableStatus(response.status),
            init?.signal ?? (input instanceof Request ? input.signal : undefined),
            retryAfterMs,
          )
        : fetch(input, init)
    },
  },
})

/**
 * Reloads after signing out. A session request still in flight from sign-in
 * can otherwise land after sign-out and restore the old session in the
 * client; the reload also closes the events socket and drops cached data.
 */
export const signOut = async () => {
  await authClient.signOut()
  window.location.assign("/")
}

/**
 * Starts a GitHub or Google sign-in: the client leaves the page for the provider's address. Throws when it could not, so the button that
 * waits is freed: an answer with no address to go to would otherwise leave the page waiting for a redirect that never comes.
 */
export const signInWithProvider = async (provider: "github" | "google", callbackURL: string) => {
  const result = await authClient.signIn.social({ provider, callbackURL })

  if (result?.error) throw new Error(result.error.message ?? "That did not work. Try again.")

  if (!result?.data?.url) throw new Error("The sign-in page did not open. Try again.")
}

type SessionState = ReturnType<typeof authClient.useSession.get>

/**
 * Better Auth's Solid package targets Solid 1, so read the framework-neutral
 * session atom instead. Call inside a component; the subscription ends with it.
 *
 * `data` is null both for "no session" and for a check that got no usable
 * answer (a 429, a 5xx, no connection), so read it only once `known`; until
 * then `failure` holds what went wrong with the last check.
 */
export const useSession = () => {
  const [session, setSession] = createSignal<SessionState>(authClient.useSession.get())
  onCleanup(authClient.useSession.subscribe((value) => setSession(() => value)))

  const failure = () => {
    const { data, error } = session()

    return data === null && error !== null && error.status !== 401 ? error : null
  }

  // Passkey attempts and a return to the tab check again even while signed out. The first answer stays known, so the form and its errors
  // are not taken away by a later check that is still out or that fails.
  const known = createMemo((before = false) => before || (!session().isPending && failure() === null))

  return { session, known, failure }
}

/** Codes that auth links (OAuth, email verification) send back as ?error=, in words. */
export const LINK_ERRORS = new Map([
  ["SIGN_IN_TO_VERIFY", "Open the verification link in a browser where you are signed in to the account it was sent for."],
  ["TOKEN_EXPIRED", "That verification link has expired. Send another from Settings."],
  ["INVALID_TOKEN", "That verification link is not valid. Send another from Settings."],
  ["unable_to_link_account", "That sign-in could not be linked. A PostJr account signs in with one of GitHub or Google, and its email must be verified first."],
])

/** Reads ?error= once and drops it from the address bar, so a reload does not show it again. */
export const takeLinkError = () => {
  const params = new URLSearchParams(location.search)
  const code = params.get("error")

  if (!code) return null
  history.replaceState(null, "", location.pathname)

  return LINK_ERRORS.get(code) ?? params.get("error_description") ?? `Sign-in did not finish (${code}). Try again.`
}
