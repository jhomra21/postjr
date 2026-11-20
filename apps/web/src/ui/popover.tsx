// shadcn/ui's anatomy on a manual platform popover: dismiss is deferred so Safari can keep the exit in the top layer.
import type { JSX } from "@solidjs/web"
import { Predicate } from "effect"
import { type Accessor, createContext, createEffect, createSignal, createUniqueId, omit, onCleanup, useContext } from "solid-js"
import { visibleArea } from "../viewport.ts"
import { type ButtonSize, type ButtonVariant, buttonVariants } from "./button.tsx"
import { exitPresence } from "./presence.ts"

export const closeMenu = (element: HTMLElement) => element.closest("[data-slot=popover-content]")?.dispatchEvent(new Event("popover-dismiss"))

interface PopoverState {
  readonly id: string
  readonly open: Accessor<boolean>
  readonly setOpen: (open: boolean) => void
  readonly anchor: Accessor<HTMLElement | undefined>
  readonly setAnchor: (el: HTMLElement) => void
  /** A panel a hover opened closes when the pointer leaves both the trigger and the panel; a click pins it until a click outside. */
  readonly hover: { readonly enter: (from: HTMLElement) => void; readonly leave: () => void; readonly stay: () => void; readonly pin: () => boolean }
}

const PopoverContext = createContext<PopoverState>()

/** Space between the trigger and the panel. */
const GAP = 6
const ANCHORED = typeof CSS !== "undefined" && CSS.supports("anchor-name: --x")

/** How long a hover-opened panel waits after the pointer leaves, so crossing the gap from the trigger to the panel keeps it. */
const HOVER_GRACE_MS = 120

/** Space kept between a panel and the edge of what the user can see. */
const EDGE = 8

type Align = "start" | "end"

/** Where the panel opens: under the trigger (flipping above when short of room), above it, or beside it with its bottom edge level with the trigger's. */
type Side = "bottom" | "top" | "right"

/** True while the visible area is smaller than the layout viewport, where CSS anchoring would place a panel behind the keyboard. */
const clipped = () => window.innerHeight - visibleArea().bottom > 1

/** Caps the panel at the room on its roomier side of the anchor, so it fits one side and scrolls inside itself. */
const fit = (anchor: HTMLElement | undefined, panel: HTMLElement, side: Side) => {
  if (!anchor) return
  const a = anchor.getBoundingClientRect()
  const area = visibleArea()
  const room = side === "right" ? a.bottom - area.top : Math.max(area.bottom - a.bottom, a.top - area.top) - GAP
  panel.style.maxHeight = `${Math.max(96, room - EDGE)}px`
}

const place = (anchor: HTMLElement | undefined, panel: HTMLElement, align: Align, side: Side) => {
  if (!anchor) return
  const a = anchor.getBoundingClientRect()
  // The layout size: the closed style's scale would make a measured rect smaller than the panel is once it has opened, and the panel would settle off its place.
  const p = { width: panel.offsetWidth, height: panel.offsetHeight }
  const area = visibleArea()
  const below = a.bottom + GAP
  panel.style.inset = "auto"
  panel.style.margin = "0"

  if (side === "right") {
    panel.style.top = `${Math.max(area.top + EDGE, a.bottom - p.height)}px`
    panel.style.left = `${Math.min(a.right + GAP, window.innerWidth - p.width - EDGE)}px`

    return
  }

  const fitsBelow = side === "bottom" && below + p.height <= area.bottom
  panel.style.top = `${fitsBelow ? below : Math.max(area.top + EDGE, a.top - p.height - GAP)}px`
  const left = align === "start" ? a.left : a.right - p.width
  panel.style.left = `${Math.min(Math.max(EDGE, left), window.innerWidth - p.width - EDGE)}px`
}

