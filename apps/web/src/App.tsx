import type { JSX } from "@solidjs/web"
import { createMemo, For, Loading, Show } from "solid-js"
import { getChannels } from "./api.ts"
import { SignIn } from "./pages/SignIn.tsx"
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
        {broken().map((c) => c.handle).join(", ")} {broken().length === 1 ? "needs" : "need"} reconnecting.{" "}
        <a class="font-medium underline" href="/channels">Open channels</a>
      </div>
    </Show>
  )
}

export const App = (props: { children?: JSX.Element }) => {
  const session = useSession()
  return (
    <Show when={!session().isPending} fallback={<p class="p-8 text-sm text-stone-500">Loading…</p>}>
      <Show when={session().data} fallback={<Loading><SignIn /></Loading>}>
        <div class="min-h-screen">
          <header class="border-b border-stone-200 bg-white">
            <div class="mx-auto flex max-w-5xl items-center gap-6 px-4 py-3">
              <a href="/" class="font-semibold">J-Post</a>
              <nav class="flex gap-1 text-sm">
                <For each={NAV}>{([href, label]) => <a class="rounded-md px-3 py-1.5 text-stone-600 hover:bg-stone-100" href={href}>{label}</a>}</For>
              </nav>
              <button class="ml-auto text-sm text-stone-500 hover:text-stone-900" type="button" onClick={() => authClient.signOut()}>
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
      </Show>
    </Show>
  )
}
