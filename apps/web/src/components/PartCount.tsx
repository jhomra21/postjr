import { Show } from "solid-js"

/** A thread's quiet "1/3": the row shows its first part of that many. Nothing for a plain post. */
export const PartCount = (props: { readonly parts: number }) => (
  <Show when={props.parts > 1}>
    <span class="t-meta tabular-nums text-muted-foreground" data-testid="part-count" title={`A thread of ${props.parts} parts; this shows the first`}>1/{props.parts}</span>
  </Show>
)