export const Popover = (props: {
  readonly children: JSX.Element
  readonly onOpenChange?: (open: boolean) => void
  /** Hands the parent a function that opens the panel from another element than the trigger (the phone's send bar), and closes it when that element asks again. */
  readonly opener?: (openFrom: (from: HTMLElement) => void) => void
}) => {
  const id = `popover-${createUniqueId()}`
  const [open, setOpen] = createSignal(false)
  const [anchor, setAnchor] = createSignal<HTMLElement>()
  createEffect(open, (value) => props.onOpenChange?.(value), { defer: true })

  // Timer justified: the grace between leaving the trigger and reaching the panel; cleared on every enter, close and unmount.
  let byHover = false
  let leaving: ReturnType<typeof setTimeout> | undefined
  const stay = () => clearTimeout(leaving)
  onCleanup(stay)

  const hover = {
    enter: (from: HTMLElement) => {
      stay()

      if (open()) return
      byHover = true
      setAnchor(from)
      setOpen(true)
    },
    leave: () => {
      if (!byHover || !open()) return
      stay()
      leaving = setTimeout(() => byHover && setOpen(false), HOVER_GRACE_MS)
    },
    stay,
    /** The click after a hover keeps the panel open and pins it; true when it did. */
    pin: () => {
      const pinned = byHover && open()
      byHover = false
      stay()

      return pinned
    },
  }

  createEffect(open, (value) => {
    if (!value) {
      byHover = false
      stay()
    }
  })

  // Only the anchor carries the name, so CSS anchoring never has two elements to choose from.
  createEffect(anchor, (el) => {
    el?.style.setProperty("anchor-name", `--${id}`)

    return () => el?.style.removeProperty("anchor-name")
  })

  props.opener?.((from) => {
    if (open() && anchor() === from) return setOpen(false)
    setAnchor(from)
    setOpen(true)
  })

  return <PopoverContext value={{ id, open, setOpen, anchor, setAnchor, hover }}>{props.children}</PopoverContext>
}

/** `hover` also opens the panel under a mouse pointer; a touch or pen tap only opens it by the click. */
export const PopoverTrigger = (props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { readonly hover?: boolean; readonly anchorElement?: () => HTMLElement | undefined; readonly variant?: ButtonVariant; readonly size?: ButtonSize }) => {
  const popover = useContext(PopoverContext)

  return (
    <button
      data-slot="popover-trigger"
      type="button"
      // The first trigger is the anchor; a second one mounting later (a "+N") must not move an open panel. A click still anchors to the trigger pressed.
      ref={(el) => !popover.anchor()?.isConnected && popover.setAnchor(el)}
      aria-haspopup="dialog"
      aria-expanded={popover.open() ? "true" : "false"}
      aria-controls={popover.id}
      {...omit(props, "onClick", "hover", "class", "anchorElement", "variant", "size")}
      class={buttonVariants({ variant: props.variant ?? "ghost", size: props.size, class: props.class })}
      onPointerEnter={(event) => props.hover && event.pointerType === "mouse" && popover.hover.enter(event.currentTarget)}
      onPointerLeave={(event) => props.hover && event.pointerType === "mouse" && popover.hover.leave()}
      onClick={(event) => {
        // The click that follows a hover keeps the panel the hover opened, now pinned; a later click closes it.
        const keep = popover.hover.pin()
        popover.setAnchor(props.anchorElement?.() ?? event.currentTarget)

        if (!keep) popover.setOpen(!popover.open())

        if (Predicate.isFunction(props.onClick)) props.onClick(event)
      }}
    />
  )
}

