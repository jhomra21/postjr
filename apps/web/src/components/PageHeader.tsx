import type { JSX } from "@solidjs/web"
import { createSignal, Loading, onCleanup } from "solid-js"
import { Skeleton } from "../ui/skeleton.tsx"

/** Where `el` starts inside `root`, whatever transform an animation has put on it. */
const within = (el: HTMLElement, root: HTMLElement) => {
  let y = 0

  for (let node: Element | null = el; node instanceof HTMLElement && node !== root; node = node.offsetParent) y += node.offsetTop

  return y
}

const PHONE_LENGTHS = ["--collapse", "--compact", "--morph", "--morph-x", "--morph-scale", "--title-max"] as const

/** The page widths, shared by the head's rows and the body under them; a head with an `aside` is the list template's. */
const widthOf = (narrow: boolean | "split" | "rail" | "list" | undefined, aside?: JSX.Element) =>
  narrow === "split" ? "page-split" : narrow === "rail" ? "page-rail" : narrow === "list" || aside ? "page-list" : narrow ? "page-narrow" : ""

/**
 * On a phone the head pins under the top bar with only what has to stay in reach, the page's controls, and the title climbs into the
 * bar, onto "PostJr". The stylesheet needs lengths only the page knows: how much of the head scrolls away (everything above the
 * controls, or the whole title row when there are none), how tall the pinned ground is under the controls, and how far, how much smaller and
 * how much to the right the title travels. They are set when the head's size changes, never while scrolling. From md up the
 * stylesheet's own lengths apply and these are removed.
 */
const pinOnPhone = (surface: HTMLElement) => {
  const phone = matchMedia("(width < 48rem)")

  const measure = () => {
    const bar = document.querySelector<HTMLElement>("[data-app-bar]")
    const name = document.querySelector<HTMLElement>("[data-bar-name]")
    const line = surface.querySelector<HTMLElement>("[data-head-title]")
    const title = line?.querySelector<HTMLElement>("h1")

    if (!phone.matches || !bar || !name || !line || !title) return PHONE_LENGTHS.forEach((length) => surface.style.removeProperty(length))
    const controls = surface.querySelector<HTMLElement>("[data-header-controls]")
    const kept = controls && controls.offsetHeight > 0 ? controls : undefined
    const collapse = kept ? within(kept, surface) - 4 : line.closest("header")!.offsetHeight
    const target = name.getBoundingClientRect()

    surface.style.setProperty("--collapse", `${collapse}px`)
    surface.style.setProperty("--compact", `${kept ? kept.offsetHeight + 12 : 0}px`)
    // The title starts at the bar's height plus its offset in the head, and ends level with "PostJr".
    surface.style.setProperty("--morph", `${bar.offsetHeight + within(line, surface) + title.offsetHeight / 2 - (target.top + target.height / 2)}px`)
    surface.style.setProperty("--morph-x", `${target.left - (surface.getBoundingClientRect().left + line.offsetLeft)}px`)
    const scale = Number.parseFloat(getComputedStyle(name).fontSize) / Number.parseFloat(getComputedStyle(title).fontSize)
    const actions = bar.querySelector<HTMLElement>("[data-bar-actions]")

    surface.style.setProperty("--morph-scale", `${scale}`)
    // Once in the bar the title ends before its buttons, 8px clear; this is that room before the shrink.
    const room = actions ? `${(actions.getBoundingClientRect().left - 8 - target.left) / scale}px` : undefined

    if (room) surface.style.setProperty("--title-max", room)
    else surface.style.removeProperty("--title-max")
  }

  const observer = new ResizeObserver(measure)

  observer.observe(surface)
  phone.addEventListener("change", measure)
  onCleanup(() => {
    observer.disconnect()
    phone.removeEventListener("change", measure)
  })
}

/**
 * The page's title row: the title in Fraunces, facts beside it, the
 * page's controls on the right, and the wave rule the Ferry style draws
 * under every title.
 * The row sticks and morphs from this full look to a compact one as the page scrolls (styles.css, "The sticky page head"); its box never
 * changes size, so nothing under it moves. `aside` is a heading over the page's side column, on the title's row from lg up. `still` is
 * for a page that scrolls inside its own frame (the calendar), whose head stays as it is. `bare` is for a page that draws its own rule
 * under a row it pins beside the head on a phone (Settings' section menu).
 */
