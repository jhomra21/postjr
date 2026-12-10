import type { Publication } from "@postjr/domain/api"
import { useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { api, getChannels, getGroups, getPublicationsBetween, messageWithProblems } from "../api.ts"
import { copyOf } from "../copyPost.ts"
import { DeletePostDialog, isDeleted, isLive, isMarkable } from "../components/DeletePost.tsx"
import { type CalendarFilter, CalendarFilterMenu, loadFilter, matches, saveFilter, withinAccounts } from "../components/CalendarFilter.tsx"
import { Icon } from "../components/Icons.tsx"
import { AccountSet, Avatar } from "../components/Account.tsx"
import { type Fact, Facts } from "../components/Facts.tsx"
import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { ViewSwitch } from "../components/ViewSwitch.tsx"
import { withViewTransition } from "../motion.ts"
import { PostActions } from "../components/PostActions.tsx"
import { PostAgain } from "../components/PostAgain.tsx"
import { PostThumb } from "../components/PostThumb.tsx"
import { useAccountOf } from "../components/PublicationItem.tsx"
import { PartCount } from "../components/PartCount.tsx"
import { RepeatMark } from "../components/RepeatMark.tsx"
import { inReview, PostChip } from "../components/ReviewBadge.tsx"
import { type CopyGroup, groupCopies } from "../copies.ts"
import { addDays, calendarAnchor, calendarCells, calendarView, dayLabel, formatDayHeading, isInFlight, isoDay, isScheduled, formatDayMonth, formatDayRange, formatDayRangeShort, formatMonth, formatMonthShort, formatTime, formatWeekday, isoWeek, isWeekend, sameDay, startOfDay, type ShownState, worstState, zoneLabel, zoneName } from "../format.ts"
import { usePageKeys } from "../keys.ts"
import { readStored, writeStored } from "../storage.ts"
import { useNarrow, useWide } from "../viewport.ts"
import { useMinute } from "../clock.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover.tsx"
import { Skeleton } from "../ui/skeleton.tsx"
import { toast } from "../ui/toast.tsx"

/** A post's copies that go out together, as one block on the calendar. */
interface Block extends CopyGroup {
  /** The copies the filter lets through: what the block draws. Its menu and drag still act on all `copies`. */
  readonly visible: ReadonlyArray<Publication>
  readonly state: ShownState
  /**
   * What a pick-up does: "move" reschedules copies that are all waiting; "again" posts a copy of one with none waiting; "trash" (waiting copies
   * mixed with done ones) can only be dropped on the trash, and a day refuses it with `why`; null is not draggable, and `why` says so. A post
   * that is publishing is never picked up, so the trash never has to refuse one.
   */
  readonly drag: "move" | "again" | "trash" | null
  readonly why?: string
}

const dragOf = (copies: ReadonlyArray<Publication>): Pick<Block, "drag" | "why"> => {
  if (copies.some((c) => c.betweenParts)) return { drag: null, why: "Another part of this thread is still waiting, it can't be moved" }

  if (copies.some((c) => isInFlight(c.state))) return { drag: null, why: "Publishing now, it can't be moved" }

  if (copies.every(isScheduled)) return { drag: "move" }

  if (copies.some(isScheduled)) return { drag: "trash", why: "Move the scheduled copies from Move to… in its menu" }

  return { drag: "again" }
}

const toBlocks = (publications: ReadonlyArray<Publication>) =>
  groupCopies(publications).map((group): Block => ({
    ...group,
    visible: group.copies,
    state: worstState(group.copies),
    ...dragOf(group.copies),
  }))

/** A block across moves: the post and the accounts it goes to. Its `key` holds its time, so a move gives it a new one. */
const moveKey = (b: Pick<Block, "postId" | "copies">) => `${b.postId}:${b.copies.map((c) => c.channelId).toSorted().join(",")}`

/** The day's date at another instant's clock time: adding elapsed milliseconds would land an hour off on a day that changes clocks. */
const sameClock = (day: Date, ms: number) => {
  const at = new Date(ms)

  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), at.getHours(), at.getMinutes(), at.getSeconds(), at.getMilliseconds()).getTime()
}

/** Where a dragged post would land: Month's line says it in a label, Week's outline draws it. "passed" when that time is behind now. */
const DropTime = (props: { at: number }) => (
  <span class={["t-meta shrink-0 font-medium", props.at <= Date.now() ? "text-muted-foreground" : "text-primary-hover"]}>
    {formatTime(props.at)}
    {props.at <= Date.now() ? " passed" : ""}
  </span>
)

/**
 * A day cell's ground as one opaque colour: the frame's card colour or the weekend's, then today's tint and the drop target's mixed in.
 * The cell paints it and hands it down as --day-ground, so a card with no fill of its own still hides the hour lines under it.
 */
const dayGround = (kind: "month" | "week", day: { weekend: boolean; today: boolean; over: boolean }) => {
  const tint = kind === "month" ? { today: 5, over: 50 } : { today: 4, over: 100 }
  const base = day.weekend ? "var(--color-weekend)" : "var(--color-card)"
  const today = day.today ? `color-mix(in srgb, var(--color-primary) ${tint.today}%, ${base})` : base

  return day.over ? `color-mix(in srgb, var(--color-sea-soft) ${tint.over}%, ${today})` : today
}

const FILL: Record<ShownState, string> = {
  scheduled: "bg-white",
  claimed: "bg-sea-soft",
  publishing: "bg-sea-soft",
  processing: "bg-sea-soft",
  // Done reads as past: the day's own ground and muted words, where Scheduled is a white card. Never transparent: the hour lines would run through it.
  published: "bg-(--day-ground)",
  failed: "bg-rust-soft text-rust-ink",
  unconfirmed: "bg-rust-soft text-rust-ink",
  cancelled: "bg-(--day-ground) text-muted-foreground",
  deleted: "bg-(--day-ground) text-muted-foreground",
  deleting: "bg-(--day-ground) text-muted-foreground",
  replaced: "bg-(--day-ground) text-muted-foreground",
}

/** A block waiting on a reviewer is a plain white card, not a hue: it will not go out until a reviewer approves, and rust is only for failures. */
const fill = (block: Block) => (inReview(block.copies) ? "bg-white" : FILL[block.state])

/** The hours a week with no posts draws, and the fewest a fitted week draws (so one post is not a sliver). */
const DEFAULT_HOURS = { first: 6, last: 22 }
const MIN_HOURS = 8

/**
 * Pixels per hour in the week view: the grid stretches or squeezes between these to fill the room, so a fitted week needs no scrolling.
 * At 52 a working day (07:00 to a 17:00 card's end) fits a 1440×900 window; posts closer than a card's smallest height share a stack instead.
 */
const ROW = 64
const ROW_MIN = 52
const ROW_MAX = 80
const SNAP_MS = 15 * 60_000

/**
 * What a week card takes, anchored at its start time, by the room before the next stack: `compact` is the time and state, the logos and one
 * line of title; `short` adds a second title line; `full` also puts the handle under the logos (112px with a one-line handle; the room asked
 * for is 130 so a handle that wraps in a 158px column, which is never cut, still fits). A post closer than the smallest to the card
 * before it joins that card's stack: side by side when it starts within SIDE_MS, else in its overflow lane.
 */
const CARD_HEIGHT = { compact: 72, short: 92, full: 130 } as const

type CardSize = keyof typeof CARD_HEIGHT

/** The literal classes let Tailwind see them. */
const TITLE_CLAMP: Record<CardSize, string> = { compact: "line-clamp-1", short: "line-clamp-2", full: "line-clamp-2" }

/** The gap kept between a card and the stack below it. */
const CARD_GAP = 4

/** Posts starting within this of the stack's first post sit beside it, at most SIDE_MAX cards across a column, each at least SIDE_MIN_WIDTH (px) wide. */
const SIDE_MS = 30 * 60_000
const SIDE_MAX = 2
const SIDE_MIN_WIDTH = 120

/** The gap between cards side by side, and what a column keeps free at its two edges (`left-1 right-1`). */
const SIDE_GAP = 4
const COLUMN_INSET = 8

/** The hour gutter's width: the first track of WEEK_TRACKS. */
const GUTTER_WIDTH = 56

/** How many cards of at least SIDE_MIN_WIDTH sit across a column of this width (px): at least one, at most SIDE_MAX. */
const cardsAcross = (columnWidth: number) => Math.min(SIDE_MAX, Math.max(1, Math.floor((columnWidth - COLUMN_INSET + SIDE_GAP) / (SIDE_MIN_WIDTH + SIDE_GAP))))

/** An hour label closer than this (px) to the "now" label is hidden: both are 14px tall. */
const NOW_CLEAR = 14

/** The week scroller's top padding, which the first hour label (drawn 7px above its line) needs. */
const GRID_TOP = 10

