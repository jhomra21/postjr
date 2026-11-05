import { createAuthClient } from "better-auth/client"
import { passkeyClient } from "@better-auth/passkey/client"
import { createSignal, onCleanup } from "solid-js"

export const authClient = createAuthClient({ plugins: [passkeyClient()] })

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
