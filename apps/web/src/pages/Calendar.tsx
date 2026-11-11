import type { Publication } from "@j-post/domain/api"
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
import { placeInLanes } from "../lanes.ts"
import { readStored, writeStored } from "../storage.ts"
import { useNarrow } from "../viewport.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"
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
  claimed: "border-l-ochre bg-ochre-soft",
  publishing: "border-l-ochre bg-ochre-soft",
  processing: "border-l-ochre bg-ochre-soft",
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
const ROW = 50
const GRID_HEIGHT = HOURS.length * ROW
const SNAP_MS = 15 * 60_000

/** What a week block takes (time and marks, two lines of text, the state chip): posts closer than this share the column's width. */
const BLOCK_HEIGHT = 80

/** Posts side by side before the rest of a cluster collapse into "+N": a third lane would leave each block a sliver. */
const MAX_LANES = 2

/** The strip at a cluster's right edge that holds its "+N", in pixels. */
const MORE_WIDTH = 32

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
            class="inline-flex size-[22px] items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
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
  // On a phone the menu sits in its own 44px column beside the card, so it never covers the next card.
  // `kind` is where it is drawn: a month cell, a week column, or (neither) the phone's list.
  const Event = (props: { block: Block; compact?: boolean; kind?: "month" | "week" }) => (
    <div class={narrow() ? "grid grid-cols-[minmax(0,1fr)_44px] items-center" : "relative"} data-row>
      <div
        class={[
          "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 transition-opacity duration-150 ease-(--ease-out) rounded-lg border-l-[3px] px-1.5",
          props.kind === "week" ? "gap-y-px py-[3px]" : "py-1",
          { "min-h-16 content-center": narrow() },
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
        <span class={["t-meta inline-flex items-center gap-1", props.block.state === "failed" || props.block.state === "unconfirmed" ? "" : "text-muted-foreground"]}>
          {formatTime(props.block.dueAt)}
          <RepeatMark series={props.block.copies[0]?.series} />
        </span>
        {/* The first row stays one text line tall (-my-0.5 trims the 20px chip). A week block has its chip and marks on a row of its own: "Needs approval" does not fit beside the time in a 7-column week. Outside the phone list nothing wraps, since the block height is time-proportional. */}
        <Show when={props.kind !== "week"}>
          <span class={["-my-0.5 flex min-w-0 max-w-full items-center gap-x-1 justify-self-end", narrow() ? "flex-wrap justify-end gap-y-0.5" : "overflow-hidden"]}>
            <Show when={props.kind === "month"}>
              <span class="flex min-w-0 shrink-[3] items-center gap-1 overflow-hidden">
                <For each={props.block.visible} keyed={byId}>{(c) => <AccountMark network={c().network} size={16} />}</For>
              </span>
            </Show>
            <PostChip copies={props.block.visible} truncate={!narrow()} />
          </span>
        </Show>
        {/* On a phone's card the title shares its row with the post's 48px picture, when it has one. */}
        <div class={narrow() ? "col-span-2 flex items-start gap-2" : "contents"}>
          <a
            class={[
              "col-span-2 font-medium",
              narrow() ? "t-task line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere] [@media(pointer:coarse)]:min-h-11" : "text-[13px] leading-[17px]",
              props.kind === "week" ? "line-clamp-2 [overflow-wrap:anywhere]" : !narrow() && "truncate [@media(hover:none)]:pr-12",
            ]}
            href={`/posts/${props.block.postId}`}
            draggable={false}
          >
            {excerpt(props.block.text, narrow() ? 120 : props.kind === "week" ? (props.compact ? 60 : 90) : props.compact ? 40 : 60)}
          </a>
          <Show when={narrow()}><PostThumb media={props.block.copies[0]?.media} /></Show>
        </div>
        <Show when={props.kind === "week"}>
          <span class="col-span-2 flex items-center gap-1.5 pt-px">
            {/* Under 120px the chip's word does not fit: the block's 3px edge carries the status colour, a 12px icon the meaning, and one account mark stands for the accounts. */}
            <span class="flex min-w-0 @max-[119px]:hidden"><PostChip copies={props.block.visible} truncate /></span>
            <span class="hidden items-center gap-1 @max-[119px]:flex">
              <PostStatusIcon copies={props.block.visible} />
              <AccountMark network={props.block.visible[0]!.network} size={16} />
              <Show when={props.block.visible.length > 1}><span class="t-meta font-medium">+{props.block.visible.length - 1}</span></Show>
            </span>
            {/* Side by side with other posts a lane has no room for the marks: the chip keeps it, and the block's title names the accounts. */}
            <Show when={!props.compact}>
              <span class="flex shrink-0 items-center gap-1 @max-[119px]:hidden"><For each={props.block.visible} keyed={byId}>{(c) => <CopyMark publication={c()} />}</For></span>
            </Show>
          </span>
        </Show>
      </div>
      <PostActions
        copies={props.block.copies}
        dueAt={props.block.dueAt}
        superseded={superseded()}
        class={narrow() ? "justify-center" : "absolute right-0.5 bottom-0.5 z-10 rounded-full bg-card shadow-[0_0_0_1px_var(--color-border)]"}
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

  const WeekGrid = () => {
    const y = (date: Date) => (date.getHours() - HOUR_FIRST + date.getMinutes() / 60) * ROW
    // A post outside the drawn hours sits at the nearest edge; its own time says when it is.
    const blockY = (date: Date) => Math.min(Math.max(y(date), 0), GRID_HEIGHT - BLOCK_HEIGHT)

    const timeAt = (day: Date, offsetY: number) => {
      // Rows are drawn by local hour, so the slot is a local clock time, not elapsed time since midnight (which is an hour off on a day that changes clocks).
      const minutes = Math.round((HOUR_FIRST * 60 + Math.max(0, offsetY / ROW) * 60) / (SNAP_MS / 60_000)) * (SNAP_MS / 60_000)

      return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes).getTime()
    }

    const Column = (props: { day: Date }) => {
      const placed = createMemo(() => placeInLanes(on(props.day).map((b) => [b, blockY(new Date(b.dueAt))] as const), BLOCK_HEIGHT))

      const hidden = createMemo(() => {
        const clusters = new Map<number, { top: number; lanes: number; count: number }>()

        for (const p of placed()) {
          if (p.lane < MAX_LANES) continue
          const seen = clusters.get(p.cluster)
          clusters.set(p.cluster, { top: Math.min(seen?.top ?? Infinity, p.top), lanes: p.lanes, count: (seen?.count ?? 0) + 1 })
        }

        return [...clusters]
      })

      // A cluster with more lanes than fit keeps the first lanes and gives the rest a "+N" strip at its right edge.
      const place = (lane: number, lanes: number) => {
        const slots = Math.min(lanes, MAX_LANES)
        const room = lanes > MAX_LANES ? `(100% - ${MORE_WIDTH}px)` : "100%"

        return { left: `calc(${room} * ${lane / slots} + 4px)`, width: `calc(${room} / ${slots} - 6px)` }
      }

      return (
        <>
          <For each={placed().filter((p) => p.lane < MAX_LANES)} keyed={(p) => p.item.key}>
            {(p) => (
              // A container, so a block narrower than 120px can drop its status word without measuring anything in script.
              <div class="absolute z-[2] min-w-0 @container" style={{ top: `${p().top}px`, ...place(p().lane, p().lanes) }}>
                <div class="rounded-lg shadow-[0_0_0_1px_var(--color-border)]">
                  <Event block={p().item} compact={p().lanes > 1} kind="week" />
                </div>
              </div>
            )}
          </For>
          <For each={hidden()} keyed={([cluster]) => cluster}>
            {(entry) => (
              <a
                class="absolute z-[2] flex h-6 items-center justify-center rounded-lg bg-accent text-xs font-medium text-primary hover:underline"
                style={{ top: `${entry()[1].top}px`, left: `calc(100% - ${MORE_WIDTH - 2}px)`, width: `${MORE_WIDTH - 6}px` }}
                href="/agenda"
                title="Open the Agenda for the rest"
                data-testid="calendar-lane-more"
              >
                +{entry()[1].count}
              </a>
            )}
          </For>
        </>
      )
    }

    return (
      <div class="flex flex-1 flex-col overflow-hidden rounded-card border border-border bg-card" data-testid="calendar-week">
        {/* Same tracks and the same scrollbar gutter as the body below, so each header sits over its column. */}
        <div class={["grid overflow-y-hidden border-b border-border", WEEK_TRACKS, GUTTER]}>
          <div />
          <For each={cells()}>
            {(d) => (
              <div class="flex min-w-0 items-baseline gap-1.5 border-l border-rule px-2 pt-2.5 pb-2 whitespace-nowrap xl:gap-2 xl:px-3" data-row data-testid="calendar-week-day">
                <span class="text-xs text-muted-foreground">{formatWeekday(d)}</span>
                <span class={`font-display text-lg font-semibold ${sameDay(d, now()) ? "text-primary" : ""}`}>{d.getDate()}</span>
                <span class="ml-auto flex items-center gap-1.5 self-center">
                  <Show when={on(d).length}>{(n) => <span class="hidden text-xs text-muted-foreground xl:inline">{n()} {n() === 1 ? "post" : "posts"}</span>}</Show>
                  <AddOnDay day={d} />
                </span>
              </div>
            )}
          </For>
        </div>
        {/* Padding on the scroller, not the grid, so the first hour label (drawn 7px above its line) is not clipped and block positions stay exact. */}
        <div class={["overflow-y-auto pt-2.5", GUTTER]}>
          <div class={["relative grid", WEEK_TRACKS]} style={{ height: `${GRID_HEIGHT}px` }}>
            <div class="relative">
              <For each={HOURS}>{(h) => <span class="absolute right-2 -translate-y-[7px] text-[11px] text-muted-foreground" style={{ top: `${(h - HOUR_FIRST) * ROW}px` }}>{String(h).padStart(2, "0")}:00</span>}</For>
              <Show when={cells().some((d) => sameDay(d, now()))}>
                <span class="absolute right-2 -translate-y-[7px] bg-card px-0.5 text-[11px] font-semibold text-primary" style={{ top: `${y(now())}px` }}>{formatTime(now().getTime())}</span>
              </Show>
            </div>
            <For each={cells()}>
              {(day) => (
                <div
                  class={["relative border-l border-rule", { "bg-weekend": isWeekend(day) }]}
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
        </Show>
        <ViewSwitch current={view()} at={at()} onToday={narrow() ? today : undefined} />
        <CalendarFilterMenu channels={channels()} groups={groups()} value={filter()} onChange={setFilter} />
        <a class={buttonVariants({ class: "max-md:hidden" })} href="/compose" aria-keyshortcuts="N" title="New post (N)"><Icon name="compose" />New post</a>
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
