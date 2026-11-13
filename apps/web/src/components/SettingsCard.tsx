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
 * On a phone the control sits under its label, unless the row only shows a value (`compact`): then label and value
 * share a line where they fit. `for` ties the label to the field. `action` is the row's one button: beside the value
 * in a window; on a phone at its natural width (44px tall) on the label's line, wrapping below only when it does not fit.
 */
export const SettingRow = (props: {
  readonly label: JSX.Element
  readonly help?: JSX.Element
  readonly for?: string
  readonly compact?: boolean
  readonly action?: JSX.Element
  readonly children: JSX.Element
}) => (
  <div class={["grid gap-2 py-3 md:items-start md:gap-6", props.compact ? "md:grid-cols-[160px_minmax(0,1fr)]" : "md:grid-cols-[240px_minmax(0,1fr)]", { "max-md:flex max-md:flex-wrap max-md:items-baseline max-md:gap-x-4 max-md:gap-y-1": props.compact }]}>
    {/* Compact on a phone: the label and the value are the row's two items and the help drops under them, full width. */}
    <div class={["min-w-0", { "max-md:contents": props.compact }]}>
      <Show when={props.for} fallback={<p class={["t-task wrap-anywhere", { "max-md:w-20 max-md:shrink-0": props.compact }]}>{props.label}</p>}>
        {(id) => <label class={["t-task block wrap-anywhere", { "max-md:w-20 max-md:shrink-0": props.compact }]} for={id()}>{props.label}</label>}
      </Show>
      <Show when={props.help}><p class={["t-meta wrap-anywhere text-muted-foreground", { "max-md:order-last max-md:basis-full": props.compact }]}>{props.help}</p></Show>
    </div>
    <div class={["min-w-0", { "max-md:contents": props.compact, "md:flex md:items-center md:justify-between md:gap-3": !!props.action }]}>
      <div class={["min-w-0", { "max-md:flex-1": props.compact, "max-md:basis-40": props.compact && !props.action, "max-md:basis-20": props.compact && !!props.action, "md:flex-1": !!props.action }]}>{props.children}</div>
      <Show when={props.action}><div class="shrink-0 max-md:ml-auto max-md:*:min-h-11">{props.action}</div></Show>
    </div>
  </div>
)
