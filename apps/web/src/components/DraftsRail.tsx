import type { Channel, Post } from "@postjr/domain/api"
import { createEffect, createMemo, createSignal, For, Loading, Show } from "solid-js"
import { getChannels, type Pages, usePostPages } from "../api.ts"
import { dayLabel, excerpt, formatTime, sameDay, startOfDay } from "../format.ts"
import { readStored, writeStored } from "../storage.ts"
import { buttonVariants } from "../ui/button.tsx"
import { Skeleton } from "../ui/skeleton.tsx"
import { isListedDraft } from "./DeletePost.tsx"
import { Icon } from "./Icons.tsx"
import { LoadMore } from "./LoadMore.tsx"
import { AccountMark } from "./Marks.tsx"

const OPEN_KEY = "j-post.drafts-rail"
const LAST_KEY = "j-post.last-draft"

/** Whether the drafts rail is open beside the composer. Open from 1536 px wide until closed; narrower, the sidebar and rail would leave the editor under 640 px, so it starts folded to its strip. Kept in this browser only. */
export const useRailOpen = () => {
  const stored = readStored(OPEN_KEY)
  const [open, setOpen] = createSignal(stored === null ? window.matchMedia("(min-width: 1536px)").matches : stored === "1")

  const toggle = () => {
    const next = !open()
    setOpen(next)
    writeStored(OPEN_KEY, next ? "1" : "0")
  }

  return [open, toggle] as const
}

/** The draft last open in this browser, offered as "Continue last draft" by a fresh composer. */
export const lastDraft = () => readStored(LAST_KEY) ?? undefined
export const rememberDraft = (id: string) => writeStored(LAST_KEY, id)

/** "09:30" for today, else "Tomorrow" or "Sat 7 Nov". */
export const savedLabel = (ms: number, now: Date) => (sameDay(new Date(ms), now) ? formatTime(ms) : dayLabel(startOfDay(ms), now))

const Row = (props: { post: Post; channels: ReadonlyMap<string, Channel>; current: boolean; now: Date; onOpen: () => void }) => (
  <li>
    <a
      class={[
        "block rounded-field px-2.5 py-2 hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
        props.current ? "bg-accent" : "",
      ]}
      href={`/posts/${props.post.id}`}
      aria-current={props.current ? "page" : undefined}
      data-testid="draft-row"
      data-post={props.post.id}
      onClick={(e) => {
        // Plain clicks go through the page, which finishes a pending save first; modified clicks keep the browser's own behaviour.
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        props.onOpen()
      }}
    >
      <span class="block truncate t-meta font-medium">{excerpt(props.post.body, 60)}</span>
      <span class="mt-0.5 flex items-center gap-1.5 t-meta text-muted-foreground">
        <span class="truncate">{props.current ? "Editing" : `Saved ${savedLabel(props.post.updatedAt, props.now)}`}</span>
        <For each={props.post.channelIds.flatMap((id) => props.channels.get(id) ?? [])}>{(c) => <AccountMark network={c.network} size={14} />}</For>
      </span>
    </a>
  </li>
)

const List = (props: { posts: Pages<Post>; current?: string; onOpen: (id: string) => void }) => {
  const channels = createMemo(() => getChannels())
  const byId = createMemo(() => new Map(channels().map((c) => [c.id, c] as const)))
  /** Most recently edited first, as the API lists them. */
  const drafts = createMemo(() => props.posts.items().filter(isListedDraft))
  // The clock the labels use: read when the list arrives, never on a timer.
  const now = createMemo(() => (props.posts.items(), new Date()))
  /** The draft last open here, when a fresh composer could continue it. */
  const last = () => (props.current ? undefined : drafts().find((p) => p.id === lastDraft()))

  return (
    <>
      <Show when={last()}>
        {(p) => (
          <div class="px-2 pb-2">
            <button class={buttonVariants({ variant: "secondary", size: "sm", class: "w-full" })} type="button" onClick={() => props.onOpen(p().id)}>
              Continue last draft
            </button>
          </div>
        )}
      </Show>
      <Show when={drafts().length > 0} fallback={<p class="px-3 pb-3 t-meta text-muted-foreground">No drafts yet.</p>}>
        <ul class="min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label="Drafts">
          <For each={drafts()}>{(post) => <Row post={post} channels={byId()} current={post.id === props.current} now={now()} onOpen={() => props.onOpen(post.id)} />}</For>
        </ul>
      </Show>
      <LoadMore class="mx-2 mb-3" pages={props.posts} />
    </>
  )
}

