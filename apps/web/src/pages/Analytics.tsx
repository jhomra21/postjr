import type { Analytics as AnalyticsData } from "@postjr/domain/api"
import { ANALYTICS, type Metric, Networks, type Network, TIKTOK_READS_UNAVAILABLE } from "@postjr/domain/networks"
import { useSearchParams } from "@solidjs/router"
import { createMemo, createSignal, For, Show } from "solid-js"
import { trialReadsMessage } from "@postjr/domain/billing"
import { getAnalytics, getBilling, getChannels, getHealth } from "../api.ts"
import { Account } from "../components/Account.tsx"
import { PageBody, PageHeader, PageLoading } from "../components/PageHeader.tsx"
import { metricWord, NumberLine, numbersOf, PostNumbers } from "../components/PostNumbers.tsx"
import { PostEntry, useAccountOf } from "../components/PublicationItem.tsx"
import { Sparkline } from "../components/Sparkline.tsx"
import { ANALYTICS_PERIODS, followersText, formatDateTime, NETWORK_LABELS, readDays, readsNumbers, STATE_LABELS, waitsForPlan } from "../format.ts"
import { rowKeys, usePageKeys } from "../keys.ts"
import { Badge } from "../ui/badge.tsx"
import { TabsList, TabsTrigger } from "../ui/tabs.tsx"

type Post = (typeof AnalyticsData.Type)["topByLikes"][number]

const HOUR_MS = 60 * 60 * 1000

/** "Bluesky", "Bluesky and X", "Bluesky, X and Threads". */
const joined = (names: ReadonlyArray<string>) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(""))

const spanWords = (ms: number) => {
  const hours = ms / HOUR_MS

  if (hours < 24) return hours === 1 ? "an hour" : `${hours} hours`

  return hours === 24 ? "a day" : `${hours / 24} days`
}

/** When the first numbers come in, from the read schedule: "Numbers arrive an hour after a post goes out." Networks with another wait are named. */
const arrival = (networks: ReadonlyArray<Network>) => {
  const waits = new Map<number, Array<Network>>()

  for (const n of new Set(networks)) {
    const wait = ANALYTICS[n]!.reads[0]!
    waits.set(wait, [...(waits.get(wait) ?? []), n])
  }

  const sorted = [...waits].toSorted(([a], [b]) => a - b)

  return sorted.length === 1
    ? `Numbers arrive ${spanWords(sorted[0]![0])} after a post goes out.`
    : `Numbers arrive after a post goes out: ${sorted.map(([wait, names]) => `${joined(names.map((n) => NETWORK_LABELS[n]))} after ${spanWords(wait)}`).join(", ")}.`
}

