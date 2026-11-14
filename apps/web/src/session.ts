import { createAuthClient } from "better-auth/client"
import { passkeyClient } from "@better-auth/passkey/client"
import { oauthProviderClient } from "@better-auth/oauth-provider/client"
import { createSignal, onCleanup } from "solid-js"

export const authClient = createAuthClient({ plugins: [passkeyClient(), oauthProviderClient()] })

/**
 * Reloads after signing out. A session request still in flight from sign-in
 * can otherwise land after sign-out and restore the old session in the
 * client; the reload also closes the events socket and drops cached data.
 */
export const signOut = async () => {
  await authClient.signOut()
  window.location.assign("/")
}

type SessionState = ReturnType<typeof authClient.useSession.get>

/**
 * Better Auth's Solid package targets Solid 1, so read the framework-neutral
 * session atom instead. Call inside a component; the subscription ends with it.
 */
export const useSession = () => {
  const [session, setSession] = createSignal<SessionState>(authClient.useSession.get())
  onCleanup(authClient.useSession.subscribe((value) => setSession(() => value)))

  return session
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
