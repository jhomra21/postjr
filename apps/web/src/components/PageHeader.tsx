import type { JSX } from "@solidjs/web"
import { createSignal, Loading, onCleanup } from "solid-js"
import { Skeleton } from "../ui/skeleton.tsx"

/**
 * The page's title row: the title in Fraunces, facts beside it, the
 * page's controls on the right, and the wave rule the Ferry style draws
 * under every title.
 */
export const PageHeader = (props: { title: string; shortTitle?: string; finding?: JSX.Element; before?: JSX.Element; after?: JSX.Element; inline?: boolean; narrow?: boolean | "split" | "rail" | "list"; children?: JSX.Element }) => {
  // `shortTitle` replaces the title only while the full one and the controls would not fit one row, so the controls never drop under it.
  const [fits, setFits] = createSignal(true)

  // The probe holds the full title at its natural width whichever title shows, so the choice never flips back and forth.
  // A ref runs before the probe is placed in the header, so the header and the controls are found, and observed, once it is laid out.
  const measure = (probe: HTMLElement) => {
    const observer = new ResizeObserver(() => {
      const header = probe.parentElement

      if (!header) return
      const controls = header.querySelector<HTMLElement>("[data-header-controls]")
      const style = getComputedStyle(header)
      const room = header.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)

      observer.observe(header)

      if (controls) observer.observe(controls)
      setFits(probe.offsetWidth + (controls?.offsetWidth ?? 0) + Number.parseFloat(style.columnGap) <= room)
    })

    observer.observe(probe)
    onCleanup(() => observer.disconnect())
  }

  return (
  <>
    {/* `inline`: on a phone the title and the page's controls share one row. `before` and `after` flank the title (the calendar's ‹ ›), the controls follow it. Without it the controls wrap under the title. `narrow` takes the width of a `narrow` PageBody, so the controls end at the cards' right edge. */}
    <header class={`${props.shortTitle ? "relative" : ""} flex flex-wrap items-start justify-between gap-x-2 gap-y-3 page-x pt-5 pb-3 md:gap-x-4 md:gap-y-2 md:pt-3 ${props.narrow === "split" ? "page-split" : props.narrow === "rail" ? "page-rail" : props.narrow === "list" ? "page-list" : props.narrow ? "page-narrow" : ""} ${props.inline ? "max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-1 max-md:gap-y-0 max-md:pt-3" : ""}`}>
      {/* From md, facts share the title row and wrap below it when the title and controls need the room. The wave stays under the title. The title never shrinks under its own width: when it and the controls do not fit one row, the controls take the next one, so a long title never runs under them. */}
      <div class={`min-w-0 md:min-w-auto md:flex-1 md:basis-0 ${props.inline ? "max-md:contents" : ""}`}>
        <div class="flex min-w-0 flex-wrap items-baseline gap-1 max-md:col-start-1 max-md:row-start-1 max-md:gap-0">
          {props.before}
          {/* On a phone the title keeps one line and gives way (an ellipsis) before it runs under the controls; pages pass a shorter title there. */}
          <h1 class={`title shrink-0 md:whitespace-nowrap ${props.inline ? "max-md:min-w-0 max-md:truncate" : ""}`}>{props.shortTitle && !fits() ? props.shortTitle : props.title}</h1>
          {props.after}
          {props.finding && <div class="t-meta min-w-0 basis-full wrap-anywhere text-muted-foreground md:ml-4 md:basis-0 md:flex-1">{props.finding}</div>}
        </div>
        {/* Three of the wave's 28px tiles: an accent under the title itself, so it never lands under the page's controls. */}
        <div class="wave mt-1 mb-1.5 w-[84px] opacity-45 max-md:col-start-1 max-md:row-start-2" aria-hidden="true" />
      </div>
      {props.children && <div data-header-controls class={`flex flex-wrap items-center gap-2 md:ml-auto md:justify-end ${props.inline ? "max-md:col-start-2 max-md:row-start-1 max-md:flex-nowrap max-md:gap-1" : ""}`}>{props.children}</div>}
      {props.shortTitle && <span ref={measure} class="title pointer-events-none invisible absolute top-0 left-0 whitespace-nowrap" aria-hidden="true">{props.title}</span>}
    </header>
  </>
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
  <div class="page-x pt-6 md:pt-7">
    <Skeleton class="h-7 w-40" />
    <Skeleton class="mt-3 mb-5 h-4 w-60 max-w-full" />
    <RowSkeletons />
  </div>
)

/**
 * The page body under the header, with the mockups' 28px side padding, in one of three templates so a page never picks its own widths:
 * `list` is a main column with an optional `aside` of 280px from lg up (below that the aside is the page's to show or drop);
 * `narrow` is one reading column; `split` (Accounts) and `rail` (Settings) are that column, growing on a wide screen to sit beside a side column or a section rail on a wide screen; `workspace` fills the screen's height for a page that scrolls inside itself (the calendar).
 * `narrow` as a flag is `template="narrow"`.
 * `header` (with `list`): the page's PageHeader goes in the main column, so the aside rises to the title's row instead of starting under it.
 * `lead` (with `list`): a row of controls over both columns (History's tabs and search), so the list and the aside start on one line.
 */
export const PageBody = (props: { class?: string; narrow?: boolean; template?: "list" | "narrow" | "split" | "rail" | "workspace"; header?: JSX.Element; asideHeading?: JSX.Element; lead?: JSX.Element; aside?: JSX.Element; children?: JSX.Element }) => {
  const template = () => props.template ?? (props.narrow ? "narrow" : undefined)

  if (props.lead && template() === "list") {
    return (
      <>
        <div class="page-list page-x pb-4">{props.lead}</div>
        <PageBody template="list" class={props.class} aside={props.aside}>{props.children}</PageBody>
      </>
    )
  }

  if (props.header && template() === "list") {
    return (
      <div class="page-list lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-6">
        {props.header}
        <div class="max-lg:hidden self-start pt-3 pr-7">{props.asideHeading}</div>
        <div class={["min-w-0 space-y-4 page-x pb-7 lg:pr-0", props.class]}>{props.children}</div>
        <div class="max-lg:hidden col-start-2 row-start-2 pr-7">{props.aside}</div>
      </div>
    )
  }

  return (
    <div
      class={[
        "page-x pb-7",
        template() === "narrow" && "page-narrow",
        template() === "split" && "page-split",
        template() === "rail" && "page-rail",
        template() === "list" && "page-list lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start lg:gap-6",
        template() === "workspace" && "flex min-h-0 flex-1 flex-col gap-3",
        props.class,
      ]}
    >
      {template() === "list" ? <div class="min-w-0 space-y-4">{props.children}</div> : props.children}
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
