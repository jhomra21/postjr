// Tooltip from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/tooltip), ported to Solid 2 on the platform: a `popover`
// anchored to its trigger with CSS anchor positioning, measured by hand where the browser lacks it. Hover and keyboard focus show the same text.
import type { JSX } from "@solidjs/web"
import { type Accessor, createContext, createEffect, createSignal, createUniqueId, omit, useContext } from "solid-js"

interface TooltipState {
  readonly id: string
  readonly open: Accessor<boolean>
  readonly show: () => void
  readonly hide: () => void
  readonly anchor: Accessor<HTMLElement | undefined>
  readonly setAnchor: (el: HTMLElement) => void
}

const TooltipContext = createContext<TooltipState>()

/** Space between the trigger and the tip. */
const GAP = 6
/** Chromium and Safari 26 place the tip from the trigger's anchor name; elsewhere `place` measures. */
const ANCHORED = typeof CSS !== "undefined" && CSS.supports("anchor-name: --x")

const place = (anchor: HTMLElement | undefined, tip: HTMLElement) => {
  if (!anchor) return
  const a = anchor.getBoundingClientRect()
  const t = tip.getBoundingClientRect()
  const above = a.top - t.height - GAP
  tip.style.inset = "auto"
  tip.style.margin = "0"
  tip.style.top = `${above >= 0 ? above : a.bottom + GAP}px`
  tip.style.left = `${Math.min(Math.max(8, a.left + a.width / 2 - t.width / 2), window.innerWidth - t.width - 8)}px`
}

export const Tooltip = (props: { readonly children: JSX.Element }) => {
  const id = `tip-${createUniqueId()}`
  const [open, setOpen] = createSignal(false)
  const [anchor, setAnchor] = createSignal<HTMLElement>()
  return <TooltipContext value={{ id, open, show: () => setOpen(true), hide: () => setOpen(false), anchor, setAnchor }}>{props.children}</TooltipContext>
}

/** The button the tip describes. A click hides the tip; focus shows it only when it is keyboard focus. */
export const TooltipTrigger = (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => {
  const tip = useContext(TooltipContext)
  return (
    <button
      data-slot="tooltip-trigger"
      ref={(el) => {
        el.style.setProperty("anchor-name", `--${tip.id}`)
        tip.setAnchor(el)
      }}
      aria-describedby={tip.open() ? tip.id : undefined}
      onPointerEnter={tip.show}
      onPointerLeave={tip.hide}
      onPointerDown={tip.hide}
      onFocus={(e) => e.currentTarget.matches(":focus-visible") && tip.show()}
      onBlur={tip.hide}
      onKeyDown={(e) => e.key === "Escape" && tip.hide()}
      {...props}
    />
  )
}

export const TooltipContent = (props: JSX.HTMLAttributes<HTMLDivElement>) => {
  const tip = useContext(TooltipContext)
  let el!: HTMLDivElement
  createEffect(
    () => tip.open(),
    (open) => {
      if (open && !el.matches(":popover-open")) {
        el.showPopover()
        if (!ANCHORED) place(tip.anchor(), el)
      } else if (!open && el.matches(":popover-open")) el.hidePopover()
    },
  )
  return (
    <div
      role="tooltip"
      id={tip.id}
      popover="manual"
      data-slot="tooltip-content"
      ref={(node) => {
        el = node
        if (ANCHORED) node.style.cssText = `position-anchor: --${tip.id}; position-area: top; position-try-fallbacks: flip-block; inset: auto; margin: 0 0 ${GAP}px`
      }}
      {...omit(props, "class")}
      class={["fixed m-0 w-max max-w-xs overflow-visible rounded-lg border-0 bg-foreground px-2.5 py-1.5 text-xs text-white shadow-[0_4px_14px_rgba(31,42,55,.18)]", props.class]}
    />
  )
}