/** `fitAnchor`: the panel takes its trigger's width, for a trigger that spans a narrow column (the phone sheet's account row). */
export const PopoverContent = (props: JSX.HTMLAttributes<HTMLDivElement> & { readonly align?: Align; readonly side?: Side; readonly fitAnchor?: boolean }) => {
  const popover = useContext(PopoverContext)
  const align = () => props.align ?? "start"
  const side = () => props.side ?? "bottom"
  let panel!: HTMLDivElement

  const anchoredStyle = () => {
    if (!ANCHORED) return ""

    const area = side() === "right" ? "right span-top" : `${side()} span-${align() === "start" ? "right" : "left"}`
    const margin = side() === "right" ? `0 ${GAP}px` : `${GAP}px 0`

    return `position-anchor: --${popover.id}; position-area: ${area}; position-try-fallbacks: ${side() === "right" ? "flip-inline" : "flip-block"}; inset: auto; margin: ${margin}`
  }

  createEffect(popover.open, (open) => {
    if (!open) {
      if (!panel.matches(":popover-open")) return

      return exitPresence(panel, () => {
        const restore = panel.contains(document.activeElement)
        panel.hidePopover()

        if (restore) popover.anchor()?.focus()
      })
    }

    // A panel that is not shown yet starts closed: its side is only known once it is placed, and the open transition must start from values that already use it.
    const entering = !panel.matches(":popover-open")

    if (entering) {
      panel.dataset.state = "closed"
      // @starting-style is read as the panel is shown, before it is measured: without a side yet, a first open would grow from the default
      // side's origin and offset while the close shrinks toward the landed one. The requested side stands in until the measure below.
      panel.dataset.side ||= side()
      panel.showPopover()
    }

    // CSS anchoring measures the layout viewport; with the keyboard up the panel is placed by hand inside the visible one.
    const reposition = () => {
      const manual = !ANCHORED || clipped()
      panel.style.cssText = manual ? "" : anchoredStyle()
      // The layout width: the trigger may be mid-press, and a measured rect would be its scaled size.
      const anchorWidth = props.fitAnchor ? popover.anchor()?.offsetWidth : undefined

      if (anchorWidth) panel.style.width = `${anchorWidth}px`
      fit(popover.anchor(), panel, side())

      if (manual) place(popover.anchor(), panel, align(), side())
    }

    reposition()
    window.visualViewport?.addEventListener("resize", reposition)
    // A panel that grows (a choice that reveals more) keeps its place against the trigger.
    const resized = new ResizeObserver(reposition)
    resized.observe(panel)

    // The side it really landed on, which differs from the requested one when it flipped; the open transition grows from there.
    const anchorBox = popover.anchor()?.getBoundingClientRect()
    const landed = panel.getBoundingClientRect()
    // By its centre: on an entrance the panel still wears the closed offset and scale, which push its edges past the anchor's.
    const [centreX, centreY] = [landed.left + landed.width / 2, landed.top + landed.height / 2]
    panel.dataset.side = !anchorBox ? "bottom" : centreX >= anchorBox.right ? "right" : centreY <= anchorBox.top ? "top" : "bottom"

    // Flush the closed style with its side, then open: the transition runs from the trigger's edge, nothing else moves.
    if (entering) void getComputedStyle(panel).opacity
    panel.dataset.state = "open"
    document.dispatchEvent(new CustomEvent("popover-open", { detail: panel }))

    // Light dismiss by hand: the browser's would hide the panel at once, and Safari could not animate that.
    const dismiss = () => popover.setOpen(false)

    // A modal opened from the panel owns dismiss until it closes. One the panel sits in (the phone's menu sheet) does not: tapping out or Escape closes the panel first, through its exit.
    const modalOpen = () => [...document.querySelectorAll("dialog[open]")].some((dialog) => !dialog.contains(panel))

    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || panel.contains(event.target) || popover.anchor()?.contains(event.target)) return

      if (modalOpen()) return

      dismiss()
    }

    const escape = (event: KeyboardEvent) => {
      const panels = document.querySelectorAll("[data-slot=popover-content][data-state=open]")

      if (event.key !== "Escape" || event.defaultPrevented || panels[panels.length - 1] !== panel || modalOpen()) return

      event.preventDefault()
      event.stopPropagation()
      dismiss()
    }

    const other = (event: Event) => {
      const opened = event instanceof CustomEvent ? event.detail : null

      if (opened !== panel && !(opened instanceof Node && panel.contains(opened))) dismiss()
    }

    panel.addEventListener("popover-dismiss", dismiss)
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", escape)
    document.addEventListener("popover-open", other)

    return () => {
      window.visualViewport?.removeEventListener("resize", reposition)
      resized.disconnect()
      panel.removeEventListener("popover-dismiss", dismiss)
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("keydown", escape)
      document.removeEventListener("popover-open", other)
    }
  })

  return (
    <div
      popover="manual"
      role="dialog"
      id={popover.id}
      data-slot="popover-content"
      data-align={align()}
      ref={(node) => {
        panel = node
        node.style.cssText = anchoredStyle()
      }}
      {...omit(props, "class", "align", "side", "fitAnchor")}
      onPointerEnter={(event) => event.pointerType === "mouse" && popover.hover.stay()}
      onPointerLeave={(event) => event.pointerType === "mouse" && popover.hover.leave()}
      class={["fixed m-0 w-max max-w-[calc(100vw-1rem)] overflow-y-auto rounded-card border border-border bg-popover p-1.5 text-popover-foreground shadow-[0_8px_28px_rgba(31,42,55,.16)]", props.class]}
    />
  )
}
