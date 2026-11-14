// Toast from shadcn/ui (MIT, https://ui.shadcn.com/docs/components/sonner), ported to Solid 2 as a signal of toasts and one <Toaster>.
// A departure toast carries the ferry on its wave; when a copy publishes the ferry sails once (styles.css, "toast"), a fade under reduced motion.
import type { Publication } from "@postjr/domain/api"
import type { Network } from "@postjr/domain/networks"
import { createSignal, For, Show } from "solid-js"
import { Icon } from "../components/Icons.tsx"
import { AccountMark, FerryMark } from "../components/Marks.tsx"
import { excerpt, formatTime } from "../format.ts"
import { Button, buttonVariants } from "./button.tsx"

export interface ToastInput {
  /** Toasts with the same key update in place instead of stacking. */
  readonly key?: string
  readonly title: string
  readonly description?: string
  /** One account mark per copy. */
  readonly networks?: ReadonlyArray<Network>
  /** Draws the ferry; `published` sails it. */
  readonly departure?: "scheduled" | "published"
  /** Where "View" goes. */
  readonly href?: string
  /** A button after the words, such as Undo. The toast stays longer so there is time to reach it. */
  readonly action?: { readonly label: string; readonly onClick: () => void }
  readonly duration?: number
}

interface ToastItem extends ToastInput {
  readonly id: number
  readonly closing: boolean
}

const DURATION_MS = 6000
const ACTION_DURATION_MS = 10_000

const [toasts, setToasts] = createSignal<ReadonlyArray<ToastItem>>([])
const timers = new Map<number, ReturnType<typeof setTimeout>>()
let lastId = 0

const hold = (id: number) => {
  clearTimeout(timers.get(id))
  timers.delete(id)
}

/** Timer justified: a toast leaves on its own after its duration; cleared on dismiss, held while hovered or focused. */
const release = (item: ToastItem) => {
  hold(item.id)

  if (!item.closing) timers.set(item.id, setTimeout(() => dismiss(item.id), item.duration ?? (item.action ? ACTION_DURATION_MS : DURATION_MS)))
}

/** Starts the exit animation; the element leaves when it ends. */
export const dismiss = (id: number) => {
  hold(id)
  setToasts((list) => list.map((t) => (t.id === id ? { ...t, closing: true } : t)))
}

const remove = (id: number) => setToasts((list) => list.filter((t) => t.id !== id))

export const toast = (input: ToastInput) => {
  const existing = input.key === undefined ? undefined : toasts().find((t) => t.key === input.key && !t.closing)
  const item: ToastItem = existing ? { ...existing, ...input } : { ...input, id: ++lastId, closing: false }
  setToasts((list) => (existing ? list.map((t) => (t.id === item.id ? item : t)) : [...list, item]))
  release(item)

  return item.id
}

const published = new Set<string>()

/**
 * A copy published: its post's toast reads "Departed", with a mark for each copy that has landed so far.
 * A deletion also arrives as a change to a published copy, so a copy being or already deleted announces nothing.
 */
export const departed = (p: Publication) => {
  if (published.has(p.id) || p.deletion !== null) return
  published.add(p.id)
  const key = `post:${p.postId}`
  const current = toasts().find((t) => t.key === key && t.departure === "published" && !t.closing)
  toast({
    key,
    title: `Departed ${formatTime(p.dueAt)}`,
    description: excerpt(p.text, 60),
    networks: [...(current?.networks ?? []), p.network],
    departure: "published",
    href: `/posts/${p.postId}`,
  })
}

const Toast = (props: { readonly item: ToastItem }) => {
  const t = () => props.item

  return (
    <li
      data-slot="toast"
      role="status"
      data-state={t().closing ? "closing" : "open"}
      data-departure={t().departure}
      class="pointer-events-auto flex items-center gap-3 rounded-xl border border-border bg-card py-3 pr-2 pl-3.5 text-card-foreground shadow-[0_10px_30px_rgba(31,42,55,.14)]"
      onPointerEnter={() => hold(t().id)}
      onPointerLeave={() => release(t())}
      onFocusIn={() => hold(t().id)}
      onFocusOut={() => release(t())}
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget && t().closing) remove(t().id)
      }}
    >
      <Show when={t().departure}>
        <div data-slot="toast-sea" class="relative h-9 w-15 shrink-0 overflow-hidden rounded-lg bg-sea-soft" aria-hidden="true">
          <div data-slot="toast-wave" class="wave absolute inset-x-0 bottom-[3px] opacity-70" />
          <span data-slot="toast-ferry" class="absolute top-[3px] left-2 inline-flex">
            <FerryMark size={26} />
          </span>
        </div>
      </Show>
      <div class="min-w-0 flex-1">
        <div data-slot="toast-title" class="t-control">{t().title}</div>
        <Show when={t().description || t().networks?.length}>
          <div data-slot="toast-description" class="mt-0.5 flex items-center gap-1.5 t-meta text-muted-foreground">
            <Show when={t().description}>{(text) => <span class="truncate">{text()}</span>}</Show>
            <For each={t().networks ?? []}>
              {(network, i) => (
                <span data-slot="toast-mark" class="inline-flex" style={{ "--i": i() }}>
                  <AccountMark network={network} size={14} />
                </span>
              )}
            </For>
          </div>
        </Show>
      </div>
      <Show when={t().href}>
        {(href) => <a class={buttonVariants({ variant: "ghost", size: "sm" })} href={href()} onClick={() => dismiss(t().id)}>View</a>}
      </Show>
      <Show when={t().action}>
        {(action) => (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              dismiss(t().id)
              action().onClick()
            }}
          >
            {action().label}
          </Button>
        )}
      </Show>
      <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => dismiss(t().id)}>
        <Icon name="close" />
      </Button>
    </li>
  )
}

/** Bottom right, newest last. Mount once, inside the signed-in shell. */
export const Toaster = () => (
  <ol data-slot="toaster" aria-label="Notifications" class="pointer-events-none fixed right-6 bottom-[calc(max(1.5rem,env(safe-area-inset-bottom))+var(--toast-lift,0px))] z-50 flex w-[400px] max-w-[calc(100vw-2rem)] flex-col gap-2">
    <For each={toasts()} keyed={(t) => t.id}>{(t) => <Toast item={t()} />}</For>
  </ol>
)
