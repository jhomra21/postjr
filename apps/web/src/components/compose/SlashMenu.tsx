import { createEffect, createSignal, For } from "solid-js"
import type { Network } from "@j-post/domain/networks"
import { AccountMark } from "../Marks.tsx"

export interface SlashOption {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly network?: Network
  readonly selected?: boolean
  readonly disabled?: boolean
}

/** Tallest the menu grows; less when the text box sits near the top of the window. */
const MAX_HEIGHT = 256

/**
 * Pins the menu just above `anchor` across its width. The composer dock scrolls, so a menu inside it is
 * clipped at the dock's top edge; the top layer (a manual popover) is never clipped by an ancestor.
 */
const pin = (panel: HTMLElement, anchor: HTMLElement) => {
  const a = anchor.getBoundingClientRect()
  panel.style.left = `${a.left}px`
  panel.style.width = `${a.width}px`
  panel.style.bottom = `${window.innerHeight - a.top}px`
  panel.style.maxHeight = `${Math.max(96, Math.min(MAX_HEIGHT, a.top - 8))}px`
}

export const SlashMenu = (props: {
  open: boolean
  presenceRef: (node: HTMLElement) => void
  anchor: HTMLElement
  options: ReadonlyArray<SlashOption>
  active: number
  multi: boolean
  onChoose: (index: number) => void
  onHover: (index: number) => void
}) => {
  let panel!: HTMLDivElement
  const [options, setOptions] = createSignal(props.options)
  createEffect(() => [props.open, props.options] as const, ([open, next]) => {
    if (open) setOptions(next)
  })

  // Shows the menu, keeps it over the text box, and keeps the highlighted row in view as options and the highlight change.
  createEffect(() => [props.open, props.options.length, props.active] as const, ([open, , active]) => {
    if (!open) return

    if (!panel.matches(":popover-open")) panel.showPopover()
    const follow = () => pin(panel, props.anchor)
    follow()
    panel.querySelector(`#slash-option-${active}`)?.scrollIntoView({ block: "nearest" })
    // The dock scrolls and the window resizes under an open menu; both move the text box.
    window.addEventListener("resize", follow)
    window.addEventListener("scroll", follow, true)

    return () => {
      window.removeEventListener("resize", follow)
      window.removeEventListener("scroll", follow, true)
    }
  })

  return (
    <div ref={(el) => { panel = el; props.presenceRef(el) }} popover="manual" data-slot="slash-menu" data-state="open" data-side="top" id="slash-menu" class="fixed top-auto right-auto m-0 overflow-y-auto rounded-field border border-border bg-popover p-1.5 text-popover-foreground shadow-[0_8px_28px_rgba(31,42,55,.16)]" role="listbox" aria-label="Composer commands" aria-multiselectable={props.multi ? "true" : undefined}>
      {options().length === 0 ? <div id="slash-option-0" role="option" aria-selected="false" class="px-2.5 py-1.5 text-sm text-muted-foreground">No matches</div> : null}
      <For each={options()}>{(option, index) => (
        <div id={`slash-option-${index()}`} role="option" aria-selected={option.selected ? "true" : "false"} aria-disabled={option.disabled ? "true" : undefined}
          class={`flex items-center gap-2 rounded-field px-2.5 py-1.5 text-sm ${props.active === index() ? "bg-accent" : ""} ${option.disabled ? "opacity-50" : "cursor-pointer hover:bg-accent/60"}`}
          onMouseEnter={() => props.onHover(index())} onMouseDown={(event) => event.preventDefault()} onClick={() => props.onChoose(index())}>
          {option.network ? <AccountMark network={option.network} size={18} /> : null}
          {props.multi ? <span aria-hidden="true">{option.selected ? "✓" : " "}</span> : null}
          <span class="font-medium">{option.label}</span>
          {option.detail ? <span class="ml-auto text-muted-foreground">{option.detail}</span> : null}
        </div>
      )}</For>
    </div>
  )
}
