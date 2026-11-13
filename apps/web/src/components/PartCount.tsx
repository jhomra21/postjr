import { Show } from "solid-js"

/** A thread's quiet "Thread · 3 parts": the row shows its first part. Nothing for a plain post. */
export const PartCount = (props: { readonly parts: number }) => (
  <Show when={props.parts > 1}>
    <span class="t-meta tabular-nums text-muted-foreground" data-testid="part-count">Thread · {props.parts} parts</span>
  </Show>
)
