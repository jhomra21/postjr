import { For, Show } from "solid-js"
import { zoneLabel, zoneShortLabel } from "../format.ts"

export interface Fact {
  readonly value: string | number
  readonly label: string
  /** Makes the whole fact a link (the failed count opens the failures). */
  readonly href?: string
  /** `bad` draws a fact that needs a look in rust; `strong` sets the whole fact in full-strength text. */
  readonly tone?: "bad" | "strong"
}

/**
 * A page's header metadata as separate facts, value then label ("13 posts this week"), each with its "·" (`dot-list`)
 * so a wrap never leaves a fact alone or a separator at a line's end. `zone` closes the row with a quiet "Times in UTC".
 */
export const Facts = (props: { readonly facts: ReadonlyArray<Fact>; readonly zone?: boolean }) => (
  <ul class="t-meta dot-list gap-y-0.5 text-muted-foreground" aria-label="Facts">
    <For each={props.facts}>
      {(fact) => {
        const body = (
          <>
            <Show when={fact.tone === "bad"}><i class="mr-1 inline-block size-1.5 rounded-full bg-destructive align-middle" aria-hidden="true" /></Show>
            <span class={`font-semibold tabular-nums ${fact.tone === "bad" ? "text-rust-ink" : "text-foreground"}`}>{fact.value}</span> {fact.label}
          </>
        )

        return (
          <li class={["whitespace-nowrap", fact.tone && "font-medium", fact.tone === "strong" && "text-foreground"]}>
            <Show when={fact.href} fallback={body}>{(href) => <a class="link text-inherit" href={href()}>{body}</a>}</Show>
          </li>
        )
      }}
    </For>
    <Show when={props.zone}>
      <li class="whitespace-nowrap text-faint" title={zoneLabel()} data-testid="zone">{zoneShortLabel(Intl.DateTimeFormat().resolvedOptions().timeZone)}</li>
    </Show>
  </ul>
)
