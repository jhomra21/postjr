import { createEffect, createSignal, For } from "solid-js"
import { caretLine } from "../../compose/caret.ts"
import { visibleArea } from "../../viewport.ts"
import { buttonVariants } from "../../ui/button.tsx"
import { type AccountChannel, Avatar } from "../Account.tsx"

export interface SlashOption {
  readonly id: string
  readonly label: string
  readonly detail?: string
  /** The account an option names, shown as its avatar. */
  readonly channel?: AccountChannel
  readonly selected?: boolean
  readonly disabled?: boolean
}

/** Tallest the menu grows; less when the caret sits near the edge of what is visible. */
const MAX_HEIGHT = 256
const MIN_HEIGHT = 96
const GAP = 4

/**
 * Pins the menu to the caret's line across the text box's width: above it, or below when
 * there is more room there. The composer dock scrolls, so a menu inside it is clipped at the
 * dock's top edge; the top layer (a manual popover) is never clipped by an ancestor.
 */
const pin = (panel: HTMLElement, field: HTMLTextAreaElement, caret: number) => {
  const box = field.getBoundingClientRect()
  const visible = visibleArea()
  const line = caretLine(field, caret)
  const top = Math.min(Math.max(line.top, visible.top), visible.bottom)
  const bottom = Math.min(Math.max(line.bottom, visible.top), visible.bottom)
  const above = top - visible.top - GAP * 2
  const below = visible.bottom - bottom - GAP * 2
  const flip = above < MIN_HEIGHT && below > above

  panel.style.left = `${box.left}px`
  panel.style.width = `${box.width}px`
  panel.style.top = flip ? `${bottom + GAP}px` : "auto"
  panel.style.bottom = flip ? "auto" : `${window.innerHeight - top + GAP}px`
  panel.style.maxHeight = `${Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, flip ? below : above))}px`
}

export const SlashMenu = (props: {
  open: boolean
  presenceRef: (node: HTMLElement) => void
  field: HTMLTextAreaElement
  caret: number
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
  createEffect(() => [props.open, props.options.length, props.active, props.caret] as const, ([open, , active]) => {
    if (!open) return

    if (!panel.matches(":popover-open")) panel.showPopover()
    const follow = () => pin(panel, props.field, props.caret)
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
      {options().length === 0 ? <div id="slash-option-0" role="option" aria-selected="false" class="t-meta px-2.5 py-1.5 text-muted-foreground">No matches</div> : null}
      <For each={options()}>{(option, index) => (
        <div id={`slash-option-${index()}`} role="option" aria-selected={option.selected ? "true" : "false"} aria-disabled={option.disabled ? "true" : undefined}
          class={buttonVariants({ variant: "ghost", class: [`t-body w-full! max-w-full! min-w-0 shrink! whitespace-normal! overflow-hidden justify-start gap-2.5 px-2.5 py-1.5 ${props.active === index() ? "bg-accent" : ""} ${option.disabled ? "opacity-50" : "cursor-pointer hover:bg-accent/60"}`] })}
          onMouseEnter={() => props.onHover(index())} onMouseDown={(event) => event.preventDefault()} onClick={() => props.onChoose(index())}>
          {option.channel ? <Avatar channel={option.channel} size="sm" decorative /> : null}
          {props.multi ? <span aria-hidden="true">{option.selected ? "✓" : " "}</span> : null}
          <span class="min-w-0 truncate font-medium">{option.label}</span>
          {option.detail ? <span class="t-meta ml-auto min-w-0 text-right wrap-anywhere text-muted-foreground">{option.detail}</span> : null}
        </div>
      )}</For>
    </div>
  )
}
