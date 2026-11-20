import { For, Show } from "solid-js"
import { useNarrow } from "../viewport.ts"
import { buttonVariants } from "../ui/button.tsx"
import { closeMenu, Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Icon } from "./Icons.tsx"

type View = "month" | "week"

const LABELS: Record<View, string> = { month: "Month", week: "Week" }
const item = "flex h-11 w-full items-center rounded-lg px-2.5 text-left t-body hover:bg-accent focus-visible:bg-accent aria-[current=page]:font-semibold"

/**
 * The calendar's views, Month and Week: a pill of links from md up, and on a phone one
 * button that opens them as a menu so the page title keeps its row. `at` is the
 * calendar day carried over between them; `onToday` adds a Today entry. The Agenda is its own page in the sidebar, not a view.
 */
export const ViewSwitch = (props: { current: View; at?: string; onToday?: () => void }) => {
  const narrow = useNarrow()

  const links = (): ReadonlyArray<readonly [View, string, string]> => [
    ["month", `/calendar${props.at ?? ""}`, "M"],
    ["week", `/calendar/week${props.at ?? ""}`, "W"],
  ]

  return (
    <Show
      when={narrow()}
      fallback={
        <nav class="seg" aria-label="View">
          <For each={links()}>
            {([view, href, key]) => <a class={buttonVariants({ variant: "ghost", class: "seg-item" })} href={href} aria-keyshortcuts={key} title={`${LABELS[view]} (${key})`}>{LABELS[view]}</a>}
          </For>
        </nav>
      }
    >
      <Popover>
        <PopoverTrigger class={buttonVariants({ variant: "secondary", class: "gap-1 pr-2.5" })} aria-label={`View: ${LABELS[props.current]}`}>
          {LABELS[props.current]}
          <Icon name="chevron" />
        </PopoverTrigger>
        <PopoverContent align="end" class="w-40" aria-label="View">
          <For each={links()}>
            {([view, href]) => <a class={buttonVariants({ variant: "ghost", class: item })} href={href} aria-current={view === props.current ? "page" : undefined} onClick={(e) => closeMenu(e.currentTarget)}>{LABELS[view]}</a>}
          </For>
          <Show when={props.onToday}>
            {(today) => (
              <button class={buttonVariants({ variant: "ghost", class: [item, "mt-1 border-t border-rule"] })} type="button" onClick={(e) => (closeMenu(e.currentTarget), today()())}>Today</button>
            )}
          </Show>
        </PopoverContent>
      </Popover>
    </Show>
  )
}
