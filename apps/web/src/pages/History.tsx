import { createMemo, createSignal, For, Show } from "solid-js"
import { api, getPublications } from "../api.ts"
import { BatchAction, createSelection } from "../components/DeletePost.tsx"
import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { byId, isLive, PublicationItem } from "../components/PublicationItem.tsx"
import { inputClass } from "../ui/input.tsx"

const FILTERS = [
  ["published,failed,cancelled", "All"],
  ["published", "Published"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
] as const

export const History = () => {
  const [filter, setFilter] = createSignal<string>(FILTERS[0][0])
  const items = createMemo(() => getPublications(filter()))
  const selection = createSelection(() => items().filter(isLive).map(byId))
  const removeSelected = async () => {
    const { results } = await api.deleteFromNetworks({ publicationIds: [...selection.ids()] })
    return results.flatMap((r) => (r.status === "skipped" ? [r.message ?? "Skipped."] : []))
  }
  return (
    <>
      <PageHeader title="History" finding={`${items().length} ${items().length === 1 ? "copy" : "copies"}`}>
        <select class={[inputClass, "w-auto rounded-full"]} aria-label="Filter" value={filter()} onChange={(e) => setFilter(e.currentTarget.value)}>
          <For each={FILTERS}>{([value, label]) => <option value={value}>{label}</option>}</For>
        </select>
      </PageHeader>
      <PageBody class="max-w-4xl space-y-4">
      <Show when={selection.ids().size > 0}>
        <BatchAction
          label={`Delete selected from networks (${selection.ids().size})`}
          question={`Delete ${selection.ids().size === 1 ? "this post" : `these ${selection.ids().size} posts`} from their networks? J-Post keeps them here.`}
          run={removeSelected}
        />
      </Show>
      <Show when={items().length > 0} fallback={<p class="text-sm text-muted-foreground">Nothing here yet.</p>}>
        <ul class="space-y-3">
          <For each={items()} keyed={byId}>
            {(p) => <PublicationItem publication={p()} selection={{ selected: selection.has(p().id), toggle: () => selection.toggle(p().id) }} />}
          </For>
        </ul>
      </Show>
      </PageBody>
    </>
  )
}
