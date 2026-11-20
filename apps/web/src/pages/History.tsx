import type { Publication } from "@postjr/domain/api"
import { useSearchParams } from "@solidjs/router"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getUpcoming, HISTORY_STATES, usePublicationPages } from "../api.ts"
import { groupCopies, supersededIn } from "../copies.ts"
import { BatchAction, createSelection, isLive } from "../components/DeletePost.tsx"
import { LoadMore } from "../components/LoadMore.tsx"
import { PageBody, PageHeader, PageLoading } from "../components/PageHeader.tsx"
import { byId, PostBlock, quietCopies, useAccountOf } from "../components/PublicationItem.tsx"
import { NETWORK_LABELS } from "../format.ts"
import { rowKeys, usePageKeys } from "../keys.ts"
import { Account, type AccountChannel } from "../components/Account.tsx"
import { Facts } from "../components/Facts.tsx"
import { Icon } from "../components/Icons.tsx"
import { SelectToggle } from "../components/SelectToggle.tsx"
import { Input, inputClass } from "../ui/input.tsx"
import { buttonVariants } from "../ui/button.tsx"
import { TabsList, TabsTrigger } from "../ui/tabs.tsx"

const TABS = [
  ["all", "All deliveries"],
  ["published", "Published"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
] as const

type Tab = (typeof TABS)[number][0]

/** Whether the copy's text, account handle or network name holds what was typed. */
const found = (needle: string, p: Publication) => [p.text, p.handle, NETWORK_LABELS[p.network]].some((s) => s.toLowerCase().includes(needle))

const HistoryPage = () => {
  const pages = usePublicationPages(HISTORY_STATES)
  const all = () => pages.items()
  // Accounts links here with `?q=<handle>&state=failed`.
  const [params] = useSearchParams<{ q?: string; state?: string }>()
  const [tab, setTab] = createSignal<Tab>(TABS.find(([id]) => id === params.state)?.[0] ?? "all")
  const [search, setSearch] = createSignal(params.q ?? "")

  // Counts follow the search, so a tab's number is what it would list.
  const matching = createMemo(() => {
    const needle = search().trim().toLowerCase()

    return needle ? all().filter((p) => found(needle, p)) : all()
  })

  // More copies on the server than loaded: a search only sees the loaded ones.
  const partial = () => search().trim() !== "" && pages.more()
  const count = (id: Tab) => (id === "all" ? matching().length : matching().filter((p) => p.state === id).length)
  const items = createMemo(() => (tab() === "all" ? matching() : matching().filter((p) => p.state === tab())))
  // One block per post and time; the tab and the search have already narrowed which copies a block lists.
  const blocks = createMemo(() => groupCopies(items()))
  const quiet = createMemo(() => quietCopies(items()))
  const selection = createSelection(() => items().filter(isLive).map(byId))
  // Checkboxes wait behind "Select", as the drafts list's do; leaving the mode drops what was ticked.
  const [selecting, setSelecting] = createSignal(false)

  const select = (on: boolean) => {
    setSelecting(on)

    if (!on) selection.clear()
  }

  const posts = () => new Set(items().map((p) => p.postId)).size

  const accountOf = useAccountOf()

  // Deliveries per account among the entries loaded, most first; the rail's rows search for the account.
  const perAccount = createMemo(() => {
    const accounts = new Map<string, { channel: AccountChannel; n: number; failed: number }>()

    for (const p of all()) {
      const known = accounts.get(p.channelId) ?? { channel: accountOf(p), n: 0, failed: 0 }

      known.n += 1

      if (p.state === "failed") known.failed += 1
      accounts.set(p.channelId, known)
    }

    return [...accounts.values()].toSorted((a, b) => b.n - a.n)
  })

  // Copies still on their way are not in this list, and a retry is one of them until it ends.
  const upcoming = createMemo(() => getUpcoming())
  const superseded = createMemo(() => supersededIn([...all(), ...upcoming()]))
  usePageKeys(rowKeys)

  const removeSelected = async () => {
    const { results } = await api.deleteFromNetworks({ publicationIds: [...selection.ids()] })

    return results.flatMap((r) => (r.status === "skipped" ? [r.message ?? "Skipped."] : []))
  }

  const hasAside = () => perAccount().length > 0

  return (
    <>
      {/* The tabs and the account rail count deliveries (one post to one account), so the header says what they are made of. */}
      <PageHeader narrow="list" title="History" finding={<Facts facts={[{ value: items().length, label: `${items().length === 1 ? "delivery" : "deliveries"} from ${posts()} ${posts() === 1 ? "post" : "posts"}` }]} />} />
      {/* The tabs and the search run over both columns; from lg up the account rail then starts level with the list. */}
      <PageBody
        template="list"
        lead={
        <div class={["flex flex-wrap items-center justify-between gap-3", hasAside() && "lg:grid lg:grid-cols-[minmax(0,1fr)_280px] lg:gap-6"]}>
          {/* A phone lists every state in one select, so no tab is cut off. A failure count rides in its option, so there is one control and no second shortcut. */}
          <div class="flex items-center gap-2 max-md:order-2 max-md:w-full md:hidden lg:col-start-1">
            <label class="relative min-w-0 flex-1">
              <span class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 t-field text-muted-foreground" aria-hidden="true">Status:</span>
              <select class={[inputClass, "h-11 appearance-none pr-9 pl-[4.5rem] t-field!", { "border-rust-ink/45 font-medium text-rust-ink": tab() === "failed" }]} aria-label="Status" value={tab()} onChange={(e) => setTab(TABS.find(([id]) => id === e.currentTarget.value)?.[0] ?? "all")}>
                <For each={TABS}>{([id, label]) => <option value={id}>{label} ({count(id)})</option>}</For>
              </select>
              <Icon name="chevron" class="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground" />
            </label>
            {/* The select hides the failure count inside its options; a failure is the one count worth a standing control. */}
            <Show when={count("failed") > 0}>
              <button
                class={buttonVariants({ variant: "link", class: ["t-control min-h-11 shrink-0 px-1 whitespace-nowrap text-rust-ink underline-offset-2", tab() === "failed" ? "underline decoration-2" : "hover:underline"] })}
                type="button"
                aria-pressed={tab() === "failed" ? "true" : "false"}
                data-testid="failed-chip"
                onClick={() => setTab(tab() === "failed" ? "all" : "failed")}
              >
                {count("failed")} failed
              </button>
            </Show>
          </div>
          <div class={["flex min-w-0 items-center justify-between gap-3 max-md:hidden", hasAside() && "lg:col-start-1 lg:row-start-1"]}>
            <TabsList aria-label="State, counted in deliveries" class="max-w-full">
              <For each={TABS}>
                {([id, label]) => (
                  <TabsTrigger selected={tab() === id} onClick={() => setTab(id)}>
                    {label}
                    <span class={["tabular-nums", id === "failed" && count(id) > 0 ? "text-rust-ink" : "text-muted-foreground"]} data-testid={`count-${id}`} title={`${count(id)} ${count(id) === 1 ? "delivery" : "deliveries"}`}>{count(id)}</span>
                  </TabsTrigger>
                )}
              </For>
            </TabsList>
            <Show when={hasAside() && items().some(isLive)}>
              <span class="hidden lg:block"><SelectToggle on={selecting()} onToggle={() => select(!selecting())} /></span>
            </Show>
          </div>
          <div class={["flex items-center gap-2 max-md:order-1 max-md:w-full", hasAside() && "lg:col-start-2 lg:row-span-2 lg:row-start-1"]}>
            <Input
              class={["max-w-64 min-w-56 max-md:max-w-none max-md:min-w-0", hasAside() && "lg:w-full lg:max-w-none lg:min-w-0"]}
              type="search"
              data-search
              aria-label="Search history"
              aria-keyshortcuts="/"
              title="Search (/)"
              placeholder="Search text or account"
              value={search()}
              onInput={(e) => setSearch(e.currentTarget.value)}
            />
            <Show when={items().some(isLive)}>
              <span class={hasAside() ? "lg:hidden" : ""}><SelectToggle on={selecting()} onToggle={() => select(!selecting())} /></span>
            </Show>
          </div>
        </div>
        }
        aside={
      <Show when={perAccount().length > 0}>
      <aside class="card max-lg:hidden" aria-labelledby="history-accounts-heading" data-testid="history-accounts">
        <h2 class="mb-1.5 t-head" id="history-accounts-heading">Deliveries by account</h2>
        <ul>
          <For each={perAccount()} keyed={(a) => a.channel.handle}>
            {(a) => {
              const picked = () => search().trim().toLowerCase() === a().channel.handle.toLowerCase()

              return (
                <li class={["flex flex-wrap items-center rounded-field hover:bg-accent/60", { "bg-accent font-medium": picked() }]}>
                  <button
                    class={buttonVariants({ variant: "ghost", size: "sm", class: "min-h-9 max-w-full min-w-0 flex-[1_0_auto] justify-start gap-2 px-2 py-1 text-left t-meta" })}
                    type="button"
                    aria-pressed={picked() ? "true" : "false"}
                    title={`Search ${a().channel.handle}`}
                    onClick={() => setSearch(picked() ? "" : a().channel.handle)}
                  >
                    {/* The handle keeps its whole width; a failure count that no longer fits moves under it rather than breaking it. */}
                    <Account channel={a().channel} size="sm" label class="flex-1" />
                    <span class="text-muted-foreground tabular-nums" title={`${a().n} ${a().n === 1 ? "delivery" : "deliveries"}`}>{a().n}</span>
                  </button>
                  {/* An account's failures are one click from its Failed list. */}
                  <Show when={a().failed > 0}>
                    {/* Under the handle: 8px padding + 24px mark + 10px gap. */}
                    <button
                      class={buttonVariants({ variant: "link", size: "sm", class: "mb-1 min-h-7 w-full justify-start pr-2 pl-[2.625rem] text-left font-medium whitespace-nowrap text-rust-ink underline-offset-2" })}
                      type="button"
                      title={`Show ${a().channel.handle}'s failed deliveries`}
                      onClick={() => (setSearch(a().channel.handle), setTab("failed"))}
                    >
                      {a().failed} failed
                    </button>
                  </Show>
                </li>
              )
            }}
          </For>
        </ul>
      </aside>
      </Show>
        }
      >
      <div class="space-y-4">
        <Show when={selection.ids().size > 0}>
          <BatchAction
            label={`Delete selected from networks (${selection.ids().size})`}
            question={`Delete ${selection.ids().size === 1 ? "this post" : `these ${selection.ids().size} posts`} from their networks? PostJr keeps them here.`}
            run={removeSelected}
          />
        </Show>
        <Show when={items().length > 0} fallback={<p class="t-body text-muted-foreground">{all().length === 0 ? "Nothing here yet." : partial() ? "No match yet." : "Nothing matches."}</p>}>
          <div role="tabpanel" aria-label={TABS.find(([id]) => id === tab())![1]} class="card-surface px-2.5">
            <ul>
              <For each={blocks()} keyed={(g) => g.key}>{(group) => <PostBlock group={group()} accountOf={accountOf} superseded={superseded()} quiet={quiet()} selection={selecting() ? selection : undefined} />}</For>
            </ul>
          </div>
        </Show>
        <Show when={partial()}>
          <p class="t-meta text-muted-foreground" data-testid="search-partial">Searched the {all().length} newest entries. Load more to search older ones.</p>
        </Show>
        <LoadMore pages={pages} />
      </div>
      </PageBody>
    </>
  )
}

export const History = () => (
  <PageLoading title="History">
    <HistoryPage />
  </PageLoading>
)