/** Drafts among the posts loaded so far; "+" while more may follow. */
const Count = (props: { posts: Pages<Post> }) => <>{props.posts.items().filter(isListedDraft).length}{props.posts.more() ? "+" : ""}</>

/** A count is text beside its label; a pill is for a state. */
const countBadge = "t-meta tabular-nums text-muted-foreground"

/** One digit wide, as the count usually is, so its row or button keeps its width when the count arrives. */
const CountPending = () => <Skeleton class="t-meta h-3 w-[1ch]" />

/** The control on the composer's title row: on a desktop it brings back a closed rail; on a phone it folds the list open and shut. */
export const DraftsButton = (props: { open?: boolean; onToggle: () => void }) => {
  const posts = usePostPages()

  return (
    // Drawn like Save draft and the "…" beside it on the title row: one height, one outline.
    <button
      class={buttonVariants({ variant: "outline" })}
      type="button"
      aria-label={props.open ? "Hide drafts" : "Show drafts"}
      aria-expanded={props.open ? "true" : "false"}
      onClick={props.onToggle}
    >
      <Icon name="panelRight" />
      Drafts
      <Loading fallback={<CountPending />}>
        <span class={countBadge} aria-label="Drafts count"><Count posts={posts} /></span>
      </Loading>
    </button>
  )
}

/**
 * The pile of drafts beside the composer: a column at its right on a desktop, clear of the sidebar, gone when
 * closed (DraftsButton reopens it); on a phone only the list, under the
 * title row, when opened (DraftsButton there is the control). Clicking a
 * draft opens it through the page, so a pending save finishes first.
 */
export const DraftsRail = (props: {
  /** The draft open in the composer, if any. */
  current?: string
  open: boolean
  narrow: boolean
  onToggle: () => void
  onOpen: (id: string) => void
}) => {
  const posts = usePostPages()

  const list = () => (
    <Loading fallback={<Skeleton class="mx-3 h-10" />}>
      <List posts={posts} current={props.current} onOpen={props.onOpen} />
    </Loading>
  )

  // A closed desktop rail stays in the page until its width has eased to 0; without a transition nothing would end, so it goes at once.
  const [mounted, setMounted] = createSignal(props.open)
  // Only a rail opened after the page loaded eases in from 0; one open on load is simply there.
  let loaded = false
  createEffect(
    () => props.open,
    (open) => {
      if (open) setMounted(true)
      else if (matchMedia("(prefers-reduced-motion: reduce)").matches) setMounted(false)

      loaded = true
    },
  )

  return (
    <Show
      when={props.narrow}
      fallback={
        <Show when={props.open || mounted()}>
          {/* The column's width eases between 272px and 0 while the panel keeps its full width, so nothing inside reflows. */}
          <div
            class={["shrink-0 overflow-hidden transition-[width] duration-250 ease-(--ease-drawer) motion-reduce:transition-none", props.open ? "w-[272px]" : "w-0", props.open && loaded && "starting:w-0"]}
            onTransitionEnd={(e) => e.target === e.currentTarget && !props.open && setMounted(false)}
          >
          <aside class="flex w-[272px] flex-col border-l border-rule bg-background md:h-dvh" aria-label="Drafts" data-testid="drafts-rail" data-state={props.open ? "open" : "closed"}>
            <div class="flex items-center gap-1.5 px-3 pt-3 pb-2">
              <span class="t-meta font-semibold">Drafts</span>
              <Loading fallback={<CountPending />}>
                <span class={countBadge} aria-label="Drafts count">
                  <Count posts={posts} />
                </span>
              </Loading>
              {/* The rail sits at the screen's right edge, away from the sidebar, so its control does too. */}
              <button
                class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "ml-auto [@media(hover:none)]:size-11" })}
                type="button"
                aria-label="Hide drafts"
                aria-expanded="true"
                onClick={props.onToggle}
              >
                <Icon name="panelRight" />
              </button>
            </div>
            {list()}
          </aside>
          </div>
        </Show>
      }
    >
      <aside class="shrink-0 px-5" aria-label="Drafts" data-testid="drafts-rail" data-state={props.open ? "open" : "closed"}>
        <Show when={props.open}>{list()}</Show>
      </aside>
    </Show>
  )
}
