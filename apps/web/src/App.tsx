import type { JSX } from "@solidjs/web"
import { useLocation } from "@solidjs/router"
import { createEffect, createMemo, createSignal, Loading, Show } from "solid-js"
import { BillingGate } from "./components/Billing.tsx"
import { CommandPalette } from "./components/CommandPalette.tsx"
import { Icon } from "./components/Icons.tsx"
import { LoadFailed } from "./components/LoadFailed.tsx"
import { FerryMark } from "./components/Marks.tsx"
import { PageSkeleton } from "./components/PageHeader.tsx"
import { Sidebar, SidebarToggle } from "./components/Sidebar.tsx"
import { SupportDialog } from "./components/Support.tsx"
import { useLiveEvents } from "./events.ts"
import { useFreshBundle } from "./fresh-bundle.ts"
import { legalPage } from "./pages/Legal.tsx"
import { reviewToken, ReviewPage } from "./pages/Review.tsx"
import { resetLink, SignIn } from "./pages/SignIn.tsx"
import { AgentConsent } from "./pages/AgentConsent.tsx"
import { useSession } from "./session.ts"
import { createSidebarState, useShortcuts, watchScrolled } from "./shell.ts"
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
  // On collapse the rail state follows once the column has closed, so the shrinking column clips the labels in place instead of them vanishing
  // first; on expand it switches at once and the column reveals them. Without a transition nothing would end, so it follows at once.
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
      class={["min-h-screen md:grid md:transition-[grid-template-columns,--page-start] md:duration-250 md:ease-(--ease-drawer) md:motion-reduce:transition-none", collapsed() ? "md:grid-cols-[3rem_minmax(0,1fr)] md:[--page-start:8px]" : "md:grid-cols-[220px_minmax(0,1fr)]"]}
      onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "grid-template-columns" && setRailed(collapsed())}
    >
      <div ref={watchScrolled} class="pointer-events-none absolute top-0 h-px w-full" aria-hidden="true" />
      <Show
        when={narrow()}
        fallback={
          <div class="sticky top-0 h-screen self-start overflow-x-hidden overflow-y-auto">
            <Sidebar collapsed={railed()} closing={collapsed()} docked onSearch={() => setPaletteOpen(true)} />
            <SidebarToggle collapsed={collapsed()} onToggle={toggleSidebar} />
          </div>
        }
      >
        <header data-app-bar class="sticky top-0 z-30 flex h-17 items-center gap-2 bg-background px-4">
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
          <span data-bar-name class="font-display t-head font-semibold">PostJr</span>
          {/* The phone's primary action lives in the bar, never over the content as a floating button. */}
          <a data-bar-actions class={buttonVariants({ class: "ml-auto size-11 px-0" })} href="/compose" aria-label="New post" title="New post">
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
      <SupportDialog />
      <Toaster />
    </div>
  )
}

/**
 * Public pages need no session, so they never wait for one. They follow the router's location, not the address at load: a link between
 * them navigates in the page, and the page shown has to change with it.
 */
export const App = (props: { children?: JSX.Element }) => {
  const route = useLocation()
  const legal = createMemo(() => legalPage(route.pathname, route.search))
  const token = createMemo(() => reviewToken(route.pathname))

  return (
    <Show when={legal()} keyed fallback={<Show when={token()} keyed fallback={<Private>{props.children}</Private>}>{(t) => <ReviewPage token={t} />}</Show>}>
      {(Legal) => <Legal />}
    </Show>
  )
}

const Private = (props: { children?: JSX.Element }) => {
  const route = useLocation()
  const session = useSession()
  // Passkey attempts refetch even a signed-out session. Keep the form and its
  // errors mounted after the initial load instead of resetting them on refetch.
  const ready = createMemo((loaded = false) => loaded || !session().isPending)

  return (
    <Show when={ready()} fallback={<PageSkeleton />}>
      {/* A reset link works even in a browser signed in to some account; the reset signs every session out. */}
      <Show when={session().data && !resetLink()} fallback={<Loading><SignIn /></Loading>}>
        <Show when={route.pathname === "/agent-consent"} fallback={<SignedIn>{props.children}</SignedIn>}>
          <LoadFailed>
            <Loading fallback={<Skeleton class="mx-auto mt-16 h-64 max-w-sm md:mt-24" />}><AgentConsent /></Loading>
          </LoadFailed>
        </Show>
      </Show>
    </Show>
  )
}
