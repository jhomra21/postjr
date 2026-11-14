import type { JSX } from "@solidjs/web"
import { useLocation } from "@solidjs/router"
import { createEffect, createMemo, createSignal, Loading, Show } from "solid-js"
import { BillingGate } from "./components/Billing.tsx"
import { CommandPalette } from "./components/CommandPalette.tsx"
import { Icon } from "./components/Icons.tsx"
import { LoadFailed } from "./components/LoadFailed.tsx"
import { FerryMark } from "./components/Marks.tsx"
import { PageSkeleton } from "./components/PageHeader.tsx"
import { Sidebar } from "./components/Sidebar.tsx"
import { useLiveEvents } from "./events.ts"
import { useFreshBundle } from "./fresh-bundle.ts"
import { legalPage } from "./pages/Legal.tsx"
import { reviewToken, ReviewPage } from "./pages/Review.tsx"
import { resetLink, SignIn } from "./pages/SignIn.tsx"
import { AgentConsent } from "./pages/AgentConsent.tsx"
import { useSession } from "./session.ts"
import { createSidebarState, useShortcuts } from "./shell.ts"
import { Button, buttonVariants } from "./ui/button.tsx"
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "./ui/sheet.tsx"
import { Skeleton } from "./ui/skeleton.tsx"
import { DeleteReport } from "./components/DeletePost.tsx"
import { Toaster } from "./ui/toast.tsx"
import { useNarrow } from "./viewport.ts"

/**
 * Mounted only while signed in, so the events socket opens with a session.
 * The sidebar is a column from 768px up, an icon rail when collapsed; below
 * that it folds into a top bar whose menu button opens it as a Sheet, closed
 * on every navigation. The command palette opens from Ctrl/Cmd+K, the
 * sidebar's search row or the top bar's search button.
 */
const SignedIn = (props: { children?: JSX.Element }) => {
  useLiveEvents()
  useFreshBundle()
  const narrow = useNarrow()
  const [open, setOpen] = createSignal(false)
  const [paletteOpen, setPaletteOpen] = createSignal(false)
  const [collapsed, toggleSidebar] = createSidebarState()
  // The rail layout (labels gone, icons centred) is drawn once the column has finished closing, so the shrinking column clips the full sidebar
  // instead of the labels vanishing first; opening switches at once and the column reveals it. Without a transition nothing would end, so it follows at once.
  const [railed, setRailed] = createSignal(collapsed())
  createEffect(collapsed, (now) => {
    if (!now || matchMedia("(prefers-reduced-motion: reduce)").matches) setRailed(now)
  })
  useShortcuts({
    palette: () => setPaletteOpen(!paletteOpen()),
    // The phone has no rail to collapse.
    sidebar: () => narrow() || toggleSidebar(),
    paletteOpen,
  })
  const location = useLocation()
  createEffect(
    () => location.pathname,
    () => {
      setOpen(false)
    },
  )

  return (
    <div
      class={["min-h-screen md:grid md:transition-[grid-template-columns] md:duration-250 md:ease-(--ease-drawer) md:motion-reduce:transition-none", collapsed() ? "md:grid-cols-[3rem_minmax(0,1fr)]" : "md:grid-cols-[220px_minmax(0,1fr)]"]}
      onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "grid-template-columns" && setRailed(collapsed())}
    >
      <Show
        when={narrow()}
        fallback={
          <div class="sticky top-0 h-screen self-start overflow-x-hidden overflow-y-auto">
            <Sidebar collapsed={railed()} onToggle={toggleSidebar} onSearch={() => setPaletteOpen(true)} />
          </div>
        }
      >
        <header class="flex items-center gap-2 px-4 py-3">
          <Sheet open={open()} onOpenChange={setOpen}>
            <SheetTrigger class={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="Menu">
              <Icon name="menu" />
            </SheetTrigger>
            <SheetContent side="left">
              <SheetTitle class="sr-only">Menu</SheetTitle>
              <Sidebar onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
          <FerryMark />
          <span class="font-display t-head font-semibold">PostJr</span>
          {/* The phone's primary action lives in the bar, never over the content as a floating button. */}
          <a class={buttonVariants({ class: "ml-auto size-11 px-0" })} href="/compose" aria-label="New post" title="New post">
            <Icon name="compose" />
          </a>
          <Button variant="ghost" size="icon" aria-label="Search" onClick={() => setPaletteOpen(true)}>
            <Icon name="search" />
          </Button>
        </header>
      </Show>
      <main class="flex min-w-0 flex-col">
        <LoadFailed>
          <Loading fallback={<PageSkeleton />}><BillingGate>{props.children}</BillingGate></Loading>
        </LoadFailed>
      </main>
      <CommandPalette open={paletteOpen()} onOpenChange={setPaletteOpen} onToggleSidebar={narrow() ? undefined : toggleSidebar} />
      <DeleteReport />
      <Toaster />
    </div>
  )
}

export const App = (props: { children?: JSX.Element }) => {
  // Public pages need no session, so they never wait for one.
  const Legal = legalPage(location.pathname)

  if (Legal) return <Legal />
  const token = reviewToken(location.pathname)

  if (token) return <ReviewPage token={token} />
  const session = useSession()
  // Passkey attempts refetch even a signed-out session. Keep the form and its
  // errors mounted after the initial load instead of resetting them on refetch.
  const ready = createMemo((loaded = false) => loaded || !session().isPending)

  return (
    <Show when={ready()} fallback={<PageSkeleton />}>
      {/* A reset link works even in a browser signed in to some account; the reset signs every session out. */}
      <Show when={session().data && !resetLink()} fallback={<Loading><SignIn /></Loading>}>
        <Show when={location.pathname === "/agent-consent"} fallback={<SignedIn>{props.children}</SignedIn>}>
          <LoadFailed>
            <Loading fallback={<Skeleton class="mx-auto mt-16 h-64 max-w-sm md:mt-24" />}><AgentConsent /></Loading>
          </LoadFailed>
        </Show>
      </Show>
    </Show>
  )
}