export const PageHeader = (props: { title: string; shortTitle?: string; finding?: JSX.Element; before?: JSX.Element; after?: JSX.Element; aside?: JSX.Element; inline?: boolean; still?: boolean; bare?: boolean; narrow?: boolean | "split" | "rail" | "list"; children?: JSX.Element }) => {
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
    <div ref={(surface) => props.still || pinOnPhone(surface)} data-head={props.still ? undefined : ""} data-head-bare={props.bare ? "" : undefined}>
      <div data-head-row class={`${widthOf(props.narrow, props.aside)} ${props.aside ? "lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start lg:gap-x-6" : ""}`}>
        {/* `inline`: on a phone the title and the page's controls share one row. `before` and `after` flank the title (the calendar's ‹ ›), the controls follow it. Without it the controls wrap under the title. `narrow` takes the width of a `narrow` PageBody, so the controls end at the cards' right edge. */}
        <header class={`${props.shortTitle ? "relative" : ""} flex flex-wrap items-start justify-between gap-x-2 gap-y-3 page-x pt-5 pb-3 md:gap-x-4 md:gap-y-2 md:pt-3 ${props.inline ? "max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-1 max-md:gap-y-0 max-md:pt-3" : ""}`}>
          {/* From md, facts share the title row and wrap below it when the title and controls need the room. The wave stays under the title. The title never shrinks under its own width: when it and the controls do not fit one row, the controls take the next one, so a long title never runs under them. */}
          <div class={`min-w-0 md:min-w-auto md:flex-1 md:basis-0 ${props.inline ? "max-md:contents" : ""}`}>
            <div data-head-title class="flex min-w-0 flex-wrap items-baseline gap-1 max-md:col-start-1 max-md:row-start-1 max-md:gap-0">
              {props.before}
              {/* On a phone the title keeps one line and gives way (an ellipsis) before it runs under the controls; pages pass a shorter title there. */}
              <h1 class={`title origin-left shrink-0 max-md:max-w-[min(var(--title-max,100%),100%)] max-md:truncate md:whitespace-nowrap ${props.inline ? "max-md:min-w-0" : ""}`}>{props.shortTitle && !fits() ? props.shortTitle : props.title}</h1>
              {props.after}
              {props.finding && <div data-head-finding class="t-meta min-w-0 basis-full wrap-anywhere text-muted-foreground md:ml-4 md:basis-0 md:flex-1">{props.finding}</div>}
            </div>
            {/* Three of the wave's 28px tiles: an accent under the title itself, so it never lands under the page's controls. */}
            <div data-head-wave class="wave mt-1 mb-1.5 w-[84px] opacity-45 max-md:col-start-1 max-md:row-start-2" aria-hidden="true" />
          </div>
          {props.children && <div data-header-controls class={`flex flex-wrap items-center gap-2 md:ml-auto md:justify-end ${props.inline ? "max-md:col-start-2 max-md:row-start-1 max-md:flex-nowrap max-md:gap-1" : ""}`}>{props.children}</div>}
          {props.shortTitle && <span ref={measure} class="title pointer-events-none invisible absolute top-0 left-0 whitespace-nowrap" aria-hidden="true">{props.title}</span>}
        </header>
        {props.aside && <div data-head-aside class="self-start pt-3 pr-7 max-lg:hidden">{props.aside}</div>}
      </div>
    </div>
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
 * `flush` (with `list`): the page's PageHeader has an `aside` heading on its title row, so the columns carry their own side padding, the aside's 28px included, to line up with that heading.
 * `lead` (with `list`): a row of controls over both columns, so the list and the aside start on one line. `pinLead` keeps it under the sticky head from md up, with its own hairline once it is pinned.
 */
export const PageBody = (props: { class?: string; narrow?: boolean; template?: "list" | "narrow" | "split" | "rail" | "workspace"; flush?: boolean; lead?: JSX.Element; pinLead?: boolean; aside?: JSX.Element; children?: JSX.Element }) => {
  const template = () => props.template ?? (props.narrow ? "narrow" : undefined)

  if (props.lead && template() === "list") {
    return (
      <>
        <div data-rule={props.pinLead ? "md" : undefined} class={["page-list page-x pb-4", props.pinLead && "[--rule-end:28px] [--rule-start:var(--page-start)] md:sticky md:top-[calc(var(--head-pinned)-1px)] md:z-20 md:bg-background"]}>{props.lead}</div>
        <PageBody template="list" class={props.class} aside={props.aside}>{props.children}</PageBody>
      </>
    )
  }

  if (props.flush && template() === "list") {
    return (
      <div class="page-list lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start lg:gap-x-6">
        <div class={["min-w-0 space-y-4 page-x pb-7 lg:pr-0", props.class]}>{props.children}</div>
        <div class="pr-7 max-lg:hidden">{props.aside}</div>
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
