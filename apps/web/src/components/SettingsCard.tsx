import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"

/**
 * A card of settings: a heading with what the card is for, then rows divided by rules. `heading` is the id of the
 * heading, which names the section for assistive tech; `id` is the anchor a section link jumps to.
 */
export const SettingsCard = (props: {
  readonly heading: string
  readonly title: JSX.Element
  readonly help?: JSX.Element
  readonly id?: string
  /** Rust edge for what cannot be undone. */
  readonly danger?: boolean
  readonly children: JSX.Element
}) => (
  <section id={props.id} class={["card scroll-mt-4 space-y-1", { "border-destructive": props.danger }]} aria-labelledby={props.heading}>
    <h3 class={["t-head", { "text-rust-ink": props.danger }]} id={props.heading}>{props.title}</h3>
    <Show when={props.help}><p class="t-meta text-muted-foreground">{props.help}</p></Show>
    <div class="t-body -mb-3 divide-y divide-rule">{props.children}</div>
  </section>
)

/**
 * One setting: what it is and what it does on the left (about 240px), its control on the right, filling the card.
 * On a phone the control sits under its label. `for` ties the label to the field.
 */
export const SettingRow = (props: {
  readonly label: JSX.Element
  readonly help?: JSX.Element
  readonly for?: string
  readonly children: JSX.Element
}) => (
  <div class="grid gap-2 py-3 md:grid-cols-[240px_minmax(0,1fr)] md:items-start md:gap-6">
    <div class="min-w-0">
      <Show when={props.for} fallback={<p class="t-task wrap-anywhere">{props.label}</p>}>
        {(id) => <label class="t-task block wrap-anywhere" for={id()}>{props.label}</label>}
      </Show>
      <Show when={props.help}><p class="t-meta wrap-anywhere text-muted-foreground">{props.help}</p></Show>
    </div>
    <div class="min-w-0">{props.children}</div>
  </div>
)
