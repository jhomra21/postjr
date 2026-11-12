import type { JSX } from "@solidjs/web"
import { createSignal, Loading, onSettled } from "solid-js"
import { Skeleton } from "../ui/skeleton.tsx"
import { Icon } from "./Icons.tsx"

/**
 * The page's title row: the title in Fraunces, a line of facts under it, the
 * page's controls on the right, and the wave rule the Ferry style draws
 * under every title.
 */
export const PageHeader = (props: { title: string; finding?: JSX.Element; before?: JSX.Element; after?: JSX.Element; inline?: boolean; children?: JSX.Element }) => (
  <>
    {/* `inline`: on a phone the title and the page's controls share one row. `before` and `after` flank the title (the calendar's ‹ ›), the controls follow it. Without it the controls wrap under the title. */}
    <header class={`flex flex-wrap items-start justify-between gap-x-2 gap-y-3 px-5 pt-5 pb-3 md:gap-x-4 md:px-7 md:pt-[22px] ${props.inline ? "max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-1 max-md:gap-y-0 max-md:pt-3" : ""}`}>
      {/* An inline phone grid takes the title row, the wave and the facts line as its own cells (`contents`), so the controls sit beside the title and the facts run the full width under both. */}
      <div class={`min-w-0 ${props.inline ? "max-md:contents" : ""}`}>
        <div class="flex items-center gap-1 max-md:col-start-1 max-md:row-start-1 max-md:gap-0">
          {props.before}
          <h1 class={`title ${props.inline ? "max-md:whitespace-nowrap" : ""}`}>{props.title}</h1>
          {props.after}
        </div>
        {/* Three of the wave's 28px tiles: an accent under the title itself, so it never lands under the page's controls. */}
        <div class="wave mt-1 mb-1.5 w-[84px] opacity-45 max-md:col-start-1 max-md:row-start-2" aria-hidden="true" />
        {props.finding && <div class="t-meta wrap-anywhere text-muted-foreground max-md:col-span-2 max-md:row-start-3">{props.finding}</div>}
      </div>
      {props.children && <div class={`flex flex-wrap items-center gap-2 ${props.inline ? "max-md:col-start-2 max-md:row-start-1 max-md:flex-nowrap max-md:gap-1" : ""}`}>{props.children}</div>}
    </header>
  </>
)

/**
 * On a phone, the page's primary action: a 56px button over the bottom-right
 * corner, clear of the home indicator. A page that shows it pads its body
 * with `fab-clear` so the button never covers the last item.
 */
export const NewPostButton = () => {
  // It slides away while the page scrolls down, so it never sits over a card being read, and returns on the first scroll up. A passive scroll listener, no timer.
  const [away, setAway] = createSignal(false)

  onSettled(() => {
    let last = window.scrollY

    const onScroll = () => {
      const y = window.scrollY

      if (Math.abs(y - last) >= 8) setAway(y > last && y > 120)
      last = y
    }

    window.addEventListener("scroll", onScroll, { passive: true })

    return () => window.removeEventListener("scroll", onScroll)
  })

  return (
    <a
      class={[
        "fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 inline-flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_6px_20px_rgba(31,42,55,.28)] transition-[background-color,scale,translate,opacity] duration-150 ease-(--ease-out) active:scale-[.97] md:hidden motion-reduce:transition-none",
        away() && "pointer-events-none translate-y-24 opacity-0",
      ]}
      href="/compose"
      aria-label="New post"
      title="New post"
      tabindex={away() ? -1 : undefined}
      aria-hidden={away() ? "true" : undefined}
    >
      <Icon name="compose" class="size-6" />
    </a>
  )
}

/** Where a page's rows will land while its data loads. */
const RowSkeletons = () => (
  <div class="space-y-3" role="status" aria-label="Loading">
    <Skeleton class="h-[76px] rounded-card" />
    <Skeleton class="h-[76px] rounded-card" />
    <Skeleton class="h-[76px] rounded-card" />
  </div>
)

/** What a page shows while its data loads when its title is not known yet: a title bar and the rows. */
export const PageSkeleton = () => (
  <div class="px-5 pt-6 md:px-7 md:pt-7">
    <Skeleton class="h-7 w-40" />
    <Skeleton class="mt-3 mb-5 h-4 w-60 max-w-full" />
    <RowSkeletons />
  </div>
)

/**
 * The page body under the header, with the mockups' 28px side padding, in one of three templates so a page never picks its own widths:
 * `list` is a main column with an optional `aside` of 280px from lg up (below that the aside is the page's to show or drop);
 * `narrow` is one reading column; `workspace` fills the screen's height for a page that scrolls inside itself (the calendar).
 * `narrow` as a flag is `template="narrow"`.
 */
export const PageBody = (props: { class?: string; narrow?: boolean; template?: "list" | "narrow" | "workspace"; aside?: JSX.Element; children?: JSX.Element }) => {
  const template = () => props.template ?? (props.narrow ? "narrow" : undefined)

  return (
    <div
      class={[
        "px-5 pb-7 md:px-7",
        template() === "narrow" && "page-narrow",
        template() === "list" && "max-w-[1264px] lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start lg:gap-6",
        template() === "workspace" && "flex min-h-0 flex-1 flex-col gap-3",
        props.class,
      ]}
    >
      {template() === "list" ? <div class="min-w-0 space-y-5">{props.children}</div> : props.children}
      {props.aside}
    </div>
  )
}

/** Holds the page's title on screen while its data loads, with the rows' skeletons under it. */
export const PageLoading = (props: { title: string; children: JSX.Element }) => (
  <Loading
    fallback={
      <>
        <PageHeader title={props.title} />
        <PageBody>
          <RowSkeletons />
        </PageBody>
      </>
    }
  >
    {props.children}
  </Loading>
)
