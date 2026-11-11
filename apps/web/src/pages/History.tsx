import type { Publication } from "@j-post/domain/api"
import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getUpcoming, usePublicationPages } from "../api.ts"
import { groupCopies, supersededIn } from "../copies.ts"
import { BatchAction, createSelection } from "../components/DeletePost.tsx"
import { LoadMore } from "../components/LoadMore.tsx"
import { NewPostButton, PageBody, PageHeader, PageLoading } from "../components/PageHeader.tsx"
import { byId, isLive, PostBlock } from "../components/PublicationItem.tsx"
import { NETWORK_LABELS } from "../format.ts"
import { rowKeys, usePageKeys } from "../keys.ts"
import { Icon } from "../components/Icons.tsx"
import { AccountMark } from "../components/Marks.tsx"
import { SelectToggle } from "../components/SelectToggle.tsx"
import { Badge } from "../ui/badge.tsx"
import { cardClass } from "../ui/card.tsx"
import { Input, inputClass } from "../ui/input.tsx"
import { TabsList, TabsTrigger } from "../ui/tabs.tsx"

const TABS = [
  ["all", "All"],
  ["published", "Published"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
] as const

type Tab = (typeof TABS)[number][0]

/** Whether the copy's text, account handle or network name holds what was typed. */
const found = (needle: string, p: Publication) => [p.text, p.handle, NETWORK_LABELS[p.network]].some((s) => s.toLowerCase().includes(needle))

const HistoryPage = () => {
  const pages = usePublicationPages("published,failed,cancelled")
  const all = () => pages.items()
  const [tab, setTab] = createSignal<Tab>("all")
  const [search, setSearch] = createSignal("")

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
  const selection = createSelection(() => items().filter(isLive).map(byId))
  // Checkboxes wait behind "Select", as the drafts list's do; leaving the mode drops what was ticked.
  const [selecting, setSelecting] = createSignal(false)

  const select = (on: boolean) => {
    setSelecting(on)

    if (!on) selection.clear()
  }

  const posts = () => new Set(items().map((p) => p.postId)).size

  // Copies per account among the entries loaded, most first; the rail's rows search for the account.
  const perAccount = createMemo(() => {
    const accounts = new Map<string, { handle: string; network: Publication["network"]; n: number }>()

    for (const p of all()) {
      const known = accounts.get(p.channelId)

      if (known) known.n += 1
      else accounts.set(p.channelId, { handle: p.handle, network: p.network, n: 1 })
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

  return (
    <>
      <PageHeader title="History" finding={`${posts()} ${posts() === 1 ? "post" : "posts"} · ${items().length} network ${items().length === 1 ? "publication" : "publications"}`} />
      <NewPostButton />
      {/* From lg up the list has a rail beside it; below that the list takes the width. */}
      <PageBody class="fab-clear max-w-[1180px] lg:grid lg:grid-cols-[minmax(0,1fr)_260px] lg:items-start lg:gap-6">
      <div class="min-w-0 max-w-[960px] space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          {/* A phone lists every state in one select, so no tab is cut off. A failure count rides in its option, so there is one control and no second shortcut. */}
          <div class="flex items-center gap-2 max-md:order-2 max-md:w-full md:hidden">
            <label class="relative min-w-0 flex-1">
              <span class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-base text-muted-foreground" aria-hidden="true">Status:</span>
              <select class={[inputClass, "h-11 appearance-none pr-9 pl-[4.5rem] text-base!", { "border-rust-ink/45 font-medium text-rust-ink": tab() === "failed" }]} aria-label="Status" value={tab()} onChange={(e) => setTab(TABS.find(([id]) => id === e.currentTarget.value)?.[0] ?? "all")}>
                <For each={TABS}>{([id, label]) => <option value={id}>{label} ({count(id)})</option>}</For>
              </select>
              <Icon name="chevron" class="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground" />
            </label>
          </div>
          <TabsList aria-label="State" class="max-w-full max-md:hidden">
            <For each={TABS}>
              {([id, label]) => (
                <TabsTrigger selected={tab() === id} onClick={() => setTab(id)}>
                  {label}
                  <Badge variant={id === "failed" && count(id) > 0 ? "destructive" : "secondary"} data-testid={`count-${id}`}>{count(id)}</Badge>
                </TabsTrigger>
              )}
            </For>
          </TabsList>
          <div class="flex items-center gap-2 max-md:order-1 max-md:w-full">
            <Input
              class="max-w-64 min-w-56 max-md:max-w-none max-md:min-w-0"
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
              <SelectToggle on={selecting()} onToggle={() => select(!selecting())} />
            </Show>
          </div>
        </div>
        <Show when={selection.ids().size > 0}>
          <BatchAction
            label={`Delete selected from networks (${selection.ids().size})`}
            question={`Delete ${selection.ids().size === 1 ? "this post" : `these ${selection.ids().size} posts`} from their networks? J-Post keeps them here.`}
            run={removeSelected}
          />
        </Show>
        <Show when={items().length > 0} fallback={<p class="text-sm text-muted-foreground">{all().length === 0 ? "Nothing here yet." : partial() ? "No match yet." : "Nothing matches."}</p>}>
          <div role="tabpanel" aria-label={TABS.find(([id]) => id === tab())![1]} class={[cardClass, "px-2.5"]}>
            <ul>
              <For each={blocks()} keyed={(g) => g.key}>{(group) => <PostBlock group={group()} superseded={superseded()} selection={selecting() ? selection : undefined} />}</For>
            </ul>
          </div>
        </Show>
        <Show when={partial()}>
          <p class="text-sm text-muted-foreground" data-testid="search-partial">Searched the {all().length} newest entries. Load more to search older ones.</p>
        </Show>
        <LoadMore pages={pages} />
      </div>
      <aside class={[cardClass, "p-4 max-lg:hidden"]} aria-labelledby="history-accounts-heading" data-testid="history-accounts">
        <h2 class="mb-1.5 t-head" id="history-accounts-heading">By account</h2>
        <ul>
          <For each={perAccount()} keyed={(a) => a.handle}>
            {(a) => (
              <li>
                <button
                  class={["flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-accent/60", { "bg-accent font-medium": search().trim().toLowerCase() === a().handle.toLowerCase() }]}
                  type="button"
                  aria-pressed={search().trim().toLowerCase() === a().handle.toLowerCase() ? "true" : "false"}
                  title={`Search ${a().handle}`}
                  onClick={() => setSearch(search().trim().toLowerCase() === a().handle.toLowerCase() ? "" : a().handle)}
                >
                  <AccountMark network={a().network} size={16} />
                  <span class="min-w-0 flex-1 truncate">{a().handle}</span>
                  <span class="text-muted-foreground tabular-nums">{a().n}</span>
                </button>
              </li>
            )}
          </For>
        </ul>
      </aside>
      </PageBody>
    </>
  )
}

export const History = () => (
  <PageLoading title="History">
    <HistoryPage />
  </PageLoading>
)
