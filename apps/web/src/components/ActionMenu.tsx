import type { JSX } from "@solidjs/web"
import { For, Show } from "solid-js"
import { type ButtonStyle, buttonVariants } from "../ui/button.tsx"
import { Spinner } from "../ui/spinner.tsx"
import { closeMenu, Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Icon } from "./Icons.tsx"

/** One entry of a "…" menu: a link when it has an `href`, a button otherwise. */
export interface MenuAction {
  readonly label: string
  readonly href?: string
  /** Opens in a new tab. */
  readonly external?: boolean
  readonly onSelect?: () => void
  readonly destructive?: boolean
  /** Also shown beside the "…" while its row is hovered or focused. */
  readonly quick?: boolean
  /** A quick action that stays in view when its row is not hovered, and is not hidden by a row that shows only its primary action. */
  readonly persistent?: boolean
  /** The quick button is the row's main action, filled instead of ghost. */
  readonly primary?: boolean
  readonly disabled?: boolean
  /** Why the action is disabled (or what it needs), drawn under its label. */
  readonly hint?: string
  /** The action is waiting on the network: its quick button shows a spinner, and the menu item says it is busy. */
  readonly pending?: boolean
  /** Draws a rule above the entry, to set a destructive last item apart. */
  readonly separated?: boolean
}

const item = "flex h-8 w-full [@media(pointer:coarse)]:h-11 items-center rounded-field px-2.5 text-left t-body hover:bg-accent focus-visible:bg-accent"

const rule = "mt-1 rounded-t-none border-t border-rule"

export const byLabel = (action: MenuAction) => action.label

/** Where each key moves the focus from the item at `at`: End wraps to the last item through `at()`. */
const MENU_STEPS = new Map<string, (at: number) => number>([["ArrowDown", (at) => at + 1], ["ArrowUp", (at) => at - 1], ["Home", () => 0], ["End", () => -1]])

/** Up, Down, Home and End move between the items; the first item takes focus when the menu opens (`autofocus`). */
const moveFocus = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  const at = items.findIndex((item) => item === document.activeElement)
  const step = MENU_STEPS.get(e.key)?.(at) ?? -1
  e.preventDefault()
  items.at(step % items.length)?.focus()
}

/** The "…" button of a row or block, and the menu it opens. */
/** A row's menu is a quiet small icon; a toolbar beside other buttons passes their `variant` and `size` so it matches them. */
export const ActionMenu = (props: { label: string; actions: ReadonlyArray<MenuAction>; /** Called each time the menu opens, for entries that read something first. */ onOpen?: () => void; class?: JSX.ClassValue } & Pick<ButtonStyle, "variant" | "size">) => (
  <Popover>
    <PopoverTrigger aria-label={props.label} aria-haspopup="menu" onClick={(e) => e.currentTarget.getAttribute("aria-expanded") === "false" && props.onOpen?.()} class={[buttonVariants({ variant: props.variant ?? "ghost", size: props.size ?? "icon-sm" }), "aria-expanded:bg-accent", props.class]}>
      <Icon name="more" class="[@media(pointer:coarse)]:size-5" />
    </PopoverTrigger>
    <PopoverContent align="end" role="menu" aria-label={props.label} class="min-w-44" onKeyDown={moveFocus}>
      {/* Keyed by label: a live refetch rebuilds the actions, and rebuilt buttons would drop the focus on one. */}
      <For each={props.actions} keyed={byLabel}>
        {(action, i) =>
          action().href ? (
            <a
              role="menuitem"
              class={[buttonVariants({ variant: "ghost", size: "sm", class: item }), action().separated && rule]}
              href={action().href}
              target={action().external ? "_blank" : undefined}
              rel={action().external ? "noreferrer" : undefined}
              autofocus={i() === 0}
              onClick={(e) => closeMenu(e.currentTarget)}
            >
              {action().label}
            </a>
          ) : (
            <button
              role="menuitem"
              type="button"
              class={[buttonVariants({ variant: "ghost", size: "sm", class: item }), "disabled:opacity-60", { "text-rust-ink": action().destructive, "h-auto! flex-col items-start justify-center py-1": action().hint !== undefined }, action().separated && rule]}
              disabled={action().disabled || action().pending}
              title={action().hint}
              aria-busy={action().pending ? "true" : undefined}
              autofocus={i() === 0}
              onClick={(e) => {
                closeMenu(e.currentTarget)
                action().onSelect?.()
              }}
            >
              {action().label}
              <Show when={action().hint}>{(hint) => <span class="t-meta max-w-64 text-muted-foreground">{hint()}</span>}</Show>
              <Show when={action().pending}><Spinner class="ml-auto" /></Show>
            </button>
          )}
      </For>
    </PopoverContent>
  </Popover>
)