/** The drawn hours of a week (`first` is the first hour, `hours` how many) and the pixels one hour takes. */
interface Scale {
  readonly first: number
  readonly hours: number
  readonly row: number
}

const clock = (ms: number) => new Date(ms).getHours() + new Date(ms).getMinutes() / 60

const LANE = 24

/** A card beside another is about 70px wide, and a review state's full words do not fit beside the time: the state wraps under it. */
const WRAPPED_STATE = 24

const isFailing = (b: Block) => b.state === "failed" || b.state === "unconfirmed"
const isGoingOut = (b: Block) => isInFlight(b.state)
const isAwaiting = (b: Block) => !isFailing(b) && !isGoingOut(b) && inReview(b.visible)

/** The posts a fold must not hide first: failed, then going out, then waiting on a reviewer, then the rest. */
const urgency = (b: Block) => (isFailing(b) ? 0 : isGoingOut(b) ? 1 : isAwaiting(b) ? 2 : 3)

/** The smallest a card of this block is drawn: its review state wraps. */
const minHeight = (b: Block) => CARD_HEIGHT.compact + (inReview(b.visible) ? WRAPPED_STATE : 0)

/** From the hour before the earliest post to the latest one plus its smallest card, at least MIN_HOURS long; a week with no posts keeps the default. `clocks` are hours, `heights` the pixels each takes after it. */
const hourRange = (clocks: ReadonlyArray<number>, heights: ReadonlyArray<number>) => {
  if (clocks.length === 0) return DEFAULT_HOURS
  const first = Math.max(0, Math.floor(Math.min(...clocks)) - 1)
  // The tightest row height, so the last card is whole at the end of the grid however the grid is fitted.
  const last = Math.min(24, Math.ceil(Math.max(...clocks.map((c, i) => c + heights[i]! / ROW_MIN))))
  const span = Math.max(MIN_HOURS, last - first)
  const end = Math.min(24, first + span)

  return { first: end - span, last: end }
}

const gridY = (date: Date, s: Scale) => (date.getHours() - s.first + date.getMinutes() / 60) * s.row

/** A post outside the drawn hours sits at the nearest edge; its own time says when it is. */
const blockY = (b: Block, s: Scale) => Math.min(Math.max(gridY(new Date(b.dueAt), s), 0), s.hours * s.row - minHeight(b))

/** How many cards a stack draws: the lead and the posts within SIDE_MS of it, at most `across`. The lead is the stack's first post. */
const cardsShown = (blocks: ReadonlyArray<Block>, across: number) => Math.min(across, blocks.filter((b) => Math.abs(b.dueAt - blocks[0]!.dueAt) <= SIDE_MS).length)

/** What the first `shown` cards add for a wrapped state. */
const wrapOf = (blocks: ReadonlyArray<Block>, shown: number) => (shown > 1 || blocks.slice(0, shown).some((b) => inReview(b.visible)) ? WRAPPED_STATE : 0)

/** A stack that folds draws its most urgent post as the card, with the posts beside it by time; a stack that does not fold keeps time order. */
const stackOrder = (blocks: ReadonlyArray<Block>, across: number) => {
  if (blocks.length <= cardsShown(blocks, across)) return blocks

  const lead = blocks.reduce((a, b) => (urgency(b) < urgency(a) ? b : a))
  const beside = blocks.filter((b) => b !== lead && Math.abs(b.dueAt - lead.dueAt) <= SIDE_MS)

  return [lead, ...beside, ...blocks.filter((b) => b !== lead && !beside.includes(b))]
}

/** One stack per stretch of the day: the lead post and any that start within SIDE_MS of it (up to SIDE_MAX) are cards side by side, and the posts under them wait in the overflow lane. `size` is what the room before the next stack allows. */
const stackBlocks = (day: ReadonlyArray<Block>, s: Scale, across: number) => {
  const out: Array<{ top: number; blocks: Array<Block> }> = []

  for (const b of day.toSorted((a, c) => a.dueAt - c.dueAt)) {
    const top = blockY(b, s)
    const last = out.at(-1)
    const shown = last ? cardsShown(last.blocks, across) : 0
    // What the stack already takes: its smallest card, the wrapped state, and the lane once it holds more than it shows.
    const taken = last ? CARD_HEIGHT.compact + wrapOf(last.blocks, shown) + (last.blocks.length > shown ? LANE : 0) : 0

    if (last && top < last.top + taken + CARD_GAP) last.blocks.push(b)
    else out.push({ top, blocks: [b] })
  }

  return out.map((raw, i) => {
    const blocks = stackOrder(raw.blocks, across)
    const shown = cardsShown(blocks, across)
    const wrap = wrapOf(blocks, shown)
    const room = (out[i + 1]?.top ?? s.hours * s.row) - raw.top - CARD_GAP - wrap - (blocks.length > shown ? LANE : 0)
    const size: CardSize = room >= CARD_HEIGHT.full ? "full" : room >= CARD_HEIGHT.short ? "short" : "compact"

    return { top: raw.top, blocks, shown, size, min: CARD_HEIGHT.compact + wrap, height: CARD_HEIGHT[size] + wrap }
  })
}

/** `minmax(0, 1fr)`: a plain `1fr` lets a header's content widen its column, so the header drifts from the body. */
const WEEK_TRACKS = "grid-cols-[56px_repeat(7,minmax(0,1fr))]"
const GUTTER = "[scrollbar-gutter:stable]"

/** Month cells, in pixels: what a cell spends on its padding and day-number row, and what each post takes with its gap. */
const MONTH_CELL_CHROME = 34
const MONTH_EVENT = 45

const DRAG_HINT_KEY = "j-post.drag-hint-seen"

/** The event's data when the block being dragged is one of ours. */
const DRAG_TYPE = "application/x-postjr-block"

/**
 * List keys. A refetch answers new objects; keyed on them, every block would be
 * rebuilt on each live update, and a rebuild under a drag in progress cancels
 * the drag.
 */
const byKey = (b: Block) => b.key

/** The last resolved range, kept only in memory and scoped to its workspace's stable channel ids. */
let lastCalendarRead: { readonly channelIds: string; readonly publications: ReadonlyArray<Publication> } | undefined

/**
 * The answer of an async read as a plain signal: undefined until it arrives, then the last answer while a later read (the next month) is in
 * flight. An effect waits for its data without suspending, so the grid draws from the address alone and only the posts wait.
 */
const useSettled = <T,>(read: () => T, initial?: Awaited<T>) => {
  const [value, setValue] = createSignal<Awaited<T>>()

  if (initial !== undefined) setValue(() => initial)

  // The read runs in a memo, which starts it once per change of its inputs. Called with an argument-free arrow: a memo passes its last value, which would make a second cache key.
  const answered = createMemo(read)
  createEffect(answered, (answer) => {
    if (answer === undefined) return

    // SAFETY: `undefined` is the pending state; a defined answer is settled, and the typings keep the promise type.
    setValue(() => answer as Awaited<T>)
  })

  return value
}

/** A post-shaped placeholder inside a day cell or column while the posts load. */
const CellSkeleton = (props: { class?: string; style?: Record<string, string> }) => <Skeleton class={["rounded-field opacity-60", props.class]} style={props.style} data-testid="calendar-skeleton" />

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

/** A post's words, as a link, clamped to three lines; when that cuts them, "Show full post" opens the rest in place, and "Show less" folds it back. */
const ExpandableText = (props: { text: string; href: string }) => {
  const [open, setOpen] = createSignal(false)
  const [cut, setCut] = createSignal(false)

  const observe = (el: HTMLElement) => {
    // Resizes only: the popover is a fixed width, so this fires once it is laid out.
    const observer = new ResizeObserver(() => setCut(open() || el.scrollHeight > el.clientHeight + 1))
    observer.observe(el)
    onCleanup(() => observer.disconnect())
  }

  return (
    <>
      <a class={["t-task rounded [overflow-wrap:anywhere]", open() ? "block" : "line-clamp-3"]} href={props.href} ref={observe}>{props.text}</a>
      <Show when={cut()}>
        <button
          class="t-meta -mx-1 inline-flex min-h-6 items-center rounded-field px-1 font-medium text-primary-hover hover:underline [@media(pointer:coarse)]:min-h-11"
          type="button"
          aria-expanded={open() ? "true" : "false"}
          onClick={() => setOpen(!open())}
        >
          {open() ? "Show less" : "Show full post"}
        </button>
      </Show>
    </>
  )
}

