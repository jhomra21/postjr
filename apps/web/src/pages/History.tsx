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
import { Badge } from "../ui/badge.tsx"
import { Button } from "../ui/button.tsx"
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
      <PageBody narrow class="space-y-4 fab-clear">
        <div class="flex flex-wrap items-center justify-between gap-3">
          {/* A phone lists every state in one select, so no tab is cut off; failures keep a one-tap shortcut. */}
          <div class="flex items-center gap-2 max-md:order-2 max-md:w-full md:hidden">
            <label class="relative min-w-0 flex-1">
              <span class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-base text-muted-foreground" aria-hidden="true">Status:</span>
              <select class={[inputClass, "h-11 pl-[4.5rem] text-base!"]} aria-label="Status" value={tab()} onChange={(e) => setTab(TABS.find(([id]) => id === e.currentTarget.value)?.[0] ?? "all")}>
                <For each={TABS}>{([id, label]) => <option value={id}>{label} ({count(id)})</option>}</For>
              </select>
            </label>
            <Show when={tab() !== "failed" && count("failed") > 0}>
              <button class="h-11 shrink-0 rounded-field bg-rust-soft px-3 text-sm font-medium text-rust-ink" type="button" onClick={() => setTab("failed")}>{count("failed")} failed</button>
            </Show>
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
              <Button variant="ghost" size="sm" class="shrink-0 [@media(pointer:coarse)]:min-h-11" aria-pressed={selecting() ? "true" : "false"} onClick={() => select(!selecting())}>{selecting() ? "Done" : "Select"}</Button>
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
      </PageBody>
    </>
  )
}

export const History = () => (
  <PageLoading title="History">
    <HistoryPage />
  </PageLoading>
)
