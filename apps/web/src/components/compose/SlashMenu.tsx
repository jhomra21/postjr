import { For } from "solid-js"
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

export const SlashMenu = (props: {
  options: ReadonlyArray<SlashOption>
  active: number
  multi: boolean
  onChoose: (index: number) => void
  onHover: (index: number) => void
}) => (
  <div id="slash-menu" class="absolute inset-x-0 bottom-full z-50 max-h-64 overflow-y-auto rounded-field border border-border bg-popover p-1.5 text-popover-foreground shadow-[0_8px_28px_rgba(31,42,55,.16)]" role="listbox" aria-label="Composer commands" aria-multiselectable={props.multi ? "true" : undefined}>
    {props.options.length === 0 ? <div id="slash-option-0" role="option" aria-selected="false" class="px-2.5 py-1.5 text-sm text-muted-foreground">No matches</div> : null}
    <For each={props.options}>{(option, index) => (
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