const CalendarPage = () => {
  const params = useParams<{ view?: string }>()
  const view = () => calendarView(params.view)
  // The day shown is in the address, so a reload, a link and Back keep the month or week; no `at` is today.
  const [search, setSearch] = useSearchParams<{ at?: string }>()
  const anchor = createMemo(() => calendarAnchor(search.at))
  const setAnchor = (to: Date) => setSearch({ at: isoDay(to) })
  const at = () => (search.at ? `?at=${search.at}` : "")
  const cells = createMemo(() => calendarCells(view(), anchor()))
  const from = () => cells()[0]!.getTime()
  const to = () => addDays(cells().at(-1)!, 1).getTime()
  const publications = useSettled(() => getPublicationsBetween(from(), to()), lastCalendarRead?.publications)
  const channels = useSettled(() => getChannels())
  const accountOf = useAccountOf()
  const groups = useSettled(() => getGroups())
  // Reuse the last range while the next one loads, but only after the account list confirms it belongs to this workspace.
  const channelIds = () => channels()?.map((channel) => channel.id).toSorted().join(",")

  const ready = () => {
    const ids = channelIds()
    const previous = lastCalendarRead

    return ids !== undefined && publications() !== undefined && (previous === undefined || previous.publications !== publications() || previous.channelIds === ids)
  }

  createEffect(
    () => ({ ids: channelIds(), current: publications() }),
    ({ ids, current }) => {
      if (ready() && ids !== undefined && current !== undefined) lastCalendarRead = { channelIds: ids, publications: current }
    },
  )
  const [chosen, setChosen] = createSignal(loadFilter())
  const filter = createMemo(() => withinAccounts(chosen(), channels() ?? []))

  const setFilter = (next: CalendarFilter) => {
    setChosen(next)
    saveFilter(next)
  }

  // Where each moved block shows until the server has it there, by `moveKey`: a block's own key holds its time, so it changes with every move.
  // The latest drop wins; `sending` holds the blocks with a request in flight, one per block, so answers cannot land out of order.
  const [moves, setMoves] = createSignal<ReadonlyMap<string, number>>(new Map())
  const [sending, setSending] = createSignal<ReadonlySet<string>>(new Set())
  const target = new Map<string, number>()
  const inFlight = new Set<string>()
  const [dragging, setDragging] = createSignal<string | null>(null)
  // The day under the pointer during a drag: the one cell or column that is tinted.
  const [over, setOver] = createSignal<string | null>(null)
  // Where the dragged post would land in that day; null on its own slot. Month draws a line there, Week a dashed outline.
  const [marker, setMarker] = createSignal<{ day: string; at: number } | null>(null)
  // The trash that shows while a post is dragged: whether the pointer is on it, and the live post whose delete dialog is open.
  const [overTrash, setOverTrash] = createSignal(false)
  const [trashing, setTrashing] = createSignal<Block | null>(null)
  // A done post dropped on a day: the Post again dialog asks what to do with it.
  const [again, setAgain] = createSignal<{ copies: ReadonlyArray<Publication>; dueAt: number } | null>(null)
  const narrow = useNarrow()
  const wide = useWide()
  // The clock the now line and "today" use: it moves each minute while the page is open.
  const now = useMinute()

  const all = createMemo(() => (ready() ? toBlocks(publications()!) : []))
  // A move is drawn where it was last dropped until no request for it is in flight and the posts read back show it there (or show it gone).
  // Only waiting blocks count: the copy a move cancels stays behind, at the old time, as history.
  const waiting = (id: string) => all().filter((b) => b.drag === "move" && moveKey(b) === id)

  createEffect(
    () => [...moves()].flatMap(([id, at]) => (!sending().has(id) && (waiting(id).length === 0 || waiting(id).some((b) => b.dueAt === at)) ? [id] : [])),
    (done) => {
      if (done.length > 0) setMoves((m) => new Map([...m].filter(([id]) => !done.includes(id))))
    },
  )

  const blocks = createMemo(() => {
    const moved = moves()
    const shown = filter()

    return all()
      .flatMap((b): Array<Block> => {
        const visible = b.copies.filter((c) => matches(shown, c))

        return visible.length === 0 ? [] : [{ ...b, visible, state: worstState(visible), dueAt: (b.drag === "move" && moved.get(moveKey(b))) || b.dueAt }]
      })
      .sort((a, b) => a.dueAt - b.dueAt)
  })

  // The first draggable block this browser shows says that it can be dragged; a phone's day list has no drag.
  createEffect(
    () => !narrow() && blocks().some((b) => b.drag === "move"),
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
    const count = (states: ReadonlyArray<ShownState>) => shown.filter((b) => states.includes(b.state)).length
    const failed = count(["failed", "unconfirmed"])
    const reviewing = shown.filter((b) => inReview(b.visible)).length

    // The states that need a person are strong; published and publishing are folded into the post count.
    const states: ReadonlyArray<Fact> = [
      ...(failed > 0 ? [{ value: failed, label: "failed", href: "/agenda#attention", tone: "bad" as const }] : []),
      ...(reviewing > 0 ? [{ value: reviewing, label: "awaiting approval", tone: "strong" as const }] : []),
    ]

    // The line keeps its height while the posts load, so the grid under it does not move when the count appears.
    if (!ready()) return <span class="invisible">0 posts</span>
    const posts: Fact = { value: shown.length, label: `${shown.length === 1 ? "post" : "posts"}${narrow() ? "" : ` this ${view()}`}` }

    // A phone gets two intentional lines: the count, then the states.
    return narrow() ? (
      <div class="flex flex-col gap-0.5">
        <Facts facts={[posts]} zone />
        <Show when={states.length > 0}><Facts facts={states} /></Show>
      </div>
    ) : (
      <Facts facts={[posts, ...states]} zone={view() === "month"} />
    )
  }

  const title = () => (view() === "month" ? (narrow() ? formatMonthShort : formatMonth)(anchor()) : (narrow() ? formatDayRangeShort : formatDayRange)(cells()[0]!, cells()[6]!))

  const step = (by: number) => setAnchor(view() === "month" ? new Date(anchor().getFullYear(), anchor().getMonth() + by, 1) : addDays(anchor(), 7 * by))
  // A phone's week shows the one day picked in its strip, or every day with posts when none is; a day outside the shown week is no pick.
  const [picked, setPicked] = createSignal<string>()
  // Where a phone's month list scrolls once the month containing it is shown.
  const [scrollTarget, setScrollTarget] = createSignal<Date>()

  /** Today's period in the current view: the week with today picked, or the month scrolled to today. The one path for the button, the T key and the phone's view menu. */
  const today = () => {
    const day = startOfDay(Date.now())
    setSearch({ at: undefined })
    setPicked(view() === "week" ? isoDay(day) : undefined)
    setScrollTarget(narrow() && view() === "month" ? day : undefined)
    setFlash((n) => n + 1)
  }

  // Today keeps the view and says where today is: its cell or column (`data-today`) gives one short ring once the period is drawn.
  // Web Animations, not a class: a second press restarts it, and it removes itself when done.
  const [flash, setFlash] = createSignal(0)
  createEffect(flash, (n) => {
    if (n === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return
    document.querySelector("[data-today]")?.animate(
      [{ boxShadow: "inset 0 0 0 2px var(--color-primary)" }, { boxShadow: "inset 0 0 0 2px transparent" }],
      { duration: 900, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    )
  })

  const navigate = useNavigate()

  usePageKeys({
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    t: today,
    m: () => void withViewTransition(() => navigate(`/calendar${at()}`)),
    w: () => void withViewTransition(() => navigate(`/calendar/week${at()}`)),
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
            class={buttonVariants({ variant: "ghost", size: "icon-sm", class: "size-[22px] text-muted-foreground hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:size-11" })}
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

    const id = block && moveKey(block)

    if (!block?.drag || block.drag === "trash" || !id || dueAt === (moves().get(id) ?? block.dueAt)) return

    if (block.drag === "again") return setAgain({ copies: block.copies, dueAt })

    if (dueAt <= Date.now()) return refused("That time has already passed. Drop the post on a later time.")
    // Signal writes show on the next flush, so the request loop reads plain copies: `target` and `inFlight` decide, the signals draw.
    target.set(id, dueAt)
    setMoves((m) => new Map(m).set(id, dueAt))

    // A drop while an earlier move of the block is still on its way only changes the target: the request in flight sends it when it is done.
    if (inFlight.has(id)) return
    inFlight.add(id)
    setSending((s) => new Set(s).add(id))

    try {
      for (let sent: number | undefined; target.get(id) !== sent; ) {
        sent = target.get(id)!
        await api.schedule(block.postId, block.copies.map((c) => c.channelId), sent)
      }
    } catch (e) {
      setMoves((m) => new Map([...m].filter(([other]) => other !== id)))
      // A 422 names the channel's problem under problems; the message alone only says that some channel has one.
      refused(messageWithProblems(e))
    } finally {
      target.delete(id)
      inFlight.delete(id)
      setSending((s) => new Set([...s].filter((other) => other !== id)))
    }
  }

  const dragged = () => all().find((b) => b.key === dragging())

  // The browser's own drag image is blank in some webviews and Windows setups, and is taken after the card dims. The native image is made invisible and a copy of the card follows the pointer instead, moved by the document's dragover events (transform only).
  let ghost: HTMLElement | undefined
  let stopFollowing: (() => void) | undefined
  let blank: HTMLImageElement | undefined

  const blankImage = () => {
    if (!blank) {
      blank = new Image(1, 1)
      blank.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
    }

    return blank
  }

  const endDrag = () => {
    stopFollowing?.()
    stopFollowing = undefined
    ghost?.remove()
    ghost = undefined
    setDragging(null)
    setOver(null)
    setMarker(null)
    setOverTrash(false)
  }

  const dragStart = (e: DragEvent, block: Block) => {
    // A link inside the card is draggable by itself; a card that cannot move must not turn into a dragged address.
    if (!block.drag || !(e.currentTarget instanceof HTMLElement)) return e.preventDefault()
    const card = e.currentTarget
    const box = card.getBoundingClientRect()
    // SAFETY: cloneNode of an element is an element.
    const copy = card.cloneNode(true) as HTMLElement
    const grabX = e.clientX - box.left
    const grabY = e.clientY - box.top

    const place = (x: number, y: number) => {
      copy.style.transform = `translate3d(${x - grabX}px,${y - grabY}px,0) rotate(1.5deg) scale(1.02)`
    }

    copy.style.cssText = `position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;will-change:transform;width:${box.width}px;opacity:.92;background:var(--color-card);box-shadow:0 8px 24px rgba(31,42,55,.28);`
    place(e.clientX, e.clientY)

    for (const el of [copy, ...copy.querySelectorAll("[data-testid]")]) el.removeAttribute("data-testid")
    copy.dataset.testid = "drag-ghost-card"
    document.body.append(copy)
    ghost = copy

    // Some browsers report 0,0 on the last events of a drag; those are not the pointer.
    const follow = (ev: DragEvent) => {
      if (ev.clientX || ev.clientY) place(ev.clientX, ev.clientY)
    }

    document.addEventListener("dragover", follow, true)
    stopFollowing = () => document.removeEventListener("dragover", follow, true)
    e.dataTransfer?.setDragImage(blankImage(), 0, 0)
    e.dataTransfer?.setData(DRAG_TYPE, block.key)

    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"
    setDragging(block.key)
  }

  // A cell must accept the drag as soon as it is entered, children included: left uncancelled, the browser aims the drag at the page and stops sending dragover to the cell.
  const enter = (e: DragEvent) => {
    if (dragging() !== null) e.preventDefault()
  }

  /** Over a day at `at`: tints it and marks the spot, unless the day is before today, where the pointer says "not allowed" and a drop does nothing. */
  const accept = (e: DragEvent, day: Date, at: number) => {
    const block = dragged()

    if (!block) return

    // A day is refused for a block that can only go to the trash, and for a day that has passed.
    if (block.drag === "trash" || day.getTime() < startOfDay(Date.now()).getTime()) {
      if (e.dataTransfer) e.dataTransfer.dropEffect = "none"
      setOver(null)
      setMarker(null)

      return
    }

    e.preventDefault()

    if (e.dataTransfer) e.dataTransfer.dropEffect = "move"
    setOver(isoDay(day))
    const own = at === block.dueAt

    if (own) setMarker(null)
    else if (marker()?.day !== isoDay(day) || marker()?.at !== at) setMarker({ day: isoDay(day), at })
  }

  // dragleave also fires for the children a cell holds; a leave that stays inside the cell is not a leave.
  const leave = (e: DragEvent, day: Date) => {
    if (!(e.relatedTarget instanceof Node && e.currentTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) && over() === isoDay(day)) {
      setOver(null)
      setMarker(null)
    }
  }

  // Over the trash no day is tinted and no insertion marker shows.
  const overTheTrash = (e: DragEvent) => {
    if (dragging() === null) return
    e.preventDefault()

    if (e.dataTransfer) e.dataTransfer.dropEffect = "move"
    setOver(null)
    setMarker(null)
    setOverTrash(true)
  }

  const leaveTrash = (e: DragEvent) => {
    if (!(e.relatedTarget instanceof Node && e.currentTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOverTrash(false)
  }

  const droppedOnTrash = (e: DragEvent) => {
    e.preventDefault()
    const key = e.dataTransfer?.getData(DRAG_TYPE) || dragging()
    endDrag()

    if (key) void throwAway(key)
  }

  const dropped = (e: DragEvent, dueAt: number) => {
    e.preventDefault()
    const key = e.dataTransfer?.getData(DRAG_TYPE) || dragging()
    endDrag()

    if (key) void drop(key, dueAt)
  }

  /** What a drop on the trash does to a block, in the words the trash shows while the block is over it. */
  const trashPlan = (block: Block) => {
    if (isDeleted(block.copies)) return { kind: "remove", label: "Remove from PostJr" } as const

    if (block.copies.some((c) => isLive(c) || isMarkable(c))) return { kind: "ask", label: "Delete…" } as const

    return { kind: "delete", label: "Delete post" } as const
  }

  const trashLabel = () => {
    const block = dragged()

    return overTrash() && block ? trashPlan(block).label : "Drop to delete"
  }

  const failedToDelete = (description: string) => void toast({ title: "Could not delete the post", description })

  /** Deletes a post that nothing keeps on a network. Undo makes a new post from what was read before: scheduled again when it still can be, else a draft. */
  const deleteWithUndo = async (block: Block) => {
    try {
      const saved = await api.post(block.postId)
      const [result] = (await api.deletePosts([block.postId])).results

      if (result?.status === "refused") return failedToDelete(result.message ?? "Refused.")
      const reschedule = block.copies.every(isScheduled) && block.dueAt > Date.now()

      toast({
        title: "Post deleted",
        action: {
          label: "Undo",
          onClick: () => void copyOf(saved, reschedule ? { channelIds: block.copies.map((c) => c.channelId), dueAt: block.dueAt } : {}).catch((e) => failedToDelete(messageWithProblems(e))),
        },
      })
    } catch (e) {
      failedToDelete(messageWithProblems(e))
    }
  }

  const throwAway = async (key: string) => {
    const block = all().find((b) => b.key === key)

    if (!block) return
    const plan = trashPlan(block)

    if (plan.kind === "ask") return setTrashing(block)

    if (plan.kind === "delete") return deleteWithUndo(block)

    try {
      await api.deletePost(block.postId)
      toast({ title: "Removed from PostJr" })
    } catch (e) {
      failedToDelete(messageWithProblems(e))
    }
  }

  // The wrapper is not draggable: the menu and its dialog sit beside the block, so a text field in the dialog is not inside a drag source.
  // On a phone the menu sits inside the card's top-right corner: its first row (time, status, accounts) is 32px tall and stops short of it, so it covers nothing.
  // `kind` is where it is drawn: a month cell, a week column, or (neither) the phone's list.
  const Event = (props: { block: Block; compact?: boolean; kind?: "month" | "week"; size?: CardSize }) => {
    const accounts = () => props.block.visible.map(accountOf)
    const failing = () => props.block.state === "failed" || props.block.state === "unconfirmed"

    return (
    <div class="relative" data-row>
      <div
        class={[
          // The outline marks the card a press would pick up; only where a pointer hovers, and not while a drag is on.
          "outline outline-1 outline-transparent outline-offset-0 transition-[opacity,outline-color] duration-120 ease-(--ease-out) rounded-field",
          { "[@media(hover:hover)]:hover:outline-primary/45": dragging() === null },
          props.kind === "week" ? "@container flex flex-col gap-0.5 px-1 py-1" : "@container grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1.5 px-1.5 py-[3px]",
          fill(props.block),
          "select-none",
          { "cursor-grab active:cursor-grabbing": props.block.drag !== null, "opacity-60": props.block.drag === "move" && moves().has(moveKey(props.block)), "opacity-40": dragging() === props.block.key },
        ]}
        title={[props.block.text, props.block.visible.map((c) => c.handle).join(", "), props.block.why].filter(Boolean).join("\n")}
        draggable={props.block.drag !== null && !narrow() ? "true" : "false"}
        onDragStart={(e) => dragStart(e, props.block)}
        onDragEnd={endDrag}
        data-testid="calendar-post"
        data-post={props.block.postId}
        data-due={props.block.dueAt}
        data-state={props.block.state}
        data-retry-copy={props.block.copies.find((copy) => copy.state === "failed")?.id}
        style={{ "view-transition-name": `retry-calendar-${props.block.postId}`, "view-transition-class": "retry-row" }}
        data-pending={(props.block.drag === "move" && moves().has(moveKey(props.block))) || undefined}
      >
        <Show
          when={props.kind === "week"}
          fallback={
            <>
              <span class={["t-meta inline-flex items-center gap-1", narrow() && "min-h-9", failing() ? "" : "text-muted-foreground"]}>
                {formatTime(props.block.dueAt)}
                <RepeatMark series={props.block.copies[0]?.series} />
                <PartCount parts={props.block.parts} />
              </span>
              {/* The first row stays one text line tall (-my-0.5 trims the chip). Outside the phone list nothing wraps, since the block height is time-proportional. */}
              <span class={["flex min-w-0 max-w-full items-center", narrow() ? "min-h-9 gap-x-1.5 pr-9" : "-my-0.5 justify-self-end gap-x-1 overflow-hidden"]}>
                <Show when={props.kind === "month"}>
                  <span class="flex shrink-0 items-center"><AccountSet channels={accounts()} logosOnly /></span>
                </Show>
                <PostChip copies={props.block.visible} truncate={!narrow()} small={!narrow()} />
              </span>
              {/* The title shares its row with the post's picture on a phone's card (48px). */}
              <div class={narrow() ? "col-span-2 flex items-start gap-1.5" : "contents"}>
                <a
                  class={["col-span-2 font-medium", narrow() ? "t-task line-clamp-2 min-w-0 flex-1 break-words after:absolute after:inset-0" : "t-post truncate [@media(hover:none)]:pr-12"]}
                  href={`/posts/${props.block.postId}`}
                >
                  {props.block.text}
                </a>
                <Show when={narrow()}><PostThumb media={props.block.copies[0]?.media} /></Show>
              </div>
              {/* The phone's destination, last: the footer line, with the first handle. */}
              <Show when={narrow()}><div class="col-span-2 mt-1"><AccountSet channels={accounts()} /></div></Show>
            </>
          }
        >
          {/* A week card: the time and the state on one line, where the post goes on the next, then the title across the full width. A card under 170px wide keeps the state's dot and gives its word to screen readers (Badge `small`), so the accounts are drawn at every width. Only a full card has the room for the handle line. */}
          {/* pr-6 keeps the corner where the card's "…" appears, so it never covers the state or the words. */}
          <span class="flex min-w-0 flex-wrap items-center justify-between gap-x-1.5 gap-y-0.5 pr-6">
            <span class={["t-meta inline-flex shrink-0 items-center gap-1", failing() ? "" : "text-muted-foreground"]}>
              {formatTime(props.block.dueAt)}
              <RepeatMark series={props.block.copies[0]?.series} />
              <PartCount parts={props.block.parts} />
            </span>
            <PostChip copies={props.block.visible} small />
          </span>
          <AccountSet channels={accounts()} stacked={props.size === "full"} logosOnly={props.size !== "full"} />
          <div class="flex items-start gap-1.5">
            <a class={["t-post min-w-0 flex-1 break-words", TITLE_CLAMP[props.size ?? "full"]]} href={`/posts/${props.block.postId}`}>{props.block.text}</a>
            <PostThumb size="xs" media={props.block.copies[0]?.media} />
          </div>
        </Show>
      </div>
      <PostActions
        copies={props.block.copies}
        dueAt={props.block.dueAt}
        class={[
          narrow() ? "absolute -top-1 right-0 z-10 justify-center" : "absolute right-0.5 z-10 rounded-field bg-card shadow-[0_0_0_1px_var(--color-border)]",
          // A week card keeps its top-right corner free for the "…"; a month card is one row, so the "…" sits over its end.
          !narrow() && (props.kind === "week" ? "top-0.5" : "bottom-0.5"),
        ]}
      />
    </div>
    )
  }

  // Posts a month cell shows before "+N more", from the row height the grid has now; the observer fires on resize, never on a timer.
  const [rowHeight, setRowHeight] = createSignal(Infinity)
  const fits = () => Math.max(0, Math.floor((rowHeight() - MONTH_CELL_CHROME) / MONTH_EVENT))

  const observeRows = (el: HTMLElement) => {
    // One row's own height: once rows reach their minimum the grid scrolls, and its visible height no longer divides into them.
    const observer = new ResizeObserver(() => setRowHeight(el.firstElementChild instanceof HTMLElement ? el.firstElementChild.offsetHeight : Infinity))
    observer.observe(el)
    onCleanup(() => observer.disconnect())
  }

  /** The slot in `day`'s drawn cards where the dragged post would sort, or -1 when the line is not in this day. */
  const markAt = (day: Date) => {
    const m = marker()

    if (m?.day !== isoDay(day)) return -1
    const shown = on(day).slice(0, fits())
    const next = shown.findIndex((b) => b.dueAt > m.at)

    return next < 0 ? shown.length : next
  }

  const MonthMark = (props: { at: number }) => (
    <div
      class="pointer-events-none shrink-0 rounded-field border-2 border-dashed border-primary px-1.5 py-0.5"
      style={{ height: `${MONTH_EVENT}px` }}
      data-testid="drop-marker"
      data-at={props.at}
    >
      <DropTime at={props.at} />
    </div>
  )

  const weekTransitionStart = () => isoDay(calendarCells("week", anchor())[0]!)

  const transitionDay = (day: Date) => {
    const offset = Math.round((Date.parse(isoDay(day)) - Date.parse(weekTransitionStart())) / 86_400_000)

    return offset >= 0 && offset < 7
  }

  const weekdayLabels = Array.from({ length: 7 }, (_, i) => formatWeekday(addDays(new Date(2024, 0, 1), i)))

  const WeekdayHeader = () => (
    <div class={["grid overflow-y-hidden border-b border-border", WEEK_TRACKS, GUTTER]} aria-label="Days of the week" data-testid="calendar-weekday-header" style={{ "view-transition-name": "calendar-weekday-header" }}>
      <span aria-hidden="true" />
      <For each={weekdayLabels}>{(label) => <div class="t-meta px-2.5 py-1.5 font-medium text-muted-foreground">{label}</div>}</For>
    </div>
  )

  const MonthGrid = () => (
    <div class="grid min-h-0 flex-1 overflow-hidden" data-testid="calendar-month">
      {/* Equal rows whatever each day holds, so a refetch never moves the other weeks; a day with more posts than fit links to its week.
          Rows never shrink below one post (MONTH_CELL_CHROME + MONTH_EVENT); a short window scrolls the grid instead of hiding every post behind "+N more". */}
      <div class={["grid min-h-0 overflow-y-auto", GUTTER]} style={{ "grid-auto-rows": `minmax(${MONTH_CELL_CHROME + MONTH_EVENT}px, 1fr)` }} ref={observeRows}>
        <For each={Array.from({ length: cells().length / 7 }, (_, w) => cells().slice(w * 7, w * 7 + 7))}>
          {(week) => (
            <div class={["grid min-h-0", WEEK_TRACKS, "border-b border-rule last:border-b-0"]}>
              {/* The gutter Week keeps for its hours holds the week's number here, so both views share their seven columns. */}
              <div class="t-micro border-r border-rule px-1 pt-2 text-right text-faint" title={`Week ${isoWeek(week[0]!)}`}>W{isoWeek(week[0]!)}</div>
              <For each={week}>
                {(day) => (
                  <div
                    class={[
                      "flex min-w-0 flex-col gap-0.5 border-r border-rule p-1.5 pb-0.5 last:border-r-0",
                      // The tint stays, lighter: the dashed box shows where, the tint shows which day when the cell is crowded. No scrollbar while dragging, so the box never narrows the cards.
                      "bg-(--day-ground)",
                      { "overflow-y-auto": dragging() === null, "overflow-y-hidden": dragging() !== null },
                    ]}
                    data-row
                    data-today={sameDay(day, now()) ? "" : undefined}
                    data-over={over() === isoDay(day) ? "" : undefined}
                    data-testid="calendar-day"
                    data-date={isoDay(day)}
                    style={{
                      "--day-ground": dayGround("month", { weekend: isWeekend(day), today: sameDay(day, now()), over: over() === isoDay(day) }),
                      "view-transition-name": transitionDay(day) ? `calendar-date-${isoDay(day)}` : undefined,
                    }}
                    onDragEnter={enter}
                    onDragLeave={(e) => leave(e, day)}
                    onDragOver={(e) => {
                      const block = dragged()

                      if (block) accept(e, day, sameClock(day, block.dueAt))
                    }}
                    onDrop={(e) => {
                      const key = e.dataTransfer?.getData(DRAG_TYPE) || dragging()
                      const block = key ? all().find((b) => b.key === key) : undefined

                      // A drop on a day keeps the block's clock time.
                      if (block) dropped(e, sameClock(day, block.dueAt))
                    }}
                  >
                    <div class="mb-0.5 flex items-center justify-between">
                      <span
                        class={`inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-1 font-display t-meta font-semibold ${sameDay(day, now()) ? "bg-primary text-white" : day.getMonth() !== anchor().getMonth() ? "text-faint" : ""}`}
                      >
                        {day.getDate()}
                      </span>
                      <span class="flex items-center gap-1">
                        <Show when={on(day).length > fits()}>
                          <a class="t-meta rounded-field px-1 font-medium text-primary hover:underline" href={`/calendar/week?at=${isoDay(day)}`} data-testid="calendar-more">
                            +{on(day).length - fits()} more
                          </a>
                        </Show>
                        <AddOnDay day={day} />
                      </span>
                    </div>
                    {/* One placeholder on about a third of the days (a stripe, not a checkerboard), until the posts arrive. */}
                    <Show when={!ready() && day.getDate() % 3 === 0}><CellSkeleton class="h-10" /></Show>
                    {/* The line goes before the first card that sorts after the dropped time; a time in the fold sits under the last card drawn, since "+N more" is in the header row. */}
                    <For each={on(day).slice(0, fits())} keyed={byKey}>
                      {(b, i) => (
                        <>
                          <Show when={markAt(day) === i()}><MonthMark at={marker()!.at} /></Show>
                          <Event block={b()} kind="month" />
                        </>
                      )}
                    </For>
                    <Show when={markAt(day) === Math.min(on(day).length, fits())}><MonthMark at={marker()!.at} /></Show>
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
  const [viewHeight, setViewHeight] = createSignal(0)
  const [across, setAcross] = createSignal(1)

  const measure = () => {
    if (!scroller) return
    setAcross(cardsAcross((scroller.clientWidth - GUTTER_WIDTH) / 7))
    setViewTop(scroller.scrollTop - GRID_TOP)
    setViewBottom(scroller.scrollTop + scroller.clientHeight - GRID_TOP)
    setViewHeight(scroller.clientHeight)
  }

  /** The week's drawn hours, fitted to its posts (and the time line, in the current week), and the row height that fills the room the grid has. */
  const scale = createMemo((): Scale => {
    const week = blocks().filter((b) => b.dueAt >= from() && b.dueAt < to())
    const current = week.length > 0 && cells().some((d) => sameDay(d, now())) ? [clock(now().getTime())] : []
    const { first, last } = hourRange([...week.map((b) => clock(b.dueAt)), ...current], [...week.map(minHeight), ...current.map(() => 0)])
    const room = viewHeight() - GRID_TOP

    if (viewHeight() <= 0) return { first, hours: last - first, row: ROW }
    // A tall screen has room for more hours than the posts need even at the tallest row: show more of the day (later first, then earlier)
    // so the grid reaches the bottom instead of stopping short of it. Only a whole day that still falls short stretches its rows.
    const wanted = Math.min(24, Math.max(last - first, Math.floor(room / ROW_MAX)))
    const end = Math.min(24, first + wanted)
    const start = end - wanted
    const fit = Math.floor(room / wanted)

    return { first: start, hours: wanted, row: Math.max(ROW_MIN, wanted === 24 ? fit : Math.min(ROW_MAX, fit)) }
  })

  const scrollToY = (top: number, smooth = false) =>
    scroller?.scrollTo({ top, behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" })

  const observeScroller = (el: HTMLDivElement) => {
    scroller = el
    // Resizes and scrolls are the only things that change what is below the fold; neither needs a timer.
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    onCleanup(() => ((scroller = undefined), observer.disconnect()))
  }

  /** "Today" in a week: the current week scrolls to the time line; another week goes to this one. */
  const jumpToNow = () => {
    if (!cells().some((d) => sameDay(d, now()))) return today()
    scrollToY(Math.max(0, gridY(now(), scale()) - scale().row), true)
    setFlash((n) => n + 1)
  }

  const WeekGrid = () => {
    const hours = () => Array.from({ length: scale().hours }, (_, i) => scale().first + i)
    const gridHeight = () => scale().hours * scale().row
    const y = (date: Date) => gridY(date, scale())
    // The time line is drawn only inside the hours the week shows.
    const nowShown = () => cells().some((d) => sameDay(d, now())) && y(now()) >= 0 && y(now()) <= gridHeight()

    // A new week opens at its first hour, never on a live update: the effect's body reads the posts untracked.
    createEffect(
      () => cells()[0]!.getTime(),
      () => scrollToY(0),
    )

    const stacksByDay = createMemo(() => new Map(cells().map((d) => [isoDay(d), stackBlocks(on(d), scale(), across())])))
    const stacksOf = (day: Date) => stacksByDay().get(isoDay(day)) ?? []

    /**
     * A day's stacks split where the frame cuts them: a stack whose card is not wholly in view is never drawn, and neither is the last whole
     * one when the link that announces the rest would not fit under it. Every hidden post is named by that one link.
     */
    const foldBelow = (stacks: ReturnType<typeof stacksOf>) => {
      // A pixel of slack: a card at the grid's very end, scrolled all the way down, measures a fraction past the edge.
      const cut = stacks.findIndex((s) => s.top + s.min > viewBottom() + 1)

      if (cut < 0) return { shown: stacks, hidden: [] }
      const last = stacks[cut - 1]
      const linkFits = !last || last.top < viewTop() || last.blocks.length > last.shown || last.top + last.height + LANE <= viewBottom()
      const at = linkFits ? cut : cut - 1

      return { shown: stacks.slice(0, at), hidden: stacks.slice(at) }
    }

    // The mirror: a stack whose top is already scrolled off.
    const earlier = (day: Date) => stacksOf(day).filter((s) => s.top < viewTop())

    const timeAt = (day: Date, offsetY: number) => {
      // Rows are drawn by local hour, so the slot is a local clock time, not elapsed time since midnight (which is an hour off on a day that changes clocks).
      const minutes = Math.round((scale().first * 60 + Math.max(0, offsetY / scale().row) * 60) / (SNAP_MS / 60_000)) * (SNAP_MS / 60_000)

      return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes).getTime()
    }

    const Column = (props: { day: Date }) => {
      const split = createMemo(() => foldBelow(stacksOf(props.day)))
      const below = () => split().hidden.flatMap((s) => s.blocks)
      // The last card drawn that is still in view: the link goes under it, or at the top of the view when every card is scrolled above it.
      const anchor = () => split().shown.findLast((s) => s.top >= viewTop())?.blocks[0]?.key

      return (
        <>
          <For each={split().shown} keyed={(s) => s.blocks[0]!.key}>
            {(s) => {
              // The overflow lane and the posts below the frame are one link, directly under the last card drawn.
              const more = () => (s().blocks[0]!.key === anchor() ? [...s().blocks.slice(s().shown), ...below()] : s().blocks.slice(s().shown))

              return (
                <div class="absolute right-1 left-1 z-[2] flex min-w-0 flex-col" style={{ top: `${s().top}px` }}>
                  <div class="flex items-start gap-1">
                    <For each={s().blocks.slice(0, s().shown)} keyed={byKey}>
                      {(b) => (
                        <div class="min-w-0 flex-1 rounded-field shadow-[0_0_0_1px_var(--color-border)]">
                          <Event block={b()} kind="week" size={s().size} />
                        </div>
                      )}
                    </For>
                  </div>
                  <Show when={more().length > 0}><MoreOnDay day={props.day} blocks={more()} /></Show>
                </div>
              )
            }}
          </For>
          {/* No card in view to hang the link on: it sits at the bottom of what is in view, nearest the posts it names. */}
          <Show when={anchor() === undefined && below().length > 0}>
            <div class="absolute right-1 left-1 z-[2] flex min-w-0 flex-col" style={{ top: `${Math.min(viewBottom(), scale().hours * scale().row) - LANE - 4}px` }}>
              <MoreOnDay day={props.day} blocks={below()} />
            </div>
          </Show>
        </>
      )
    }

    /** The one link for posts a column does not draw, in text: "+1 · 17:00 Mastodon" for one post, "+2 at 11:30" or "+2 from 11:30" for more, "+2 · 1 failed" when some failed. It opens a list of the posts it hides, failures first, with each full title, accounts and state in words. */
    const MoreOnDay = (props: { day: Date; blocks: ReadonlyArray<Block> }) => {
      const hidden = () => props.blocks
      const isFailed = isFailing
      const failed = () => hidden().filter(isFailed).length
      const going = () => hidden().filter(isGoingOut).length
      const awaiting = () => hidden().filter(isAwaiting).length
      const urgent = () => failed() + going() + awaiting() > 0
      const urgentWords = () => [[failed(), "failed"], [going(), "publishing"], [awaiting(), "awaiting approval"]].flatMap(([n, w]) => (n ? [`${n} ${w}`] : [])).join(", ")
      const listed = () => hidden().toSorted((a, c) => urgency(a) - urgency(c))
      const when = () => (hidden().every((b) => b.dueAt === hidden()[0]!.dueAt) ? "at" : "from")
      const what = () => (hidden().length === 1 ? `· ${formatTime(hidden()[0]!.dueAt)}` : `${when()} ${formatTime(hidden()[0]!.dueAt)}`)
      const logo = () => (!urgent() && hidden().length === 1 ? accountOf(hidden()[0]!.visible[0]!) : undefined)

      // The list is 360px wide, wider than a column: it opens toward the side with fewer failed cards below the pill, and never off the grid.
      // Chosen when the link is clicked, not tracked: reading the posts while the week renders stalls the move from the month.

      const [side, setSide] = createSignal<"start" | "end">("end")

      const pickSide = () => {
        const i = (props.day.getDay() + 6) % 7
        const from = clock(hidden()[0]!.dueAt) - 1
        const risk = (offsets: ReadonlyArray<number>) => offsets.flatMap((o) => on(addDays(props.day, o))).filter((b) => isFailed(b) && clock(b.dueAt) >= from).length
        const left = risk([-2, -1])
        const right = risk([1, 2])

        if (i > 4) return "end"

        if (i < 2) return "start"

        return left === right ? (i >= 3 ? "end" : "start") : left < right ? "end" : "start"
      }

      return (
      <Popover>
        <PopoverTrigger
          class="t-meta mt-0.5 flex min-h-6 w-full items-center rounded-field px-1 text-left font-medium text-primary-hover hover:underline [@media(pointer:coarse)]:min-h-11"
          data-testid="calendar-lane-more"
          onClick={() => setSide(pickSide())}
          data-posts={props.blocks.map((b) => b.postId).join(" ")}
          aria-label={`${hidden().length} more posts${urgent() ? `, ${urgentWords()},` : ""} ${when()} ${formatTime(hidden()[0]!.dueAt)} on ${formatWeekday(props.day)} ${formatDayMonth(props.day)}`}
        >
          <span class="inline-flex min-w-0 flex-wrap items-center gap-x-1">
            <span>+{hidden().length} more {!urgent() && what()}</span>
            <Show when={failed() > 0}><span class="text-rust-ink">· {failed()} failed</span></Show>
            <Show when={going() > 0}><span class="font-medium text-foreground">· {going()} publishing</span></Show>
            <Show when={awaiting() > 0}><span class="font-medium text-foreground">· {awaiting()} awaiting approval</span></Show>
            <Show when={logo()}>{(c) => <Avatar channel={c()} size="xs" decorative />}</Show>
          </span>
        </PopoverTrigger>
        {/* Below the pill, 360px wide and no taller than the screen: its rows are clamped like the Agenda's, so it never climbs over the title and toolbar. */}
        <PopoverContent align={side()} class="w-[360px]! max-h-[min(480px,calc(100vh-2rem))]!" aria-label={`Posts on ${formatWeekday(props.day)} ${formatDayMonth(props.day)}`} data-testid="calendar-lane-list">
          <h3 class="t-head px-2 pt-1.5 pb-1">{formatDayHeading(props.day)} · {props.blocks.length} more {props.blocks.length === 1 ? "post" : "posts"}</h3>
          <ul>
            <For each={listed()} keyed={byKey}>
              {(b) => (
                <li class="border-t border-rule px-2 py-2 first:border-t-0" data-post={b().postId}>
                  <span class="t-meta flex items-center gap-1.5 text-muted-foreground">{formatTime(b().dueAt)}<RepeatMark series={b().copies[0]?.series} /><PartCount parts={b().parts} /></span>
                  <ExpandableText text={b().text} href={`/posts/${b().postId}`} />
                  <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <PostChip copies={b().visible} />
                    <AccountSet channels={b().visible.map(accountOf)} />
                  </div>
                </li>
              )}
            </For>
          </ul>
        </PopoverContent>
      </Popover>
      )
    }

    return (
      <div class="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="calendar-week">
        <div class={["grid overflow-y-hidden border-b border-border", WEEK_TRACKS, GUTTER]}>
          <span class="t-micro flex items-end justify-end px-1 pb-2 text-right text-faint" title={zoneLabel()} data-testid="zone"><span>Times in {zoneName()?.slice(0, 3)}<wbr />{zoneName()?.slice(3)}</span></span>
          <For each={cells()}>
            {(d) => (
              <div class="flex min-w-0 items-start gap-1 border-l border-rule px-2 pt-2.5 pb-2 whitespace-nowrap" data-row data-testid="calendar-week-day">
                <div class="flex min-w-0 flex-col">
                  <span class={`inline-flex h-7 min-w-7 items-center justify-center self-start rounded-full px-1 font-display t-head ${sameDay(d, now()) ? "bg-primary text-primary-foreground" : ""}`}>{d.getDate()}</span>
                  <span class={["t-meta text-muted-foreground", on(d).length === 0 && "invisible"]}>{on(d).length || 0} {on(d).length === 1 ? "post" : "posts"}</span>
                </div>
                <span class="ml-auto flex items-center"><AddOnDay day={d} /></span>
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
                        class={buttonVariants({ variant: "link", size: "sm", class: "min-h-6 px-1 font-medium whitespace-nowrap text-primary-hover [@media(pointer:coarse)]:min-h-11" })}
                        type="button"
                        aria-label={`${count()} earlier ${count() === 1 ? "post" : "posts"} on ${formatWeekday(d)} ${formatDayMonth(d)}`}
                        onClick={() => scrollToY(Math.max(0, hidden()[0]!.top - scale().row / 2), true)}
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
          <div class={["relative grid", WEEK_TRACKS]} style={{ height: `${gridHeight()}px` }}>
            <div class="relative">
              {/* The hour the "now" label sits on is left out, so the two never print over each other. */}
              <For each={hours().filter((h) => !nowShown() || Math.abs((h - scale().first) * scale().row - y(now())) >= NOW_CLEAR)}>{(h) => <span class="absolute right-2 -translate-y-[7px] t-micro text-muted-foreground" style={{ top: `${(h - scale().first) * scale().row}px` }}>{String(h).padStart(2, "0")}:00</span>}</For>
              <Show when={nowShown()}>
                <span class="absolute right-0 -translate-y-[7px] rounded-l-field bg-primary pr-2 pl-1 t-micro font-semibold text-primary-foreground" style={{ top: `${y(now())}px` }} data-testid="now-label">{formatTime(now().getTime())}</span>
              </Show>
            </div>
            <For each={cells()}>
              {(day, i) => (
                <div
                  class="relative border-l border-rule bg-(--day-ground)"
                  data-today={sameDay(day, now()) ? "" : undefined}
                  data-over={over() === isoDay(day) ? "" : undefined}
                  data-testid="calendar-column"
                  data-date={isoDay(day)}
                  style={{
                    "--day-ground": dayGround("week", { weekend: isWeekend(day), today: sameDay(day, now()), over: over() === isoDay(day) }),
                    "view-transition-name": `calendar-date-${isoDay(day)}`,
                  }}
                  onDragEnter={enter}
                  onDragLeave={(e) => leave(e, day)}
                  onDragOver={(e) => accept(e, day, timeAt(day, e.clientY - e.currentTarget.getBoundingClientRect().top))}
                  onDrop={(e) => dropped(e, timeAt(day, e.clientY - e.currentTarget.getBoundingClientRect().top))}
                >
                  <For each={hours()}>{(h) => <i class="absolute right-0 left-0 h-px bg-rule" style={{ top: `${(h - scale().first) * scale().row}px` }} />}</For>
                  {/* Cards wait in a few columns at different hours, until the posts arrive. */}
                  <Show when={!ready() && i() % 3 !== 2}>
                    <CellSkeleton class="absolute right-1 left-1 z-[2] h-[72px]" style={{ top: `${scale().row * (1 + (i() % 3) * 2)}px` }} />
                  </Show>
                  <Column day={day} />
                  <Show when={marker()?.day === isoDay(day) ? marker() : undefined}>
                    {(m) => (
                      <div
                        class="pointer-events-none absolute right-1 left-1 z-[3] rounded-field border-2 border-dashed border-primary px-1.5 py-0.5"
                        style={{ top: `${y(new Date(m().at))}px`, height: `${minHeight(dragged()!)}px` }}
                        data-testid="drop-marker"
                        data-at={m().at}
                      >
                        <DropTime at={m().at} />
                      </div>
                    )}
                  </Show>
                  <Show when={sameDay(day, now()) && nowShown()}>
                    <div class="absolute right-0 left-0 z-[1] h-0.5 -translate-y-px bg-primary before:absolute before:top-1/2 before:left-0.5 before:size-1.5 before:-translate-y-1/2 before:rounded-full before:bg-primary" style={{ top: `${y(now())}px` }} data-testid="now-line" />
                  </Show>
                </div>
              )}
            </For>
          </div>
        </div>
      </div>
    )
  }

  // The current week's days before today stay folded under one line until asked for; any other week lists every day.
  const [showPast, setShowPast] = createSignal(false)
  createEffect(
    () => cells()[0]!.getTime(),
    () => {
      setShowPast(false)
    },
  )

  /** On a phone the grid gives way to the days that have posts, in order. A week also gets a strip of its seven days to jump between. */
  const DayList = () => {
    const withPosts = () => cells().filter((d) => on(d).length > 0)
    const pickedDay = () => (view() === "week" ? cells().find((d) => isoDay(d) === picked()) : undefined)
    const foldPast = () => view() === "week" && !showPast() && !pickedDay() && cells().some((d) => sameDay(d, now()))
    const startOfToday = () => startOfDay(now().getTime()).getTime()
    const past = () => (foldPast() ? withPosts().filter((d) => d.getTime() < startOfToday()) : [])
    const failedOn = (d: Date) => on(d).filter((b) => b.state === "failed" || b.state === "unconfirmed").length
    const pastFailed = () => past().reduce((n, d) => n + failedOn(d), 0)
    const pastPosts = () => past().reduce((n, d) => n + on(d).length, 0)

    const shown = () => {
      const day = pickedDay()

      return day ? [day] : withPosts().filter((d) => !foldPast() || d.getTime() >= startOfToday())
    }

    const dayId = (d: Date) => `day-${isoDay(d)}`

    // A month list scrolls to today, or to the next day that has posts; the effect waits until the month holding today is the one shown.
    createEffect(
      () => {
        const day = scrollTarget()

        return day && cells().some((d) => sameDay(d, day)) ? day : undefined
      },
      (day) => {
        if (!day) return
        setScrollTarget(undefined)
        const target = withPosts().find((x) => x.getTime() >= day.getTime())

        if (target) document.getElementById(dayId(target))?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
      },
    )

    return (
      <div class="space-y-3" data-testid="calendar-list">
        <Show when={view() === "week"}>
          <nav class="grid grid-cols-7 gap-1" aria-label="Days of this week" data-testid="calendar-days">
            <For each={cells()}>
              {(d) => {
                const posts = () => on(d)
                const failing = () => posts().some((b) => b.state === "failed" || b.state === "unconfirmed")

                return (
                  <button
                    class={buttonVariants({ variant: "ghost", size: "default", class: "relative min-h-11 flex-col text-muted-foreground hover:bg-accent/60 aria-pressed:bg-accent t-meta" })}
                    type="button"
                    aria-label={`${formatWeekday(d)} ${formatDayMonth(d)}, ${posts().length} ${posts().length === 1 ? "post" : "posts"}`}
                    aria-pressed={isoDay(d) === picked() ? "true" : "false"}
                    data-testid="calendar-day-pick"
                    onClick={() => setPicked(isoDay(d) === picked() ? undefined : isoDay(d))}
                  >
                    {formatWeekday(d)}
                    <span class={["font-semibold text-foreground", sameDay(d, now()) && "rounded-full bg-primary px-1.5 text-primary-foreground"]}>{d.getDate()}</span>
                    {/* Under the number, in a slot of its own, so a day without posts keeps the same height. */}
                    <i class={["mt-0.5 size-1.5 rounded-full", posts().length === 0 ? "invisible" : failing() ? "bg-destructive" : "bg-primary"]} aria-hidden="true" />
                  </button>
                )
              }}
            </For>
          </nav>
        </Show>
        <Show when={past().length > 0}>
          <button class={buttonVariants({ variant: "outline", class: "min-h-11 w-full justify-between rounded-card border-border px-card font-medium text-muted-foreground t-meta" })} type="button" onClick={() => setShowPast(true)}>
            <span>
              Earlier this week · {past().length} {past().length === 1 ? "day" : "days"} · {pastPosts()} {pastPosts() === 1 ? "post" : "posts"}
              <Show when={pastFailed() > 0}>{" "}· <span class="text-rust-ink">{pastFailed()} failed</span></Show>
            </span>
            <Icon name="chevron" />
          </button>
        </Show>
        <For each={shown()} fallback={ready() ? <p class="t-body text-muted-foreground">{past().length > 0 ? "Nothing more this week." : "Nothing on these days."}</p> : <CellSkeleton class="h-[76px]" />}>
          {(day) => (
            <section class="scroll-mt-3" id={dayId(day)}>
              <h2 class="mb-1 t-head">
                {dayLabel(day, now())}
                <span class="t-meta font-normal text-muted-foreground"> · {on(day).length} {on(day).length === 1 ? "post" : "posts"}</span>
                <Show when={failedOn(day) > 0}><span class="t-meta font-normal text-rust-ink"> · {failedOn(day)} failed</span></Show>
              </h2>
              <Show when={on(day).length === 0}><p class="t-body text-muted-foreground">Nothing scheduled.</p></Show>
              <div class="grid gap-2">
                <For each={on(day)} keyed={byKey}>{(b) => <Event block={b()} />}</For>
              </div>
            </section>
          )}
        </For>
      </div>
    )
  }

  // Functions: a node sits in one place only, and these are drawn in the header's title row on a phone and its controls otherwise.
  // Beside the title on a phone they have no border, so the 44px target's own empty space is the gap between glyph and title; a bordered button would touch it.
  const arrow = () => (narrow() ? "ghost" : "secondary")
  const prev = () => <Button variant={arrow()} size="icon" class="t-head" type="button" aria-label="Previous" aria-keyshortcuts="ArrowLeft" title="Previous (←)" onClick={() => step(-1)}>‹</Button>
  const next = () => <Button variant={arrow()} size="icon" class="t-head" type="button" aria-label="Next" aria-keyshortcuts="ArrowRight" title="Next (→)" onClick={() => step(1)}>›</Button>

  return (
    <div class={["relative flex flex-col", { "h-screen": !narrow() }]}>
      {/* A phone reads "‹ Mar 10 – 16 ›" with the view menu and the filter on the same row; Today moves into the view menu. */}
      {/* A week over a new year is too long for the title row with the controls beside it: they take their own row under it. */}
      {/* From lg the controls stay on the title's row in both views, so a week too long for it there ("November 30 – December 6" at 1024px) is shortened instead. */}
      <PageHeader still inline={!(narrow() && view() !== "month" && cells()[0]!.getFullYear() !== cells()[6]!.getFullYear())} title={title()} shortTitle={wide() && view() !== "month" ? formatDayRangeShort(cells()[0]!, cells()[6]!) : undefined} finding={facts()} before={narrow() ? prev() : undefined} after={narrow() ? next() : undefined}>
        <Show when={!narrow()}>
          {prev()}
          <Button variant="secondary" type="button" aria-keyshortcuts="T" title={view() === "week" ? "Today, at the current time (T)" : "Today (T)"} onClick={view() === "week" ? jumpToNow : today}>Today</Button>
          {next()}
        </Show>
        <CalendarFilterMenu channels={channels() ?? []} groups={groups() ?? []} value={filter()} onChange={setFilter} />
        {/* Last, as on the Agenda: the view switch keeps the same place at the header's right edge in every view. */}
        <ViewSwitch current={view()} at={at()} onToday={narrow() ? today : undefined} />
      </PageHeader>
      <PageBody template="workspace">
        {/* The shared frame is the grids' alone: a phone's day list draws its own day cards, and a second edge around them clipped and crowded them. */}
        <Show
          when={narrow()}
          fallback={
            <div class="card-surface flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="calendar-frame">
              <WeekdayHeader />
              <Show when={view() === "month"} fallback={<WeekGrid />}><MonthGrid /></Show>
            </div>
          }
        >
          <DayList />
        </Show>
      </PageBody>
      {/* The trash exists only while a post is dragged on a desktop; it is always drawn so it can slide in and out, and hidden (not tabbable, not a drop target) otherwise. */}
      <Show when={!narrow()}>
        <div class="pointer-events-none absolute inset-x-0 bottom-6 z-20 flex justify-center">
          <div
            data-slot="trash"
            data-testid="calendar-trash"
            data-open={dragging() !== null || undefined}
            data-over={overTrash() || undefined}
            aria-hidden={dragging() === null ? "true" : undefined}
            class={[
              "flex h-14 items-center gap-2.5 rounded-full px-6 shadow-[0_10px_30px_rgba(31,42,55,.14),0_0_0_1px_var(--color-border)]",
              overTrash() ? "bg-rust-soft text-rust-ink" : "bg-card text-card-foreground",
            ]}
            onDragEnter={enter}
            onDragOver={overTheTrash}
            onDragLeave={leaveTrash}
            onDrop={droppedOnTrash}
          >
            <span data-slot="trash-icon" class="inline-flex"><Icon name="trash" class="size-5" /></span>
            <span class="t-control">{trashLabel()}</span>
          </div>
        </div>
      </Show>
      <Show when={trashing()}>
        {(b) => (
          <DeletePostDialog
            postId={b().postId}
            text={b().text}
            copies={b().copies}
            open
            onOpenChange={(open) => !open && setTrashing(null)}
            onDeleted={() => setTrashing(null)}
          />
        )}
      </Show>
      <Show when={again()}>{(a) => <PostAgain copies={a().copies} dueAt={a().dueAt} channels={channels() ?? []} onClose={() => setAgain(null)} />}</Show>
    </div>
  )
}

export const Calendar = CalendarPage
