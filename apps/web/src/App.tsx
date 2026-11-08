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
import { buttonVariants } from "./ui/button.tsx"
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "./ui/sheet.tsx"
import { Toaster } from "./ui/toast.tsx"
import { useNarrow } from "./viewport.ts"

/**
 * Mounted only while signed in, so the events socket opens with a session.
 * The sidebar is a column from 768px up; below that it folds into a top bar
 * whose menu button opens it as a Sheet, closed on every navigation.
 */
const SignedIn = (props: { children?: JSX.Element }) => {
  useLiveEvents()
  const narrow = useNarrow()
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
      <Show
        when={narrow()}
        fallback={
          <div class="sticky top-0 h-screen self-start overflow-y-auto">
            <Sidebar />
          </div>
        }
      >
        <header class="flex items-center gap-3 px-4 py-3">
          <FerryMark />
          <span class="font-display text-[17px] font-semibold">J-Post</span>
          <Sheet open={open()} onOpenChange={setOpen}>
            <SheetTrigger class={buttonVariants({ variant: "secondary", size: "icon", class: "ml-auto" })} aria-label="Menu">
              <Icon name="menu" />
            </SheetTrigger>
            <SheetContent side="left">
              <SheetTitle class="sr-only">Menu</SheetTitle>
              <Sidebar onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
        </header>
      </Show>
      <main class="flex min-w-0 flex-col">
        <Loading fallback={<p class="p-7 text-sm text-muted-foreground">Loading…</p>}>{props.children}</Loading>
      </main>
      <Toaster />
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