const AnalyticsPage = () => {
  const [params] = useSearchParams<{ days?: string }>()
  const days = () => readDays(params.days)
  const data = createMemo(() => getAnalytics(days()))
  const health = createMemo(() => getHealth())
  const channelList = createMemo(() => getChannels())
  const channels = createMemo(() => new Map(channelList().map((c) => [c.id, c])))
  const accountOf = useAccountOf()
  const [tab, setTab] = createSignal<"liked" | "viewed">("liked")
  usePageKeys(rowKeys)

  const billing = createMemo(() => getBilling())
  const waiting = (n: Network) => waitsForPlan(n, billing())
  const readable = (n: Network) => readsNumbers(n, health()) && !waiting(n)
  // The networks PostJr reads no numbers from, said once under the title; those that wait for the plan say so apart.
  const silent = () => Networks.filter((n) => n !== "fake" && !readsNumbers(n, health())).map((n) => NETWORK_LABELS[n])
  const waitingNames = () => Networks.filter((n) => readsNumbers(n, health()) && waiting(n)).map((n) => NETWORK_LABELS[n])
  const readableNames = () => Networks.filter(readable).map((n) => NETWORK_LABELS[n])

  const accounts = () => data().accounts
  // An account that connected before PostJr asked for the permissions to read has posts to count and no numbers to show, and says to reconnect.
  const mustReconnect = (a: { readonly channelId: string; readonly network: Network }) => readable(a.network) && channels().get(a.channelId)?.readsNumbers === false
  // An account on a network PostJr does not read has posts to count and no numbers to show.
  const readableAccounts = () => accounts().filter((a) => readable(a.network) && !mustReconnect(a))
  const posts = () => accounts().reduce((n, a) => n + a.posts, 0)
  const read = () => accounts().reduce((n, a) => n + a.read, 0)

  /** A total exists only when some account reports the number; null is not 0. */
  const sum = (metric: Metric) => {
    const values = accounts().flatMap((a) => (a[metric] === null ? [] : [a[metric]]))

    return values.length === 0 ? null : values.reduce((n, v) => n + v, 0)
  }

  const totals = () => [
    { key: "posts", value: posts(), label: posts() === 1 ? "post" : "posts" },
    ...(["views", "likes", "replies"] as const).flatMap((metric) => {
      const value = sum(metric)

      return value === null ? [] : [{ key: metric, value, label: metricWord(metric, value) }]
    }),
  ]

  const followers = (channelId: string) => data().followers.find((f) => f.channelId === channelId)?.points ?? []

  const hasViews = () => data().topByViews.length > 0
  const hasLikes = () => data().topByLikes.length > 0
  const showing = () => (hasViews() && (tab() === "viewed" || !hasLikes()) ? "viewed" : "liked")
  const top = () => (showing() === "viewed" ? data().topByViews : data().topByLikes)
  const heading = () => (showing() === "viewed" ? "Most viewed" : "Most liked")

  const row = (p: () => Post) => (
    <li class="border-t border-rule px-1.5 py-3 first:border-t-0" data-row tabindex="-1" data-testid="top-post">
      <PostEntry
        text={p().text}
        href={`/posts/${p().postId}`}
        lines={2}
        badge={<Badge variant="moss">{STATE_LABELS.published}</Badge>}
        accounts={[accountOf(p())]}
        meta={<p class="t-meta whitespace-nowrap text-muted-foreground" data-essential>{formatDateTime(p().publishedAt)}</p>}
        numbers={<PostNumbers network={p().network} metrics={p()} />}
      />
    </li>
  )

  return (
    <>
      <PageHeader
        narrow="list"
        title="Analytics"
        finding={<span data-testid="analytics-note">Posts published in the last {days()} days. No numbers yet for {joined(silent())}.<Show when={waitingNames().length > 0}>{" "}{trialReadsMessage(joined(waitingNames()))}</Show></span>}
      >
        <nav class="seg" aria-label="Period" data-own-current>
          <For each={ANALYTICS_PERIODS}>
            {(period) => (
              <a class="seg-item" href={`/analytics?days=${period}`} aria-current={period === days() ? "page" : undefined}>
                {period} days
              </a>
            )}
          </For>
        </nav>
      </PageHeader>
      <PageBody
        template="list"
        lead={
          <Show when={posts() > 0}>
            <div class="card grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-x-4 gap-y-3" data-testid="analytics-totals">
              <For each={totals()} keyed={(t) => t.key}>
                {(t) => (
                  <div data-testid={`total-${t().key}`}>
                    <p class="t-head tabular-nums">{t().value.toLocaleString()}</p>
                    <p class="t-meta text-muted-foreground">{t().label}</p>
                  </div>
                )}
              </For>
            </div>
          </Show>
        }
        aside={
          <Show when={accounts().length > 0}>
            <aside class="card mt-5 lg:mt-0" aria-labelledby="analytics-accounts-heading" data-testid="analytics-accounts">
              <h2 class="mb-1.5 t-head" id="analytics-accounts-heading">Accounts</h2>
              <ul class="divide-y divide-rule">
                <For each={accounts()} keyed={(a) => a.channelId}>
                  {(a) => (
                    <li class="space-y-1 py-3 first:pt-1.5 last:pb-0" data-testid="analytics-account" data-handle={a().handle}>
                      <Account channel={accountOf(a())} size="sm" label class="t-task font-medium" />
                      {/* Under the handle: 24px mark + 10px gap. The numbers sit in their own box because a dot-list's lead is clipped at its own edge. */}
                      <div class="pl-[34px]"><NumberLine parts={[`${a().posts} ${a().posts === 1 ? "post" : "posts"}`, ...numbersOf(a().network, a())]} /></div>
                      <Show when={mustReconnect(a())} fallback={<Show when={readable(a().network) && a().read < a().posts}><p class="t-meta pl-[34px] text-muted-foreground">{a().read} of {a().posts} read so far</p></Show>}>
                        <p class="t-meta pl-[34px] text-muted-foreground" data-testid="analytics-reconnect">{TIKTOK_READS_UNAVAILABLE}</p>
                      </Show>
                      <Show when={followersText(followers(a().channelId))}>
                        {(text) => (
                          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 pl-[34px]">
                            <span class="t-meta tabular-nums text-muted-foreground" data-testid="analytics-followers">{text()}</span>
                            <Sparkline values={followers(a().channelId).map((p) => p.followers)} label={`${a().handle} followers, last ${days()} days`} />
                          </div>
                        )}
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </aside>
          </Show>
        }
      >
        <Show
          when={readableAccounts().length > 0}
          fallback={
            <p class="t-body text-muted-foreground" data-testid="analytics-empty">
              Numbers appear here once an account on {joined(readableNames())} is connected. <a class="link" href="/accounts">Connect an account</a>
            </p>
          }
        >
          <Show when={posts() > 0} fallback={<p class="t-body text-muted-foreground" data-testid="analytics-empty">No posts went out in the last {days()} days.</p>}>
            <Show
              when={read() > 0}
              fallback={<p class="t-body text-muted-foreground" data-testid="analytics-empty">{arrival(readableAccounts().map((a) => a.network))}</p>}
            >
              <section class="space-y-3" aria-label="Top posts" data-testid="analytics-top">
                <Show when={hasViews() && hasLikes()} fallback={<h2 class="t-head">{heading()}</h2>}>
                  <TabsList aria-label="Top posts">
                    <TabsTrigger selected={showing() === "liked"} onClick={() => setTab("liked")}>Most liked</TabsTrigger>
                    <TabsTrigger selected={showing() === "viewed"} onClick={() => setTab("viewed")}>Most viewed</TabsTrigger>
                  </TabsList>
                </Show>
                <div role="tabpanel" aria-label={heading()} class="card-surface px-2.5">
                  <ul>
                    <For each={top()} keyed={(p) => p.publicationId}>{row}</For>
                  </ul>
                </div>
              </section>
            </Show>
          </Show>
        </Show>
      </PageBody>
    </>
  )
}

export const Analytics = () => (
  <PageLoading title="Analytics">
    <AnalyticsPage />
  </PageLoading>
)
