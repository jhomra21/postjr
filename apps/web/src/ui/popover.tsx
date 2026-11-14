// shadcn/ui's anatomy on a manual platform popover: dismiss is deferred so Safari can keep the exit in the top layer.
import type { JSX } from "@solidjs/web"
import { Predicate } from "effect"
import { type Accessor, createContext, createEffect, createSignal, createUniqueId, omit, useContext } from "solid-js"
import { visibleArea } from "../viewport.ts"
import { exitPresence } from "./presence.ts"

export const closeMenu = (element: HTMLElement) => element.closest("[data-slot=popover-content]")?.dispatchEvent(new Event("popover-dismiss"))

interface PopoverState {
  readonly id: string
  readonly open: Accessor<boolean>
  readonly setOpen: (open: boolean) => void
  readonly anchor: Accessor<HTMLElement | undefined>
  readonly setAnchor: (el: HTMLElement) => void
}

const PopoverContext = createContext<PopoverState>()

/** Space between the trigger and the panel. */
const GAP = 6
const ANCHORED = typeof CSS !== "undefined" && CSS.supports("anchor-name: --x")

/** Space kept between a panel and the edge of what the user can see. */
const EDGE = 8

type Align = "start" | "end"

/** True while the visible area is smaller than the layout viewport, where CSS anchoring would place a panel behind the keyboard. */
const clipped = () => window.innerHeight - visibleArea().bottom > 1

/** Caps the panel at the room on its roomier side of the anchor, so it fits one side and scrolls inside itself. */
const fit = (anchor: HTMLElement | undefined, panel: HTMLElement) => {
  if (!anchor) return
  const a = anchor.getBoundingClientRect()
  const area = visibleArea()
  panel.style.maxHeight = `${Math.max(96, Math.max(area.bottom - a.bottom, a.top - area.top) - GAP - EDGE)}px`
}

const place = (anchor: HTMLElement | undefined, panel: HTMLElement, align: Align) => {
  if (!anchor) return
  const a = anchor.getBoundingClientRect()
  const p = panel.getBoundingClientRect()
  const area = visibleArea()
  const below = a.bottom + GAP
  panel.style.inset = "auto"
  panel.style.margin = "0"
  panel.style.top = `${below + p.height <= area.bottom ? below : Math.max(area.top + EDGE, a.top - p.height - GAP)}px`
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

  return <PopoverContext value={{ id, open, setOpen, anchor, setAnchor }}>{props.children}</PopoverContext>
}

/** `hover` also opens the panel under a mouse pointer; a touch or pen tap only opens it by the click. */
export const PopoverTrigger = (props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & { readonly hover?: boolean }) => {
  const popover = useContext(PopoverContext)
  let openedByHover = false

  return (
    <button
      data-slot="popover-trigger"
      type="button"
      ref={(el) => popover.setAnchor(el)}
      aria-haspopup="dialog"
      aria-expanded={popover.open() ? "true" : "false"}
      aria-controls={popover.id}
      {...omit(props, "onClick", "hover")}
      onPointerEnter={(event) => {
        if (!props.hover || event.pointerType !== "mouse" || popover.open()) return
        openedByHover = true
        popover.setAnchor(event.currentTarget)
        popover.setOpen(true)
      }}
      onClick={(event) => {
        // The click that follows a hover keeps the panel the hover opened; a later click closes it.
        const keep = openedByHover && popover.open()
        openedByHover = false
        popover.setAnchor(event.currentTarget)

        if (!keep) popover.setOpen(!popover.open())

        if (Predicate.isFunction(props.onClick)) props.onClick(event)
      }}
    />
  )
}

export const PopoverContent = (props: JSX.HTMLAttributes<HTMLDivElement> & { readonly align?: Align }) => {
  const popover = useContext(PopoverContext)
  const align = () => props.align ?? "start"
  let panel!: HTMLDivElement
  const anchoredStyle = () => (ANCHORED ? `position-anchor: --${popover.id}; position-area: bottom span-${align() === "start" ? "right" : "left"}; position-try-fallbacks: flip-block; inset: auto; margin: ${GAP}px 0` : "")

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
      panel.showPopover()
    }

    // CSS anchoring measures the layout viewport; with the keyboard up the panel is placed by hand inside the visible one.
    const reposition = () => {
      const manual = !ANCHORED || clipped()
      panel.style.cssText = manual ? "" : anchoredStyle()
      fit(popover.anchor(), panel)

      if (manual) place(popover.anchor(), panel, align())
    }

    reposition()
    window.visualViewport?.addEventListener("resize", reposition)

    const anchorBox = popover.anchor()?.getBoundingClientRect()
    panel.dataset.side = anchorBox && panel.getBoundingClientRect().bottom <= anchorBox.top ? "top" : "bottom"

    // Flush the closed style with its side, then open: the transition runs from the trigger's edge, nothing else moves.
    if (entering) void getComputedStyle(panel).opacity
    panel.dataset.state = "open"
    document.dispatchEvent(new CustomEvent("popover-open", { detail: panel }))

    // Light dismiss by hand: the browser's would hide the panel at once, and Safari could not animate that.
    const dismiss = () => popover.setOpen(false)

    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || panel.contains(event.target) || popover.anchor()?.contains(event.target)) return

      // A modal opened inside this popover owns dismiss until it closes.
      if (document.querySelector("dialog[open]")) return

      dismiss()
    }

    const escape = (event: KeyboardEvent) => {
      const panels = document.querySelectorAll("[data-slot=popover-content][data-state=open]")

      if (event.key !== "Escape" || event.defaultPrevented || panels[panels.length - 1] !== panel || document.querySelector("dialog[open]")) return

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
      {...omit(props, "class", "align")}
      class={["fixed m-0 w-max max-w-[calc(100vw-1rem)] overflow-y-auto rounded-card border border-border bg-popover p-1.5 text-popover-foreground shadow-[0_8px_28px_rgba(31,42,55,.16)]", props.class]}
    />
  )
}
