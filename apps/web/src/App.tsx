import type { JSX } from "@solidjs/web"
import { useLocation } from "@solidjs/router"
import { createEffect, createMemo, createSignal, Loading, Show } from "solid-js"
import { Icon } from "./components/Icons.tsx"
import { FerryMark } from "./components/Marks.tsx"
import { Sidebar } from "./components/Sidebar.tsx"
import { useLiveEvents } from "./events.ts"
import { legalPage } from "./pages/Legal.tsx"
import { resetLink, SignIn } from "./pages/SignIn.tsx"
import { useSession } from "./session.ts"
import { Button } from "./ui/button.tsx"

/**
 * Mounted only while signed in, so the events socket opens with a session.
 * The sidebar is a column from 768px up; below that it folds into a top bar
 * with a menu button, and the menu closes on every navigation.
 */
const SignedIn = (props: { children?: JSX.Element }) => {
  useLiveEvents()
  const [open, setOpen] = createSignal(false)
  const location = useLocation()
  createEffect(
    () => location.pathname,
    () => {
      setOpen(false)
    },
  )
  return (
    <div class="min-h-screen md:grid md:grid-cols-[240px_minmax(0,1fr)]">
      <header class="flex items-center gap-3 px-4 py-3 md:hidden">
        <FerryMark />
        <span class="font-display text-[17px] font-semibold">J-Post</span>
        <Button variant="secondary" size="icon" class="ml-auto" type="button" aria-label="Menu" aria-expanded={open() ? "true" : "false"} onClick={() => setOpen((o) => !o)}>
          <Icon name={open() ? "close" : "menu"} />
        </Button>
      </header>
      <div class={`${open() ? "fixed inset-0 z-20 overflow-y-auto bg-background pt-14" : "hidden"} md:sticky md:top-0 md:block md:h-screen md:self-start md:overflow-y-auto`}>
        <Sidebar onNavigate={() => setOpen(false)} />
      </div>
      <main class="flex min-w-0 flex-col">
        <Loading fallback={<p class="p-7 text-sm text-muted-foreground">Loading…</p>}>{props.children}</Loading>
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
    <Show when={ready()} fallback={<p class="p-8 text-sm text-muted-foreground">Loading…</p>}>
      {/* A reset link works even in a browser signed in to some account; the reset signs every session out. */}
      <Show when={session().data && !resetLink()} fallback={<Loading><SignIn /></Loading>}>
        <SignedIn>{props.children}</SignedIn>
      </Show>
    </Show>
  )
}
