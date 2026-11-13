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
  /** One link or button at the right of the heading, for what applies to the whole card. */
  readonly action?: JSX.Element
  readonly children: JSX.Element
}) => (
  <section id={props.id} class="card scroll-mt-4 space-y-1" aria-labelledby={props.heading}>
    <div class="flex items-baseline justify-between gap-3">
      <h3 class="t-head" id={props.heading}>{props.title}</h3>
      {props.action}
    </div>
    <Show when={props.help}><p class="t-meta text-muted-foreground">{props.help}</p></Show>
    <div class="t-body -mb-3 divide-y divide-rule">{props.children}</div>
  </section>
)

/**
 * One setting: what it is and what it does on the left (240px; 160px for a `compact` row), its control on the right, filling the card.
 * On a phone every row is the label with the control under it (4px apart), at the same left edge. `for` ties the label to
 * the field. `action` is the row's one button: beside the value in a window; on a phone at the right, 44px tall and
 * centred on both. Only a row with longer help takes an extra line.
 */
export const SettingRow = (props: {
  readonly label: JSX.Element
  readonly help?: JSX.Element
  readonly for?: string
  readonly compact?: boolean
  readonly action?: JSX.Element
  readonly children: JSX.Element
}) => (
  <div class={["grid gap-1 py-3 md:items-start md:gap-6", props.compact ? "md:grid-cols-[160px_minmax(0,1fr)]" : "md:grid-cols-[240px_minmax(0,1fr)]", { "max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3": !!props.action }]}>
    {/* On a phone: label over value at the left (4px apart), and with an action, the action at the right across both. */}
    <div class={["min-w-0", { "max-md:col-start-1 max-md:row-start-1": !!props.action }]}>
      <Show when={props.for} fallback={<p class="t-task wrap-anywhere">{props.label}</p>}>
        {(id) => <label class="t-task block wrap-anywhere" for={id()}>{props.label}</label>}
      </Show>
      <Show when={props.help}><p class="t-meta wrap-anywhere text-muted-foreground">{props.help}</p></Show>
    </div>
    <div class={["min-w-0", { "max-md:contents md:flex md:items-center md:justify-between md:gap-3": !!props.action }]}>
      <div class={["min-w-0", { "md:flex-1 max-md:col-start-1 max-md:row-start-2": !!props.action }]}>{props.children}</div>
      <Show when={props.action}><div class="shrink-0 max-md:col-start-2 max-md:row-span-2 max-md:row-start-1 max-md:self-center max-md:*:min-h-11">{props.action}</div></Show>
    </div>
  </div>
)
