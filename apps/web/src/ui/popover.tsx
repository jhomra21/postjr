// Popover from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/popover), ported to Solid 2 on the platform: a `popover` opened by
// its trigger's `popovertarget`, so light dismiss, Escape, focus return and the top layer come from the browser. It sits under the
// trigger with CSS anchor positioning, measured by hand where the browser lacks it.
import type { JSX } from "@solidjs/web"
import { type Accessor, createContext, createSignal, createUniqueId, omit, useContext } from "solid-js"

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

type Align = "start" | "end"

const place = (anchor: HTMLElement | undefined, panel: HTMLElement, align: Align) => {
  if (!anchor) return
  const a = anchor.getBoundingClientRect()
  const p = panel.getBoundingClientRect()
  const below = a.bottom + GAP
  panel.style.inset = "auto"
  panel.style.margin = "0"
  panel.style.top = `${below + p.height <= window.innerHeight ? below : Math.max(8, a.top - p.height - GAP)}px`
  const left = align === "start" ? a.left : a.right - p.width
  panel.style.left = `${Math.min(Math.max(8, left), window.innerWidth - p.width - 8)}px`
}

export const Popover = (props: { readonly children: JSX.Element }) => {
  const id = `popover-${createUniqueId()}`
  const [open, setOpen] = createSignal(false)
  const [anchor, setAnchor] = createSignal<HTMLElement>()

  return <PopoverContext value={{ id, open, setOpen, anchor, setAnchor }}>{props.children}</PopoverContext>
}

export const PopoverTrigger = (props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) => {
  const popover = useContext(PopoverContext)

  return (
    <button
      data-slot="popover-trigger"
      type="button"
      ref={(el) => {
        el.style.setProperty("anchor-name", `--${popover.id}`)
        popover.setAnchor(el)
      }}
      aria-haspopup="dialog"
      aria-expanded={popover.open() ? "true" : "false"}
      popovertarget={popover.id}
      {...props}
    />
  )
}

export const PopoverContent = (props: JSX.HTMLAttributes<HTMLDivElement> & { readonly align?: Align }) => {
  const popover = useContext(PopoverContext)
  const align = () => props.align ?? "start"

  return (
    <div
      popover="auto"
      role="dialog"
      id={popover.id}
      data-slot="popover-content"
      ref={(node) => {
        if (ANCHORED) node.style.cssText = `position-anchor: --${popover.id}; position-area: bottom span-${align() === "start" ? "right" : "left"}; position-try-fallbacks: flip-block; inset: auto; margin: ${GAP}px 0`
      }}
      onToggle={(e) => {
        const open = e.newState === "open"
        popover.setOpen(open)

        if (open && !ANCHORED) place(popover.anchor(), e.currentTarget, align())
      }}
      {...omit(props, "class", "align")}
      class={["fixed m-0 w-max max-w-[calc(100vw-1rem)] overflow-y-auto rounded-card border border-border bg-popover p-1.5 text-popover-foreground shadow-[0_8px_28px_rgba(31,42,55,.16)]", props.class]}
    />
  )
}
