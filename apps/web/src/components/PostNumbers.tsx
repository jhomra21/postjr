import type { PostMetrics } from "@postjr/domain/api"
import { ANALYTICS, type Metric, Metrics, type Network } from "@postjr/domain/networks"
import { For, Show } from "solid-js"
import { formatAgo, formatCount } from "../format.ts"

const WORDS: Record<Metric, readonly [one: string, many: string]> = {
  views: ["view", "views"],
  likes: ["like", "likes"],
  replies: ["reply", "replies"],
  reposts: ["repost", "reposts"],
  quotes: ["quote", "quotes"],
  saves: ["save", "saves"],
}

/** Numbers by metric; a number the network does not report is null. */
export type Counts = { readonly [M in Metric]: number | null }

/** The word beside a number. Reddit's likes are the post's score. */
export const metricWord = (metric: Metric, n: number, network?: Network) => (network === "reddit" && metric === "likes" ? "score" : WORDS[metric][n === 1 ? 0 : 1])

/** What numbers say, in the order of `Metrics`: only those the network reports and the read found. A null is not a 0, so it is left out. */
export const numbersOf = (network: Network, counts: Counts | null) =>
  counts === null
    ? []
    : Metrics.flatMap((metric) => {
        const n = counts[metric]

        return n !== null && ANALYTICS[network]?.metrics.includes(metric) ? [`${formatCount(n)} ${metricWord(metric, n, network)}`] : []
      })

/** Numbers as one line of parts joined by "·", which never wraps a separator to a line's end. */
export const NumberLine = (props: { readonly parts: ReadonlyArray<string>; readonly title?: string }) => (
  <Show when={props.parts.length > 0}>
    <ul class="t-meta dot-list gap-y-0.5 text-muted-foreground tabular-nums" aria-label="Numbers" title={props.title} data-testid="numbers">
      <For each={props.parts}>{(part) => <li class="whitespace-nowrap">{part}</li>}</For>
    </ul>
  </Show>
)

/**
 * A post's numbers as one line, "1.2K views · 48 likes · 6 replies": a word beside every number, only what the network reports. It is
 * absent when the copy has not been read, and the time of the read is in its title. Every place that shows a post's numbers uses it.
 */
export const PostNumbers = (props: { readonly network: Network; readonly metrics: typeof PostMetrics.Type | null }) => (
  <NumberLine parts={numbersOf(props.network, props.metrics)} title={props.metrics ? `Read ${formatAgo(props.metrics.readAt)}` : undefined} />
)
