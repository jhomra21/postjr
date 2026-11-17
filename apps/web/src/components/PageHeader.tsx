import type { JSX } from "@solidjs/web"
import { Loading } from "solid-js"
import { Skeleton } from "../ui/skeleton.tsx"

/**
 * The page's title row: the title in Fraunces, a line of facts under it, the
 * page's controls on the right, and the wave rule the Ferry style draws
 * under every title.
 */
export const PageHeader = (props: { title: string; finding?: JSX.Element; before?: JSX.Element; after?: JSX.Element; inline?: boolean; narrow?: boolean | "split" | "rail" | "list"; children?: JSX.Element }) => (
  <>
    {/* `inline`: on a phone the title and the page's controls share one row. `before` and `after` flank the title (the calendar's ‹ ›), the controls follow it. Without it the controls wrap under the title. `narrow` takes the width of a `narrow` PageBody, so the controls end at the cards' right edge. */}
    <header class={`flex flex-wrap items-start justify-between gap-x-2 gap-y-3 page-x pt-5 pb-3 md:grid md:grid-cols-[minmax(0,max-content)_minmax(0,1fr)] md:gap-x-4 md:gap-y-0 md:pt-[22px] ${props.narrow === "split" ? "page-split" : props.narrow === "rail" ? "page-rail" : props.narrow === "list" ? "page-list" : props.narrow ? "page-narrow" : ""} ${props.inline ? "max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-1 max-md:gap-y-0 max-md:pt-3" : ""}`}>
      {/* From md, and in an inline phone grid, the title row, the wave and the facts line are the header's own cells (`contents`): the controls sit beside the title, wrapping in their own column when tight, and the facts run the full width under both. A long facts line (Month's, with its time zone) so never pushes the controls under the title, and pages whose facts differ in length keep one header. */}
      <div class={`min-w-0 md:contents ${props.inline ? "max-md:contents" : ""}`}>
        <div class="flex min-w-0 items-center gap-1 max-md:col-start-1 max-md:row-start-1 max-md:gap-0 md:col-start-1 md:row-start-1">
          {props.before}
          {/* On a phone the title keeps one line and gives way (an ellipsis) before it runs under the controls; pages pass a shorter title there. */}
          <h1 class={`title ${props.inline ? "max-md:min-w-0 max-md:truncate" : ""}`}>{props.title}</h1>
          {props.after}
        </div>
        {/* Three of the wave's 28px tiles: an accent under the title itself, so it never lands under the page's controls. */}
        <div class="wave mt-1 mb-1.5 w-[84px] opacity-45 max-md:col-start-1 max-md:row-start-2 md:col-start-1 md:row-start-2" aria-hidden="true" />
        {props.finding && <div class="t-meta wrap-anywhere text-muted-foreground max-md:col-span-2 max-md:row-start-3 md:col-span-2 md:row-start-3">{props.finding}</div>}
      </div>
      {props.children && <div class={`flex flex-wrap items-center gap-2 md:col-start-2 md:row-span-2 md:row-start-1 md:justify-end ${props.inline ? "max-md:col-start-2 max-md:row-start-1 max-md:flex-nowrap max-md:gap-1" : ""}`}>{props.children}</div>}
    </header>
  </>
)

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
export const PageBody = (props: { class?: string; narrow?: boolean; template?: "list" | "narrow" | "split" | "rail" | "workspace"; header?: JSX.Element; lead?: JSX.Element; aside?: JSX.Element; children?: JSX.Element }) => {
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
      <div class="page-list lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start lg:gap-6">
        <div class="min-w-0">
          {props.header}
          <div class={["min-w-0 space-y-5 page-x pb-7 lg:pr-0", props.class]}>{props.children}</div>
        </div>
        {/* Level with the header's top padding, and the page's right padding on the far side. */}
        <div class="max-lg:hidden pt-[22px] pr-7">{props.aside}</div>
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
