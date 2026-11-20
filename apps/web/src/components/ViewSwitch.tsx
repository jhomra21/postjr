import { For, Show } from "solid-js"
import { useNavigate } from "@solidjs/router"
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
/** Runs a view change as a view transition, so the grid morphs instead of swapping; instantly where motion is reduced or unsupported. */
export const withViewTransition = (swap: () => void) => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !document.startViewTransition) return swap()

  document.startViewTransition(swap)
}

export const ViewSwitch = (props: { current: View; at?: string; onToday?: () => void }) => {
  const narrow = useNarrow()
  const navigate = useNavigate()

  const changeView = (event: MouseEvent, href: string) => {
    event.preventDefault()
    withViewTransition(() => navigate(href))
  }

  const links = (): ReadonlyArray<readonly [View, string, string]> => [
    ["month", `/calendar${props.at ?? ""}`, "M"],
    ["week", `/calendar/week${props.at ?? ""}`, "W"],
  ]

  return (
    <Show
      when={narrow()}
      fallback={
        <nav class="relative isolate inline-flex h-[34px] items-stretch gap-0 overflow-hidden rounded-field bg-muted p-0.5" aria-label="View" data-testid="calendar-view-switch">
          <span
            class="pointer-events-none absolute inset-y-0.5 left-0.5 z-0 w-[calc(50%-2px)] rounded-lg bg-card ring-1 ring-foreground/10 shadow-[0_1px_2px_rgba(31,42,55,.2)] transition-transform duration-200 ease-out motion-reduce:transition-none"
            style={{ transform: props.current === "week" ? "translateX(100%)" : "translateX(0)" }}
            data-testid="calendar-view-indicator"
            aria-hidden="true"
          />
          <For each={links()}>
            {([view, href, key]) => (
              <a
                class={buttonVariants({ variant: "ghost", class: `relative z-10 h-full min-w-16 flex-1 rounded-lg px-3 t-meta font-medium ${props.current === view ? "font-semibold text-foreground" : ""}` })}
                href={href}
                aria-current={props.current === view ? "page" : undefined}
                aria-keyshortcuts={key}
                title={`${LABELS[view]} (${key})`}
                onClick={(event) => changeView(event, href)}
              >
                {LABELS[view]}
              </a>
            )}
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
            {([view, href]) => <a class={buttonVariants({ variant: "ghost", class: item })} href={href} aria-current={view === props.current ? "page" : undefined} onClick={(e) => (closeMenu(e.currentTarget), changeView(e, href))}>{LABELS[view]}</a>}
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
