// Tooltip from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/tooltip), ported to Solid 2 on the platform: a `popover`
// anchored to its trigger with CSS anchor positioning, measured by hand where the browser lacks it. Hover and keyboard focus show the same text.
import type { JSX } from "@solidjs/web"
import { type Accessor, createContext, createEffect, createSignal, createUniqueId, omit, useContext } from "solid-js"
import { buttonVariants } from "./button.tsx"
import { exitPresence } from "./presence.ts"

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

type Side = "top" | "right"

/** CSS anchor placement per side: the tip sits above its trigger, or to its right (the icon rail). */
const ANCHOR_PLACEMENT: Record<Side, string> = {
  top: `position-area: top; position-try-fallbacks: flip-block; inset: auto; margin: 0 0 ${GAP}px`,
  right: `position-area: right; position-try-fallbacks: flip-inline; inset: auto; margin: 0 0 0 ${GAP}px`,
}

const place = (anchor: HTMLElement | undefined, tip: HTMLElement, side: Side) => {
  if (!anchor) return
  const a = anchor.getBoundingClientRect()
  const t = tip.getBoundingClientRect()
  tip.style.inset = "auto"
  tip.style.margin = "0"

  if (side === "right") {
    const right = a.right + GAP
    tip.style.left = `${right + t.width <= window.innerWidth ? right : Math.max(8, a.left - t.width - GAP)}px`
    tip.style.top = `${Math.min(Math.max(8, a.top + a.height / 2 - t.height / 2), window.innerHeight - t.height - 8)}px`

    return
  }

  const above = a.top - t.height - GAP
  tip.style.top = `${above >= 0 ? above : a.bottom + GAP}px`
  tip.style.left = `${Math.min(Math.max(8, a.left + a.width / 2 - t.width / 2), window.innerWidth - t.width - 8)}px`
}

export const Tooltip = (props: { readonly children: JSX.Element }) => {
  const id = `tip-${createUniqueId()}`
  const [open, setOpen] = createSignal(false)
  const [anchor, setAnchor] = createSignal<HTMLElement>()

  return <TooltipContext value={{ id, open, show: () => setOpen(true), hide: () => setOpen(false), anchor, setAnchor }}>{props.children}</TooltipContext>
}

/** What a trigger does for its tip, whether it is a button or a link: a click hides the tip; focus shows it only when it is keyboard focus. */
const triggerHandlers = (tip: TooltipState) => ({
  ref: (el: HTMLElement) => {
    el.style.setProperty("anchor-name", `--${tip.id}`)
    tip.setAnchor(el)
  },
  onPointerEnter: tip.show,
  onPointerLeave: tip.hide,
  onPointerDown: tip.hide,
  onFocus: (e: FocusEvent & { currentTarget: HTMLElement }) => e.currentTarget.matches(":focus-visible") && tip.show(),
  onBlur: tip.hide,
  onKeyDown: (e: KeyboardEvent) => e.key === "Escape" && tip.hide(),
})

/** The button the tip describes. */
export const TooltipTrigger = (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => {
  const tip = useContext(TooltipContext)

  return <button data-slot="tooltip-trigger" aria-describedby={tip.open() ? tip.id : undefined} {...triggerHandlers(tip)} {...omit(props, "class")} class={buttonVariants({ variant: "ghost", class: props.class })} />
}

/** The link the tip describes: a navigation item in the icon rail. */
export const TooltipLink = (props: JSX.AnchorHTMLAttributes<HTMLAnchorElement>) => {
  const tip = useContext(TooltipContext)

  return <a data-slot="tooltip-trigger" aria-describedby={tip.open() ? tip.id : undefined} {...triggerHandlers(tip)} {...props} />
}

export const TooltipContent = (props: JSX.HTMLAttributes<HTMLDivElement> & { readonly side?: Side }) => {
  const tip = useContext(TooltipContext)
  const side = () => props.side ?? "top"
  let el!: HTMLDivElement
  createEffect(
    () => tip.open(),
    (open) => {
      if (open) {
        el.dataset.state = "open"

        if (!el.matches(":popover-open")) el.showPopover()

        if (!ANCHORED) place(tip.anchor(), el, side())
      } else if (el.matches(":popover-open")) return exitPresence(el, () => el.hidePopover())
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

        if (ANCHORED) node.style.cssText = `position-anchor: --${tip.id}; ${ANCHOR_PLACEMENT[side()]}`
      }}
      {...omit(props, "class", "side")}
      class={["fixed m-0 w-max max-w-xs overflow-visible rounded-lg border-0 bg-foreground px-2.5 py-1.5 t-meta text-white shadow-[0_4px_14px_rgba(31,42,55,.18)]", props.class]}
    />
  )
}
