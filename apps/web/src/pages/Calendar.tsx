import type { Publication } from "@j-post/domain/api"
import { useParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { api, ApiError, getChannels, getPublicationsBetween } from "../api.ts"
import { Icon } from "../components/Icons.tsx"
import { AccountMark, CopyMark, NetworkDot } from "../components/Marks.tsx"
import { PageBody, PageHeader } from "../components/PageHeader.tsx"
import { addDays, dayLabel, excerpt, formatDayMonth, formatMonth, formatTime, formatWeekday, isWeekend, monthCells, sameDay, startOfDay, startOfWeek, worstState } from "../format.ts"
import { useNarrow } from "../viewport.ts"
import { Button, buttonVariants } from "../ui/button.tsx"
import { cardClass } from "../ui/card.tsx"

/** A post's copies that go out together: one block on the calendar. */
interface Block {
  readonly key: string
  readonly postId: string
  readonly dueAt: number
  readonly text: string
  readonly copies: ReadonlyArray<Publication>
  readonly state: Publication["state"]
  /** Only copies still waiting can move; a published or failed copy stays where it happened. */
  readonly draggable: boolean
}

const toBlocks = (publications: ReadonlyArray<Publication>) => {
  const groups = new Map<string, Array<Publication>>()
  for (const p of publications) {
    const key = `${p.postId}:${p.dueAt}`
    groups.set(key, [...(groups.get(key) ?? []), p])
  }
  return [...groups].map(([key, copies]): Block => ({
    key,
    postId: copies[0]!.postId,
    dueAt: copies[0]!.dueAt,
    text: copies[0]!.text,
    copies,
    state: worstState(copies),
    draggable: copies.every((c) => c.state === "scheduled"),
  }))
}

const FLAG: Partial<Record<Publication["state"], string>> = { failed: "!", unconfirmed: "!", processing: "…", claimed: "…", publishing: "…", published: "✓" }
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

const HOUR_FIRST = 6
const HOUR_LAST = 22
/** Pixels per hour in the week view. */
const ROW = 50
const SNAP_MS = 15 * 60_000
/** Month cells, in pixels: what a cell spends on its padding and day-number row, and what each post takes with its gap. */
const MONTH_CELL_CHROME = 34
const MONTH_EVENT = 42

/** The event's data when the block being dragged is one of ours. */
const DRAG_TYPE = "application/x-jpost-block"

/**
 * List keys. A refetch answers new objects; keyed on them, every block would be
 * rebuilt on each live update, and a rebuild under a drag in progress cancels
 * the drag.
 */
const byKey = (b: Block) => b.key
const byId = (p: Publication) => p.id

export const Calendar = () => {
  const params = useParams<{ view?: string }>()
  const view = () => (params.view === "week" ? "week" : "month")
  const [anchor, setAnchor] = createSignal(startOfDay(Date.now()))
  const cells = createMemo(() => (view() === "month" ? monthCells(anchor()) : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchor()), i))))
  const from = () => cells()[0]!.getTime()
  const to = () => addDays(cells().at(-1)!, 1).getTime()
  const publications = createMemo(() => getPublicationsBetween(from(), to()))
  const channels = createMemo(() => getChannels())
  const [filter, setFilter] = createSignal<string | null>(null)
  const [pending, setPending] = createSignal<{ key: string; dueAt: number } | null>(null)
  const [dragging, setDragging] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const narrow = useNarrow()
  // The clock the now line and "today" use: read when the data arrives, never on a timer.
  const now = createMemo(() => (publications(), new Date()))

  const all = createMemo(() => toBlocks(publications()))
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
    const channel = filter()
    return all()
      .filter((b) => !channel || b.copies.some((c) => c.channelId === channel))
      .map((b) => (move && b.key === move.key ? { ...b, dueAt: move.dueAt } : b))
      .sort((a, b) => a.dueAt - b.dueAt)
  })
  const on = (day: Date) => blocks().filter((b) => sameDay(new Date(b.dueAt), day))

  const facts = () => {
    const copies = blocks().flatMap((b) => b.copies)
    const count = (states: ReadonlyArray<Publication["state"]>) => copies.filter((c) => states.includes(c.state)).length
    const failed = count(["failed", "unconfirmed"])
    const flight = count(["claimed", "publishing", "processing"])
    return (
      <>
        <b class="font-medium text-foreground">{blocks().length} {blocks().length === 1 ? "post" : "posts"}</b>, {copies.length} {copies.length === 1 ? "copy" : "copies"} · {count(["published"])} out
        {failed > 0 && <> · <span class="font-medium text-destructive">{failed} failed</span></>}
        {flight > 0 && <> · {flight} in flight</>}
      </>
    )
  }
  const title = () => {
    if (view() === "month") return formatMonth(anchor())
    const [first, last] = [cells()[0]!, cells()[6]!]
    return first.getMonth() === last.getMonth() ? `${first.getDate()} to ${formatDayMonth(last)}` : `${formatDayMonth(first)} to ${formatDayMonth(last)}`
  }
  const step = (by: number) => setAnchor((a) => (view() === "month" ? new Date(a.getFullYear(), a.getMonth() + by, 1) : addDays(a, 7 * by)))

  const drop = async (key: string, dueAt: number) => {
    const block = all().find((b) => b.key === key)
    if (!block?.draggable) return
    setError(null)
    if (dueAt <= Date.now()) return setError("That time has already passed. Drop the post on a later time.")
    if (dueAt === block.dueAt) return
    setPending({ key, dueAt })
    try {
      await api.schedule(block.postId, block.copies.map((c) => c.channelId), dueAt)
    } catch (e) {
      setPending(null)
      // A 422 names the channel's problem under problems; the message alone only says that some channel has one.
      setError(e instanceof ApiError ? [e.message, ...Object.values(e.problems).flat()].join(" ") : e instanceof Error ? e.message : String(e))
    }
  }
  const dragStart = (e: DragEvent, block: Block) => {
    setError(null)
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

  const Event = (props: { block: Block; compact?: boolean }) => (
    <div
      class={[
        "grid grid-cols-[1fr_auto] items-center gap-x-1.5 rounded-lg border-l-[3px] px-1.5 py-1 text-xs leading-[1.3]",
        EDGE[props.block.state],
        { "cursor-grab active:cursor-grabbing": props.block.draggable, "opacity-60": pending()?.key === props.block.key || dragging() === props.block.key },
      ]}
      title={props.block.text}
      draggable={props.block.draggable ? "true" : "false"}
      onDragStart={(e) => dragStart(e, props.block)}
      onDragEnd={() => setDragging(null)}
      data-testid="calendar-post"
      data-post={props.block.postId}
      data-due={props.block.dueAt}
      data-state={props.block.state}
      data-pending={pending()?.key === props.block.key || undefined}
    >
      <span class={props.block.state === "failed" || props.block.state === "unconfirmed" ? "" : "text-muted-foreground"}>{formatTime(props.block.dueAt)}</span>
      <span class="flex items-center justify-self-end gap-[3px]">
        <For each={props.block.copies} keyed={byId}>{(c) => <NetworkDot network={c().network} />}</For>
        {FLAG[props.block.state] && <span class="ml-0.5 font-semibold">{FLAG[props.block.state]}</span>}
      </span>
      <a class="col-span-2 truncate font-medium" href={`/posts/${props.block.postId}`} draggable={false}>{excerpt(props.block.text, props.compact ? 40 : 60)}</a>
    </div>
  )

  // Posts a month cell shows before "+N more", from the row height the grid has now; the observer fires on resize, never on a timer.
  const [rowHeight, setRowHeight] = createSignal(Infinity)
  const fits = () => Math.max(0, Math.floor((rowHeight() - MONTH_CELL_CHROME) / MONTH_EVENT))
  const observeRows = (el: HTMLElement) => {
    // One row's own height: once rows reach their minimum the grid scrolls, and its visible height no longer divides into them.
    const observer = new ResizeObserver(() => setRowHeight((el.firstElementChild as HTMLElement | null)?.offsetHeight ?? Infinity))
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
                    data-testid="calendar-day"
                    data-date={`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`}
                    onDragOver={accept}
                    onDrop={(e) => {
                      const key = e.dataTransfer?.getData(DRAG_TYPE) || dragging()
                      const block = key ? all().find((b) => b.key === key) : undefined
                      // A drop on a day keeps the block's time of day.
                      if (block) dropped(e, day.getTime() + (block.dueAt - startOfDay(block.dueAt).getTime()))
                    }}
                  >
                    <div class="mb-0.5 flex items-center justify-between">
                      <span
                        class={`inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-1 font-display text-sm font-semibold ${sameDay(day, now()) ? "bg-primary text-white" : day.getMonth() !== anchor().getMonth() ? "text-faint" : ""}`}
                      >
                        {day.getDate()}
                      </span>
                      <Show when={on(day).length > fits()}>
                        <a class="rounded px-1 text-xs font-medium text-primary hover:underline" href="/calendar/week" onClick={() => setAnchor(day)} data-testid="calendar-more">
                          +{on(day).length - fits()} more
                        </a>
                      </Show>
                    </div>
                    <For each={on(day).slice(0, fits())} keyed={byKey}>{(b) => <Event block={b()} compact />}</For>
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
    const hours = createMemo(() => {
      const first = Math.min(HOUR_FIRST, ...blocks().map((b) => new Date(b.dueAt).getHours()))
      const last = Math.max(HOUR_LAST, ...blocks().map((b) => new Date(b.dueAt).getHours() + 1))
      return Array.from({ length: last - first }, (_, i) => first + i)
    })
    const y = (date: Date) => (date.getHours() - hours()[0]! + date.getMinutes() / 60) * ROW
    const timeAt = (day: Date, offsetY: number) => {
      const ms = day.getTime() + hours()[0]! * 3_600_000 + Math.max(0, offsetY / ROW) * 3_600_000
      return Math.round(ms / SNAP_MS) * SNAP_MS
    }
    return (
      <div class="flex flex-1 flex-col overflow-hidden rounded-card border border-border bg-card" data-testid="calendar-week">
        <div class="grid grid-cols-[56px_repeat(7,1fr)] border-b border-border">
          <div />
          <For each={cells()}>
            {(d) => (
              <div class="flex items-baseline gap-2 border-l border-rule px-3 pt-2.5 pb-2">
                <span class="text-xs text-muted-foreground">{formatWeekday(d)}</span>
                <span class={`font-display text-lg font-semibold ${sameDay(d, now()) ? "text-primary" : ""}`}>{d.getDate()}</span>
                <Show when={on(d).reduce((n, b) => n + b.copies.length, 0)}>{(n) => <span class="ml-auto text-xs text-muted-foreground">{n()} {n() === 1 ? "copy" : "copies"}</span>}</Show>
              </div>
            )}
          </For>
        </div>
        {/* Padding on the scroller, not the grid, so the first hour label (drawn 7px above its line) is not clipped and block positions stay exact. */}
        <div class="overflow-y-auto pt-2.5">
          <div class="relative grid grid-cols-[56px_repeat(7,1fr)]" style={{ height: `${hours().length * ROW}px` }}>
            <div class="relative">
              <For each={hours()}>{(h) => <span class="absolute right-2 -translate-y-[7px] text-[11px] text-muted-foreground" style={{ top: `${(h - hours()[0]!) * ROW}px` }}>{String(h).padStart(2, "0")}:00</span>}</For>
              <Show when={cells().some((d) => sameDay(d, now()))}>
                <span class="absolute right-2 -translate-y-[7px] bg-card px-0.5 text-[11px] font-semibold text-primary" style={{ top: `${y(now())}px` }}>{formatTime(now().getTime())}</span>
              </Show>
            </div>
            <For each={cells()}>
              {(day) => (
                <div
                  class={["relative border-l border-rule", { "bg-weekend": isWeekend(day) }]}
                  data-testid="calendar-column"
                  data-date={`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`}
                  onDragOver={accept}
                  onDrop={(e) => dropped(e, timeAt(day, e.clientY - e.currentTarget.getBoundingClientRect().top))}
                >
                  <For each={hours()}>{(h) => <i class="absolute right-0 left-0 h-px bg-rule" style={{ top: `${(h - hours()[0]!) * ROW}px` }} />}</For>
                  <For each={on(day)} keyed={byKey}>
                    {(b) => (
                      <div class="absolute right-1.5 left-1 z-[2]" style={{ top: `${y(new Date(b().dueAt))}px` }}>
                        <div class="rounded-lg shadow-[0_0_0_1px_var(--color-border)]">
                          <Event block={b()} />
                          <div class="flex flex-wrap items-center gap-1 px-1.5 pb-1.5">
                            <For each={b().copies} keyed={byId}>{(c) => <CopyMark publication={c()} />}</For>
                            <Show when={b().copies.filter((c) => c.state === "failed").length}>
                              {(n) => <span class="ml-0.5 text-[11px] font-medium text-destructive">{n()} of {b().copies.length} failed · <a class="underline" href={`/posts/${b().postId}`}>Open</a></span>}
                            </Show>
                          </div>
                        </div>
                      </div>
                    )}
                  </For>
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
            <h2 class="mb-2 text-sm font-semibold">{dayLabel(day, now())}</h2>
            <div class="space-y-1">
              <For each={on(day)} keyed={byKey}>{(b) => <Event block={b()} />}</For>
            </div>
          </section>
        )}
      </For>
    </div>
  )

  return (
    <div class={["flex flex-col", { "h-screen": !narrow() }]}>
      <PageHeader title={title()} finding={facts()}>
        <Button variant="secondary" size="icon" class="text-base" type="button" aria-label="Previous" onClick={() => step(-1)}>‹</Button>
        <Button variant="secondary" type="button" onClick={() => setAnchor(startOfDay(Date.now()))}>Today</Button>
        <Button variant="secondary" size="icon" class="text-base" type="button" aria-label="Next" onClick={() => step(1)}>›</Button>
        <nav class="seg" aria-label="View">
          <a class="seg-item" href="/calendar">Month</a>
          <a class="seg-item" href="/calendar/week">Week</a>
          <a class="seg-item" href="/agenda">Agenda</a>
        </nav>
        <a class={buttonVariants()} href="/compose"><Icon name="compose" />New post</a>
      </PageHeader>
      <PageBody class="flex min-h-0 flex-1 flex-col gap-3">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="mr-1.5 text-xs text-muted-foreground">Show</span>
          <button class={["chip", { "chip-on": filter() === null }]} type="button" onClick={() => setFilter(null)}>All accounts</button>
          <For each={channels()}>
            {(c) => (
              <button class={["chip pl-1", { "chip-on": filter() === c.id }]} type="button" aria-pressed={filter() === c.id ? "true" : "false"} onClick={() => setFilter(filter() === c.id ? null : c.id)}>
                <AccountMark network={c.network} size={16} />
                {c.handle}
              </button>
            )}
          </For>
        </div>
        <Show when={error()}>{(m) => <p class="text-sm text-destructive" role="alert">{m()}</p>}</Show>
        <Show when={narrow()} fallback={<Show when={view() === "month"} fallback={<WeekGrid />}><MonthGrid /></Show>}>
          <DayList />
        </Show>
      </PageBody>
    </div>
  )
}
