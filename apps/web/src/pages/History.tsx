import { createMemo, createSignal, For, Show } from "solid-js"
import { getPublications } from "../api.ts"
import { byId, PublicationItem } from "../components/PublicationItem.tsx"

const FILTERS = [
  ["published,failed,cancelled", "All"],
  ["published", "Published"],
  ["failed", "Failed"],
  ["cancelled", "Cancelled"],
] as const

export const History = () => {
  const [filter, setFilter] = createSignal<string>(FILTERS[0][0])
  const items = createMemo(() => getPublications(filter()))
  return (
    <div class="space-y-6">
      <div class="flex items-center justify-between">
        <h1 class="text-xl font-semibold">History</h1>
        <select class="input w-auto" aria-label="Filter" value={filter()} onChange={(e) => setFilter(e.currentTarget.value)}>
          <For each={FILTERS}>{([value, label]) => <option value={value}>{label}</option>}</For>
        </select>
      </div>
      <Show when={items().length > 0} fallback={<p class="text-sm text-stone-600">Nothing here yet.</p>}>
        <ul class="space-y-3">
          <For each={items()} keyed={byId}>{(p) => <PublicationItem publication={p()} />}</For>
        </ul>
      </Show>
    </div>
  )
}
