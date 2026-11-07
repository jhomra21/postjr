import type { JSX } from "@solidjs/web"
import { createMemo, For, Loading, Show } from "solid-js"
import { getChannels } from "./api.ts"
import { channelName } from "./format.ts"
import { useLiveEvents } from "./events.ts"
import { legalPage } from "./pages/Legal.tsx"
import { resetLink, SignIn } from "./pages/SignIn.tsx"
import { authClient, useSession } from "./session.ts"

const NAV = [
  ["/", "Queue"],
  ["/compose", "Compose"],
  ["/history", "History"],
  ["/channels", "Channels"],
  ["/settings", "Settings"],
] as const

const ReconnectBanner = () => {
  const channels = createMemo(() => getChannels())
  const broken = () => channels().filter((c) => c.status === "needs_reconnect")
  return (
    <Show when={broken().length > 0}>
      <div class="border-b border-orange-200 bg-orange-50 px-4 py-2 text-sm text-orange-900" role="status">
        {broken().map(channelName).join(", ")} {broken().length === 1 ? "needs" : "need"} reconnecting.{" "}
        <a class="font-medium underline" href="/channels">Open channels</a>
      </div>
    </Show>
  )
}

/**
 * Reloads after signing out. A session request still in flight from sign-in
 * can otherwise land after sign-out and restore the old session in the
 * client; the reload also closes the events socket and drops cached data.
 */
const signOut = async () => {
  await authClient.signOut()
  window.location.assign("/")
}

/** Mounted only while signed in, so the events socket opens with a session. */
const SignedIn = (props: { children?: JSX.Element }) => {
  useLiveEvents()
  return (
    <div class="min-h-screen">
      <header class="border-b border-stone-200 bg-white">
        <div class="mx-auto flex max-w-5xl items-center gap-6 px-4 py-3">
          <a href="/" class="font-semibold">J-Post</a>
          <nav class="flex gap-1 text-sm">
            <For each={NAV}>{([href, label]) => <a class="rounded-md px-3 py-1.5 text-stone-600 hover:bg-stone-100" href={href}>{label}</a>}</For>
          </nav>
          <button class="ml-auto text-sm text-stone-500 hover:text-stone-900" type="button" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>
      <Loading>
        <ReconnectBanner />
      </Loading>
      <main class="mx-auto max-w-5xl px-4 py-8">
        <Loading fallback={<p class="text-sm text-stone-500">Loading…</p>}>{props.children}</Loading>
      </main>
    </div>
  )
}

export const App = (props: { children?: JSX.Element }) => {
  // Public pages need no session, so they never wait for one.
  const Legal = legalPage(location.pathname)
  if (Legal) return <Legal />
  const session = useSession()
  // Passkey attempts refetch even a signed-out session. Keep the form and its
  // errors mounted after the initial load instead of resetting them on refetch.
  const ready = createMemo((loaded = false) => loaded || !session().isPending)
  return (
    <Show when={ready()} fallback={<p class="p-8 text-sm text-stone-500">Loading…</p>}>
      {/* A reset link works even in a browser signed in to some account; the reset signs every session out. */}
      <Show when={session().data && !resetLink()} fallback={<Loading><SignIn /></Loading>}>
        <SignedIn>{props.children}</SignedIn>
      </Show>
    </Show>
  )
}
