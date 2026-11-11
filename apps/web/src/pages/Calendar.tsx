import type { Publication } from "@j-post/domain/api"
import type { JSX } from "@solidjs/web"
import { useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { api, getChannels, getGroups, getPublicationsBetween, messageWithProblems } from "../api.ts"
import { type CalendarFilter, CalendarFilterMenu, loadFilter, matches, saveFilter, withinAccounts } from "../components/CalendarFilter.tsx"
import { Icon } from "../components/Icons.tsx"
import { AccountMark, CopyMark } from "../components/Marks.tsx"
import { NewPostButton, PageBody, PageHeader, PageLoading, ZoneNote } from "../components/PageHeader.tsx"
import { ViewSwitch } from "../components/ViewSwitch.tsx"
import { PostActions } from "../components/PostActions.tsx"
import { PostThumb } from "../components/PostThumb.tsx"
import { RepeatMark } from "../components/RepeatMark.tsx"
import { PostChip, PostStatusIcon } from "../components/ReviewBadge.tsx"
import { type CopyGroup, groupCopies, supersededIn } from "../copies.ts"
import { addDays, dayLabel, excerpt, formatDayMonth, formatDayRange, formatMonth, formatTime, formatWeekday, isWeekend, monthCells, sameDay, startOfDay, startOfWeek, worstState } from "../format.ts"
import { usePageKeys } from "../keys.ts"
import { readStored, writeStored } from "../storage.ts"
import { useNarrow } from "../viewport.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { toast } from "../ui/toast.tsx"

/** A post's copies that go out together, as one block on the calendar. */
interface Block extends CopyGroup {
  /** The copies the filter lets through: what the block draws. Its menu and drag still act on all `copies`. */
  readonly visible: ReadonlyArray<Publication>
  readonly state: Publication["state"]
  /** Only copies still waiting can move; a published or failed copy stays where it happened. */
  readonly draggable: boolean
}

const toBlocks = (publications: ReadonlyArray<Publication>) =>
  groupCopies(publications).map((group): Block => ({
    ...group,
    visible: group.copies,
    state: worstState(group.copies),
    draggable: group.copies.every((c) => c.state === "scheduled"),
  }))

const EDGE: Record<Publication["state"], string> = {
  scheduled: "border-l-primary bg-white",
  claimed: "border-l-primary bg-sea-soft",
  publishing: "border-l-primary bg-sea-soft",
  processing: "border-l-primary bg-sea-soft",
  published: "border-l-moss text-muted-foreground",
  failed: "border-l-destructive bg-rust-soft text-rust-ink",
  unconfirmed: "border-l-destructive bg-rust-soft text-rust-ink",
  cancelled: "border-l-control text-muted-foreground",
}

/** A block held for approval keeps its ochre edge: it will not go out until a reviewer approves. */
const edge = (block: Block) => (block.state === "scheduled" && block.copies.some((c) => c.held) ? "border-l-ochre bg-white" : EDGE[block.state])

const HOUR_FIRST = 6
const HOUR_LAST = 22
const HOURS = Array.from({ length: HOUR_LAST - HOUR_FIRST }, (_, i) => HOUR_FIRST + i)

/** Pixels per hour in the week view. */
const ROW = 64
const GRID_HEIGHT = HOURS.length * ROW
const SNAP_MS = 15 * 60_000

/**
 * What a week block takes (time and marks, two lines of text, the state chip). A post closer than this to the card before it joins that card's
 * "+N more" list: a column is about 150px wide, so side-by-side cards would cut titles and the status word.
 */
const BLOCK_HEIGHT = 80

/** The week scroller's top padding, which the first hour label (drawn 7px above its line) needs. */
const GRID_TOP = 10

/** A stack whose top is within this many pixels of the bottom edge counts as below the fold: its title would be cut. */
const LATER_PEEK = 40

const gridY = (date: Date) => (date.getHours() - HOUR_FIRST + date.getMinutes() / 60) * ROW

/** A post outside the drawn hours sits at the nearest edge; its own time says when it is. */
const blockY = (date: Date) => Math.min(Math.max(gridY(date), 0), GRID_HEIGHT - BLOCK_HEIGHT)

/** One card per stretch of the day: the first post shows in full, and the posts that start under it wait in its "+N more" list. */
const stackBlocks = (day: ReadonlyArray<Block>) => {
  const out: Array<{ top: number; blocks: Array<Block> }> = []

  for (const b of day.toSorted((a, c) => a.dueAt - c.dueAt)) {
    const top = blockY(new Date(b.dueAt))
    const last = out.at(-1)

    if (last && top < last.top + BLOCK_HEIGHT) last.blocks.push(b)
    else out.push({ top, blocks: [b] })
  }

  return out
}

/** `minmax(0, 1fr)`: a plain `1fr` lets a header's content widen its column, so the header drifts from the body. */
const WEEK_TRACKS = "grid-cols-[56px_repeat(7,minmax(0,1fr))]"
const GUTTER = "[scrollbar-gutter:stable]"

/** Month cells, in pixels: what a cell spends on its padding and day-number row, and what each post takes with its gap. */
const MONTH_CELL_CHROME = 34
const MONTH_EVENT = 45

const isoDay = (day: Date) => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`

/** A local midnight from "YYYY-MM-DD"; anything else (a hand-edited address) is no day. */
const parseDay = (text: string | undefined) => {
  const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? "") ?? []
  const day = y ? new Date(Number(y), Number(m) - 1, Number(d)) : undefined

  return day && isoDay(day) === text ? day : undefined
}

const DRAG_HINT_KEY = "j-post.drag-hint-seen"

/** The event's data when the block being dragged is one of ours. */
const DRAG_TYPE = "application/x-jpost-block"

/**
 * List keys. A refetch answers new objects; keyed on them, every block would be
 * rebuilt on each live update, and a rebuild under a drag in progress cancels
 * the drag.
 */
const byKey = (b: Block) => b.key
const byId = (p: Publication) => p.id

/**
 * The time a "+" on `day` hands to Compose: 09:00, or the next full hour when
 * that has passed. None for a day with no such time left (it is past, or today
 * after 23:00), since a time that has passed would publish at once.
 */
const suggestedTime = (day: Date, now: number) => {
  const morning = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9)

  if (morning.getTime() > now) return morning
  const next = new Date(now)
  next.setHours(next.getHours() + 1, 0, 0, 0)

  return sameDay(next, day) ? next : undefined
}

const CalendarPage = () => {
  const params = useParams<{ view?: string }>()
  const view = () => (params.view === "week" ? "week" : "month")
  // The day shown is in the address, so a reload, a link and Back keep the month or week; no `at` is today.
  const [search, setSearch] = useSearchParams<{ at?: string }>()
  const anchor = createMemo(() => parseDay(search.at) ?? startOfDay(Date.now()))
  const setAnchor = (to: Date) => setSearch({ at: isoDay(to) })
  const at = () => (search.at ? `?at=${search.at}` : "")
  const cells = createMemo(() => (view() === "month" ? monthCells(anchor()) : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchor()), i))))
  const from = () => cells()[0]!.getTime()
  const to = () => addDays(cells().at(-1)!, 1).getTime()
  const publications = createMemo(() => getPublicationsBetween(from(), to()))
  const channels = createMemo(() => getChannels())
  const groups = createMemo(() => getGroups())
  const [chosen, setChosen] = createSignal(loadFilter())
  const filter = createMemo(() => withinAccounts(chosen(), channels()))

  const setFilter = (next: CalendarFilter) => {
    setChosen(next)
    saveFilter(next)
  }

  const [pending, setPending] = createSignal<{ key: string; dueAt: number } | null>(null)
  const [dragging, setDragging] = createSignal<string | null>(null)
  const narrow = useNarrow()
  // The clock the now line and "today" use: read when the data arrives, never on a timer.
  const now = createMemo(() => (publications(), new Date()))

  const all = createMemo(() => toBlocks(publications()))
  const superseded = createMemo(() => supersededIn(publications()))
  // A move is shown where it was dropped until the refetch lands, then the old block is gone and the move with it.
  createEffect(
    () => {
      const move = pending()

      return move !== null && !all().some((b) => b.key === move.key)
    },
    (stale) => {
      if (stale) setPending(null)
    },
  )

  const blocks = createMemo(() => {
    const move = pending()
    const shown = filter()

    return all()
      .flatMap((b): Array<Block> => {
        const visible = b.copies.filter((c) => matches(shown, c))

        return visible.length === 0 ? [] : [{ ...b, visible, state: worstState(visible), dueAt: move && b.key === move.key ? move.dueAt : b.dueAt }]
      })
      .sort((a, b) => a.dueAt - b.dueAt)
  })

  // The first draggable block this browser shows says that it can be dragged; a phone's day list has no drag.
  createEffect(
    () => !narrow() && blocks().some((b) => b.draggable),
    (draggable) => {
      if (!draggable || readStored(DRAG_HINT_KEY)) return
      writeStored(DRAG_HINT_KEY, "1")
      toast({ key: "drag-hint", title: "Drag a post to move it" })
    },
  )
  const on = (day: Date) => blocks().filter((b) => sameDay(new Date(b.dueAt), day))

  // Posts by the state they read as, in the words the rows use. A month grid draws the neighbouring months' days too; they are not counted.
  const facts = () => {
    const shown = blocks().filter((b) => view() === "week" || new Date(b.dueAt).getMonth() === anchor().getMonth())
    const count = (states: ReadonlyArray<Publication["state"]>) => shown.filter((b) => states.includes(b.state)).length
    const published = count(["published"])
    const failed = count(["failed", "unconfirmed"])
    const publishing = count(["claimed", "publishing", "processing"])

    return (
      <>
        <b class="font-medium text-foreground">{shown.length} {shown.length === 1 ? "post" : "posts"}</b> this {view()}
        {published > 0 && <> · {published} published</>}
        {failed > 0 && <> · <a class="font-medium text-rust-ink underline underline-offset-2" href="/agenda#attention" data-testid="calendar-failed">{failed} failed</a></>}
        {publishing > 0 && <> · {publishing} publishing</>}
        <ZoneNote />
      </>
    )
  }

  const title = () => (view() === "month" ? formatMonth(anchor()) : formatDayRange(cells()[0]!, cells()[6]!))

  const step = (by: number) => setAnchor(view() === "month" ? new Date(anchor().getFullYear(), anchor().getMonth() + by, 1) : addDays(anchor(), 7 * by))
  const today = () => setSearch({ at: undefined })
  const navigate = useNavigate()
  usePageKeys({
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    t: today,
    m: () => navigate(`/calendar${at()}`),
    w: () => navigate(`/calendar/week${at()}`),
    a: () => navigate("/agenda"),
    n: () => navigate("/compose"),
  })

  /** "+" on a day: Compose with that day's time prefilled. Shown while the row or cell is hovered or focused. */
  const AddOnDay = (props: { day: Date }) => {
    const at = () => suggestedTime(props.day, now().getTime())

    return (
      <Show when={at()}>
        {(time) => (
          <a
            data-slot="row-actions"
            data-testid="calendar-add"
            class="inline-flex size-[22px] items-center justify-center rounded-field text-muted-foreground hover:bg-accent hover:text-foreground"
            href={`/compose?at=${encodeURIComponent(time().toISOString())}`}
            aria-label={`New post on ${formatWeekday(props.day)} ${formatDayMonth(props.day)}`}
          >
            <Icon name="plus" class="size-3.5" />
          </a>
        )}
      </Show>
    )
  }

  // A toast, not a line above the grid: the line stayed over other months and pushed the grid down when it appeared.
  const refused = (description: string) => void toast({ key: "calendar-move", title: "Could not move the post", description })

  const drop = async (key: string, dueAt: number) => {
    const block = all().find((b) => b.key === key)

    if (!block?.draggable) return

    if (dueAt <= Date.now()) return refused("That time has already passed. Drop the post on a later time.")

    if (dueAt === block.dueAt) return
    setPending({ key, dueAt })

    try {
      await api.schedule(block.postId, block.copies.map((c) => c.channelId), dueAt)
    } catch (e) {
      setPending(null)
      // A 422 names the channel's problem under problems; the message alone only says that some channel has one.
      refused(messageWithProblems(e))
    }
  }

  const dragStart = (e: DragEvent, block: Block) => {
    e.dataTransfer?.setData(DRAG_TYPE, block.key)

    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"
    setDragging(block.key)
  }

  const accept = (e: DragEvent) => {
    if (dragging() === null) return
    e.preventDefault()

    if (e.dataTransfer) e.dataTransfer.dropEffect = "move"
  }

  const dropped = (e: DragEvent, dueAt: number) => {
    e.preventDefault()
    const key = e.dataTransfer?.getData(DRAG_TYPE) || dragging()
    setDragging(null)

    if (key) void drop(key, dueAt)
  }

  // The wrapper is not draggable: the menu and its dialog sit beside the block, so a text field in the dialog is not inside a drag source.
  // On a phone the menu sits inside the card's top-right corner: its first row (time, status, accounts) is 32px tall and stops short of it, so it covers nothing.
  // `kind` is where it is drawn: a month cell, a week column, or (neither) the phone's list.
  const Event = (props: { block: Block; compact?: boolean; kind?: "month" | "week"; more?: JSX.Element }) => (
    <div class="relative" data-row>
      <div
        class={[
          "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 transition-opacity duration-150 ease-(--ease-out) rounded-lg border-l-[3px] px-1.5",
          props.kind === "week" ? "gap-y-px py-[3px]" : "py-1",
          edge(props.block),
          { "cursor-grab active:cursor-grabbing": props.block.draggable, "opacity-60": pending()?.key === props.block.key || dragging() === props.block.key },
        ]}
        title={`${props.block.text}\n${props.block.visible.map((c) => c.handle).join(", ")}`}
        draggable={props.block.draggable ? "true" : "false"}
        onDragStart={(e) => dragStart(e, props.block)}
        onDragEnd={() => setDragging(null)}
        data-testid="calendar-post"
        data-post={props.block.postId}
        data-due={props.block.dueAt}
        data-state={props.block.state}
        data-pending={pending()?.key === props.block.key || undefined}
      >
        <span class={["t-meta inline-flex items-center gap-1", narrow() && "min-h-8", props.block.state === "failed" || props.block.state === "unconfirmed" ? "" : "text-muted-foreground"]}>
          {formatTime(props.block.dueAt)}
          <RepeatMark series={props.block.copies[0]?.series} />
        </span>
        {/* The first row stays one text line tall (-my-0.5 trims the 20px chip). A week block has its chip and marks on a row of its own: "Needs approval" does not fit beside the time in a 7-column week. Outside the phone list nothing wraps, since the block height is time-proportional. */}
        <Show when={props.kind !== "week"}>
          <span class={["flex min-w-0 max-w-full items-center", narrow() ? "min-h-8 gap-x-1.5 pr-9" : "-my-0.5 justify-self-end gap-x-1 overflow-hidden"]}>
            <Show when={props.kind === "month"}>
              <span class="flex min-w-0 shrink-[3] items-center gap-1 overflow-hidden">
                <For each={props.block.visible} keyed={byId}>{(c) => <AccountMark network={c().network} size={16} />}</For>
              </span>
            </Show>
            <PostChip copies={props.block.visible} truncate={!narrow()} />
            {/* The phone's destination: a mark per account (two accounts on one network show twice), then how many more. */}
            <Show when={narrow()}>
              <span class="flex min-w-0 items-center gap-1 overflow-hidden">
                <For each={props.block.visible.slice(0, 3)} keyed={byId}>{(c) => <AccountMark network={c().network} size={16} />}</For>
                <Show when={props.block.visible.length > 3}><span class="t-meta font-medium whitespace-nowrap">+{props.block.visible.length - 3}</span></Show>
              </span>
            </Show>
          </span>
        </Show>
        {/* A week card's first row ends with its accounts, or with "+N more" when other posts start under it; the status row below is the chip alone, which never shrinks. */}
        <Show when={props.kind === "week"}>
          <span class="flex min-w-0 items-center justify-self-end gap-1">
            <Show when={props.more} fallback={
              <span class="flex items-center gap-1 @max-[119px]:hidden">
                <For each={props.block.visible.slice(0, 2)} keyed={byId}>{(c) => <CopyMark publication={c()} />}</For>
                <Show when={props.block.visible.length > 2}><span class="t-meta font-medium">+{props.block.visible.length - 2}</span></Show>
              </span>
            }>{props.more}</Show>
          </span>
        </Show>
        {/* The title shares its row with the post's picture, when it has one: 48px on a phone's card, 32px on a week card wide enough to spare it. */}
        <div class={narrow() || props.kind === "week" ? "col-span-2 flex items-start gap-1.5" : "contents"}>
          <a
            class={[
              "col-span-2 font-medium",
              narrow() ? "t-task line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere] [@media(pointer:coarse)]:min-h-11" : props.kind === "week" ? "min-w-0 flex-1 text-sm leading-[18px]" : "text-[13px] leading-[17px]",
              props.kind === "week" ? "line-clamp-2 [overflow-wrap:anywhere]" : !narrow() && "truncate [@media(hover:none)]:pr-12",
            ]}
            href={`/posts/${props.block.postId}`}
            draggable={false}
          >
            {excerpt(props.block.text, narrow() ? 120 : props.kind === "week" ? (props.compact ? 60 : 90) : props.compact ? 40 : 60)}
          </a>
          <Show when={narrow()}><PostThumb media={props.block.copies[0]?.media} /></Show>
          <Show when={!narrow() && props.kind === "week"}>
            {/* Only a card wide enough to keep about four words a line beside the 32px thumbnail shows it; narrower, the title needs the room. */}
            <span class="hidden shrink-0 @min-[180px]:block"><PostThumb size="sm" media={props.block.copies[0]?.media} /></span>
          </Show>
        </div>
        <Show when={props.kind === "week"}>
          <span class="col-span-2 flex items-center gap-1.5 pt-px">
            {/* Under 120px the chip's word does not fit: the block's 3px edge carries the status colour, a 12px icon the meaning, and one account mark stands for the accounts. */}
            <span class="flex shrink-0 @max-[119px]:hidden"><PostChip copies={props.block.visible} /></span>
            <span class="hidden items-center gap-1 @max-[119px]:flex">
              <PostStatusIcon copies={props.block.visible} />
              <AccountMark network={props.block.visible[0]!.network} size={16} />
              <Show when={props.block.visible.length > 1}><span class="t-meta font-medium">+{props.block.visible.length - 1}</span></Show>
            </span>
          </span>
        </Show>
      </div>
      <PostActions
        copies={props.block.copies}
        dueAt={props.block.dueAt}
        superseded={superseded()}
        class={narrow() ? "absolute -top-1 right-0 z-10 justify-center" : "absolute right-0.5 bottom-0.5 z-10 rounded-full bg-card shadow-[0_0_0_1px_var(--color-border)]"}
      />
    </div>
  )

  // Posts a month cell shows before "+N more", from the row height the grid has now; the observer fires on resize, never on a timer.
  const [rowHeight, setRowHeight] = createSignal(Infinity)
  const fits = () => Math.max(0, Math.floor((rowHeight() - MONTH_CELL_CHROME) / MONTH_EVENT))

  const observeRows = (el: HTMLElement) => {
    // One row's own height: once rows reach their minimum the grid scrolls, and its visible height no longer divides into them.
    const observer = new ResizeObserver(() => setRowHeight(el.firstElementChild instanceof HTMLElement ? el.firstElementChild.offsetHeight : Infinity))
    observer.observe(el)
    onCleanup(() => observer.disconnect())
  }

  const MonthGrid = () => (
    <div class="grid min-h-0 flex-1 grid-rows-[auto_1fr] overflow-hidden rounded-card border border-border bg-card" data-testid="calendar-month">
      <div class="grid grid-cols-7 border-b border-border">
        <For each={cells().slice(0, 7)}>{(d) => <div class="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">{formatWeekday(d)}</div>}</For>
      </div>
      {/* Equal rows whatever each day holds, so a refetch never moves the other weeks; a day with more posts than fit links to its week.
          Rows never shrink below one post (MONTH_CELL_CHROME + MONTH_EVENT); a short window scrolls the grid instead of hiding every post behind "+N more". */}
      <div class="grid min-h-0 overflow-y-auto" style={{ "grid-auto-rows": `minmax(${MONTH_CELL_CHROME + MONTH_EVENT}px, 1fr)` }} ref={observeRows}>
        <For each={Array.from({ length: cells().length / 7 }, (_, w) => cells().slice(w * 7, w * 7 + 7))}>
          {(week) => (
            <div class="grid min-h-0 grid-cols-7 border-b border-rule last:border-b-0">
              <For each={week}>
                {(day) => (
                  <div
                    class={[
                      "flex min-w-0 flex-col gap-0.5 overflow-y-auto border-r border-rule p-1.5 pb-1 last:border-r-0",
                      { "bg-weekend": isWeekend(day), "bg-sea-soft/40": dragging() !== null && day.getTime() >= startOfDay(now().getTime()).getTime() },
                    ]}
                    data-row
                    data-testid="calendar-day"
                    data-date={isoDay(day)}
                    onDragOver={accept}
                    onDrop={(e) => {
                      const key = e.dataTransfer?.getData(DRAG_TYPE) || dragging()
                      const block = key ? all().find((b) => b.key === key) : undefined

                      // A drop on a day keeps the block's clock time; adding elapsed milliseconds would land an hour off on a day that changes clocks.
                      if (block) {
                        const at = new Date(block.dueAt)
                        dropped(e, new Date(day.getFullYear(), day.getMonth(), day.getDate(), at.getHours(), at.getMinutes(), at.getSeconds(), at.getMilliseconds()).getTime())
                      }
                    }}
                  >
                    <div class="mb-0.5 flex items-center justify-between">
                      <span
                        class={`inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-1 font-display text-sm font-semibold ${sameDay(day, now()) ? "bg-primary text-white" : day.getMonth() !== anchor().getMonth() ? "text-faint" : ""}`}
                      >
                        {day.getDate()}
                      </span>
                      <span class="flex items-center gap-1">
                        <Show when={on(day).length > fits()}>
                          <a class="rounded px-1 text-xs font-medium text-primary hover:underline" href={`/calendar/week?at=${isoDay(day)}`} data-testid="calendar-more">
                            +{on(day).length - fits()} more
                          </a>
                        </Show>
                        <AddOnDay day={day} />
                      </span>
                    </div>
                    <For each={on(day).slice(0, fits())} keyed={byKey}>{(b) => <Event block={b()} compact kind="month" />}</For>
                  </div>
                )}
              </For>
            </div>
          )}
        </For>
      </div>
    </div>
  )

  /** The week grid's scroller and the top and bottom edges of what it shows, in grid pixels: what "+N earlier" and "+N later" count against. */
  let scroller: HTMLDivElement | undefined
  const [viewTop, setViewTop] = createSignal(-Infinity)
  const [viewBottom, setViewBottom] = createSignal(Infinity)

  const measure = () => {
    if (!scroller) return
    setViewTop(scroller.scrollTop - GRID_TOP)
    setViewBottom(scroller.scrollTop + scroller.clientHeight - GRID_TOP)
  }

  const scrollToY = (top: number, smooth = false) =>
    scroller?.scrollTo({ top, behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" })

  const observeScroller = (el: HTMLDivElement) => {
    scroller = el
    // Resizes and scrolls are the only things that change what is below the fold; neither needs a timer.
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    onCleanup(() => ((scroller = undefined), observer.disconnect()))
  }

  /** The hour a week opens on: one hour above the earliest post or, in the current week, the current time, whichever is earlier; 09:00 when neither exists. */
  const openingHour = () => {
    const clock = (ms: number) => new Date(ms).getHours() + new Date(ms).getMinutes() / 60
    const weekPosts = blocks().filter((b) => b.dueAt >= from() && b.dueAt < to()).map((b) => clock(b.dueAt))
    const current = cells().some((d) => sameDay(d, now())) ? [clock(now().getTime())] : []
    const first = Math.min(...weekPosts, ...current)

    return (Number.isFinite(first) ? first : 9) - 1
  }

  /** "Now": the current week scrolls to the time line; another week goes to this one, whose opening scroll covers the time line. */
  const jumpToNow = () => (cells().some((d) => sameDay(d, now())) ? scrollToY(Math.max(0, gridY(now()) - ROW), true) : today())

  const WeekGrid = () => {
    const y = gridY

    // The scroll resets to the opening hour when the week changes, never on a live update: the effect's body reads the posts untracked.
    createEffect(
      () => cells()[0]!.getTime(),
      () => scrollToY(Math.max(0, (openingHour() - HOUR_FIRST) * ROW)),
    )

    const stacksByDay = createMemo(() => new Map(cells().map((d) => [isoDay(d), stackBlocks(on(d))])))
    const stacksOf = (day: Date) => stacksByDay().get(isoDay(day)) ?? []
    // A stack whose card would not be seen above the fold: its top is within one title of the bottom edge, or past it.
    const later = (day: Date) => stacksOf(day).filter((s) => s.top + LATER_PEEK > viewBottom())
    // The mirror: a stack whose first title line is already scrolled off the top.
    const earlier = (day: Date) => stacksOf(day).filter((s) => s.top + LATER_PEEK < viewTop())

    const timeAt = (day: Date, offsetY: number) => {
      // Rows are drawn by local hour, so the slot is a local clock time, not elapsed time since midnight (which is an hour off on a day that changes clocks).
      const minutes = Math.round((HOUR_FIRST * 60 + Math.max(0, offsetY / ROW) * 60) / (SNAP_MS / 60_000)) * (SNAP_MS / 60_000)

      return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes).getTime()
    }

    const Column = (props: { day: Date }) => {
      return (
        <For each={stacksOf(props.day)} keyed={(s) => s.blocks[0]!.key}>
          {(s) => (
            <div class="absolute right-1 left-1 z-[2] min-w-0 @container" style={{ top: `${s().top}px` }}>
              <div class="rounded-lg shadow-[0_0_0_1px_var(--color-border)]">
                <Event block={s().blocks[0]!} kind="week" more={s().blocks.length > 1 ? <MoreOnDay day={props.day} blocks={s().blocks} /> : undefined} />
              </div>
            </div>
          )}
        </For>
      )
    }

    /** "+N more" on a week card: a list of every post in that stretch of the day, with its full title, accounts and state in words. */
    const MoreOnDay = (props: { day: Date; blocks: ReadonlyArray<Block> }) => (
      <Popover>
        <PopoverTrigger
          class="inline-flex min-h-6 items-center rounded-full bg-accent px-2 text-xs font-medium whitespace-nowrap text-primary hover:underline [@media(pointer:coarse)]:min-h-11"
          data-testid="calendar-lane-more"
          data-posts={props.blocks.map((b) => b.postId).join(" ")}
          aria-label={`${props.blocks.length - 1} more posts around ${formatTime(props.blocks[0]!.dueAt)} on ${formatWeekday(props.day)} ${formatDayMonth(props.day)}`}
        >
          +{props.blocks.length - 1} more
        </PopoverTrigger>
        <PopoverContent align="end" class="w-80" aria-label={`Posts on ${formatWeekday(props.day)} ${formatDayMonth(props.day)}`} data-testid="calendar-lane-list">
          <ul>
            <For each={props.blocks} keyed={byKey}>
              {(b) => (
                <li class="border-t border-rule px-2 py-2 first:border-t-0" data-post={b().postId}>
                  <a class="block rounded" href={`/posts/${b().postId}`}>
                    <span class="t-meta flex items-center gap-1.5 text-muted-foreground">{formatTime(b().dueAt)}<RepeatMark series={b().copies[0]?.series} /></span>
                    <span class="block line-clamp-3 text-sm font-medium [overflow-wrap:anywhere]">{b().text}</span>
                  </a>
                  <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <PostChip copies={b().visible} />
                    <span class="t-meta min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{b().visible.map((c) => c.handle).join(", ")}</span>
                  </div>
                </li>
              )}
            </For>
          </ul>
        </PopoverContent>
      </Popover>
    )

    return (
      <div class="flex flex-1 flex-col overflow-hidden rounded-card border border-border bg-card" data-testid="calendar-week">
        {/* Same tracks and the same scrollbar gutter as the body below, so each header sits over its column. */}
        <div class={["grid overflow-y-hidden border-b border-border", WEEK_TRACKS, GUTTER]}>
          <div />
          <For each={cells()}>
            {(d) => (
              <div class="flex min-w-0 items-baseline gap-1.5 border-l border-rule px-2 pt-2.5 pb-2 whitespace-nowrap" data-row data-testid="calendar-week-day">
                <span class="text-xs text-muted-foreground">{formatWeekday(d)}</span>
                <span class={`font-display text-lg font-semibold ${sameDay(d, now()) ? "self-center rounded-full bg-primary px-1.5 leading-7 text-primary-foreground" : ""}`}>{d.getDate()}</span>
                <Show when={on(d).length}>{(n) => <span class="hidden text-xs text-muted-foreground xl:inline">{n()} {n() === 1 ? "post" : "posts"}</span>}</Show>
                <span class="ml-auto flex items-center self-center"><AddOnDay day={d} /></span>
              </div>
            )}
          </For>
        </div>
        {/* The mirror of the foot below: the posts above the visible hours. */}
        <Show when={cells().some((d) => earlier(d).length > 0)}>
          <div class={["grid overflow-y-hidden border-b border-border", WEEK_TRACKS, GUTTER]} data-testid="calendar-earlier">
            <div />
            <For each={cells()}>
              {(d) => {
                const hidden = () => earlier(d)
                const count = () => hidden().reduce((n, s) => n + s.blocks.length, 0)

                return (
                  <div class="flex min-h-8 min-w-0 items-center justify-end border-l border-rule px-2 py-0.5">
                    <Show when={count() > 0}>
                      <button
                        class="inline-flex min-h-6 items-center rounded-full bg-accent px-2 text-xs font-medium whitespace-nowrap text-foreground hover:underline [@media(pointer:coarse)]:min-h-11"
                        type="button"
                        aria-label={`${count()} earlier ${count() === 1 ? "post" : "posts"} on ${formatWeekday(d)} ${formatDayMonth(d)}`}
                        onClick={() => scrollToY(Math.max(0, hidden()[0]!.top - ROW / 2), true)}
                      >
                        +{count()} earlier
                      </button>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
        {/* Padding on the scroller, not the grid, so the first hour label (drawn 7px above its line) is not clipped and block positions stay exact. */}
        <div class={["min-h-0 flex-1 overflow-y-auto", GUTTER]} style={{ "padding-top": `${GRID_TOP}px` }} ref={observeScroller} onScroll={measure}>
          <div class={["relative grid", WEEK_TRACKS]} style={{ height: `${GRID_HEIGHT}px` }}>
            <div class="relative">
              <For each={HOURS}>{(h) => <span class="absolute right-2 -translate-y-[7px] text-xs text-muted-foreground" style={{ top: `${(h - HOUR_FIRST) * ROW}px` }}>{String(h).padStart(2, "0")}:00</span>}</For>
              <Show when={cells().some((d) => sameDay(d, now()))}>
                <span class="absolute right-2 -translate-y-[7px] bg-card px-0.5 text-xs font-semibold text-primary" style={{ top: `${y(now())}px` }}>{formatTime(now().getTime())}</span>
              </Show>
            </div>
            <For each={cells()}>
              {(day) => (
                <div
                  class={["relative border-l border-rule", { "bg-weekend": isWeekend(day), "bg-primary/[.04]": sameDay(day, now()) }]}
                  data-testid="calendar-column"
                  data-date={isoDay(day)}
                  onDragOver={accept}
                  onDrop={(e) => dropped(e, timeAt(day, e.clientY - e.currentTarget.getBoundingClientRect().top))}
                >
                  <For each={HOURS}>{(h) => <i class="absolute right-0 left-0 h-px bg-rule" style={{ top: `${(h - HOUR_FIRST) * ROW}px` }} />}</For>
                  <Column day={day} />
                  <Show when={sameDay(day, now())}>
                    <div class="absolute right-0 left-0 z-[1] h-px bg-primary before:absolute before:-top-[3.5px] before:-left-1 before:h-2 before:w-2 before:rounded-full before:bg-primary" style={{ top: `${y(now())}px` }} data-testid="now-line" />
                  </Show>
                </div>
              )}
            </For>
          </div>
        </div>
        {/* A column's foot: the posts below the visible hours, one click from view. The row exists only while some column has them. */}
        <Show when={cells().some((d) => later(d).length > 0)}>
          <div class={["grid overflow-y-hidden border-t border-border", WEEK_TRACKS, GUTTER]} data-testid="calendar-later">
            <div />
            <For each={cells()}>
              {(d) => {
                const hidden = () => later(d)
                const count = () => hidden().reduce((n, s) => n + s.blocks.length, 0)

                return (
                  <div class="flex min-h-8 min-w-0 items-center justify-end border-l border-rule px-2 py-0.5">
                    <Show when={count() > 0}>
                      <button
                        class="inline-flex min-h-6 items-center rounded-full bg-accent px-2 text-xs font-medium whitespace-nowrap text-foreground hover:underline [@media(pointer:coarse)]:min-h-11"
                        type="button"
                        aria-label={`${count()} later ${count() === 1 ? "post" : "posts"} on ${formatWeekday(d)} ${formatDayMonth(d)}`}
                        onClick={() => scrollToY(Math.max(0, hidden()[0]!.top - ROW / 2), true)}
                      >
                        +{count()} later
                      </button>
                    </Show>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </div>
    )
  }

  /** On a phone the grid gives way to the days that have posts, in order. */
  const DayList = () => (
    <div class="space-y-3" data-testid="calendar-list">
      <For each={cells().filter((d) => on(d).length > 0)} fallback={<p class="text-sm text-muted-foreground">Nothing on these days.</p>}>
        {(day) => (
          <section class={[cardClass, "p-3"]}>
            <h2 class="mb-2 t-head">{dayLabel(day, now())}</h2>
            <div class="space-y-1">
              <For each={on(day)} keyed={byKey}>{(b) => <Event block={b()} />}</For>
            </div>
          </section>
        )}
      </For>
    </div>
  )

  // Functions: a node sits in one place only, and these are drawn in the header's title row on a phone and its controls otherwise.
  const prev = () => <Button variant="secondary" size="icon" class="text-base" type="button" aria-label="Previous" aria-keyshortcuts="ArrowLeft" title="Previous (←)" onClick={() => step(-1)}>‹</Button>
  const next = () => <Button variant="secondary" size="icon" class="text-base" type="button" aria-label="Next" aria-keyshortcuts="ArrowRight" title="Next (→)" onClick={() => step(1)}>›</Button>

  return (
    <div class={["flex flex-col", { "h-screen": !narrow() }]}>
      {/* A phone reads "‹ Mar 10 – 16 ›" with the view menu and the filter on the same row; Today moves into the view menu. */}
      <PageHeader inline title={title()} finding={facts()} before={narrow() ? prev() : undefined} after={narrow() ? next() : undefined}>
        <Show when={!narrow()}>
          {prev()}
          <Button variant="secondary" type="button" aria-keyshortcuts="T" title="Today (T)" onClick={today}>Today</Button>
          {next()}
          <Show when={view() === "week"}>
            <Button variant="secondary" type="button" title="Scroll to the current time" onClick={jumpToNow}><Icon name="clock" />Now</Button>
          </Show>
        </Show>
        <ViewSwitch current={view()} at={at()} onToday={narrow() ? today : undefined} />
        <CalendarFilterMenu channels={channels()} groups={groups()} value={filter()} onChange={setFilter} />
        <a class={buttonVariants({ variant: "outline", class: "max-md:hidden" })} href="/compose" aria-keyshortcuts="N" title="New post (N)"><Icon name="compose" />New post</a>
      </PageHeader>
      <NewPostButton />
      <PageBody class="flex min-h-0 flex-1 flex-col gap-3 fab-clear">
        <Show when={narrow()} fallback={<Show when={view() === "month"} fallback={<WeekGrid />}><MonthGrid /></Show>}>
          <DayList />
        </Show>
      </PageBody>
    </div>
  )
}

export const Calendar = () => (
  <PageLoading title="Calendar">
    <CalendarPage />
  </PageLoading>
)
