import type { Publication } from "@postjr/domain/api"
import { deadlineOf, type DeadlineRow, earliest } from "@postjr/domain/deadline"
import { DurableObject } from "cloudflare:workers"
import { Effect } from "effect"
import { all } from "./db.ts"
import { env, type Env } from "./env.ts"
import { checkDueFeeds } from "./feed-check.ts"
import { meterObject, meterStorage } from "./meter.ts"
import { catchUp, type ChangedRow, HELD_SQL, MIN_GAP_MS } from "./publisher/due.ts"
import type { TestTimings } from "./test-timings.ts"
import { emitDeleted, emitPublications, EVENT_STATES } from "./webhook-events.ts"

/** What the browser hears: one publication changed, a post was deleted, or a reviewer commented or decided. It refetches; D1 stays the source of truth. */
export type WorkspaceEvent =
  | { readonly type: "publication"; readonly publicationId: string; readonly postId: string; readonly state: Publication["state"]; readonly at: number }
  | { readonly type: "post-removed"; readonly postId: string; readonly at: number }
  | { readonly type: "billing"; readonly at: number }
  | { readonly type: "channels"; readonly at: number }
  | { readonly type: "build"; readonly id: string }
  | { readonly type: "open"; readonly changedAt: number; readonly now: number }
  | { readonly type: "review"; readonly postId: string; readonly kind: "comment" | "approved" | "changes_requested"; readonly author: string; readonly at: number }

/** How long a failed alarm waits before its first retry; each next one waits twice as long, up to ALARM_RETRY_MAX_MS. */
const ALARM_RETRY_MS = 60_000

const ALARM_RETRY_MAX_MS = 15 * 60_000

/**
 * Failed alarms in a row after which the workspace stops retrying. Its work then waits for the next thing that arms it (an
 * announcement, or the daily run's re-arm) and for the daily run's own catch-up, which claims what is due in every workspace.
 * That keeps a row that always fails from retrying forever, and loses no due publication.
 */
const ALARM_GIVE_UP_AFTER = 6

/** Production always uses ALARM_RETRY_MS; only an instance wired to the fake network can shorten it. */
const alarmRetryMs = () => (env.FAKE_PROVIDER_URL && env.FAKE_ALARM_RETRY_MS ? Number(env.FAKE_ALARM_RETRY_MS) : ALARM_RETRY_MS)

/** Storage key of the count of failed alarms in a row. */
const FAILURES_KEY = "alarmFailures"

const TEST_TIMINGS_KEY = "testTimings"

/** Storage key of when the last event was announced; a socket's first message reports it. */
const CHANGED_KEY = "changedAt"

/**
 * Longer than any request takes from arming to its commit. A wake-up armed
 * before a commit is never set sooner than this, so it cannot fire and finish
 * before the row it is for exists; until it passes, the arm is also kept
 * here, so another alarm running in that window cannot forget it.
 */
const COMMIT_MARGIN_MS = 60_000

/** A wake-up armed before its commit: when to wake, and when D1 surely holds the row. */
interface Intent {
  readonly wakeAt: number
  readonly committedBy: number
}

/** Longest an events socket lives before it must reconnect and pass the auth check again. */
const MAX_SOCKET_AGE_MS = 60 * 60 * 1000

const toEvent = (r: ChangedRow): WorkspaceEvent => ({ type: "publication", publicationId: r.id, postId: r.post_id, state: r.state, at: r.updated_at })

/**
 * One per workspace. Holds the owner's browser tabs as hibernatable
 * WebSockets and forwards each publication change to all of them the moment
 * it is committed. While no event arrives the object hibernates and costs
 * nothing; pings are answered by the runtime without waking it.
 *
 * It also holds the workspace's alarm, set to the earliest deadline in D1 (a
 * due post, a lease, an overdue check, a stalled deletion, a feed check).
 * Every change that creates a deadline is announced here with it, so the
 * alarm fires at that moment instead of anything polling.
 */
export class WorkspaceEvents extends DurableObject<Env> {
  #waiters = new Map<string, { readonly publicationIds: ReadonlySet<string>; changed: boolean; resolve?: (event: boolean) => void }>()

  readonly #storage: DurableObjectStorage

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.#storage = meterStorage(ctx.storage, ctx.id.name)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 })
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({ openedAt: Date.now() })

    // A browser cannot read the headers of a socket upgrade, and a phone's tab reconnects on return, so the build goes in the first message.
    if (this.env.BUILD_ID) server.send(JSON.stringify([{ type: "build", id: this.env.BUILD_ID } satisfies WorkspaceEvent]))

    // A page's reads can finish before this socket opens, and a change in that gap sends no event. The page compares this with when it started; `now` lets it do so on this clock, not its own.
    const changedAt = (await this.#storage.get<number>(CHANGED_KEY)) ?? 0
    server.send(JSON.stringify([{ type: "open", changedAt, now: Date.now() } satisfies WorkspaceEvent]))

    return new Response(null, { status: 101, webSocket: client })
  }

  /**
   * RPC from the publisher and the API after each committed change. Sockets
   * are authorized only when they open, so any older than MAX_SOCKET_AGE_MS
   * are closed instead; the tab reconnects, which checks the session again.
   */
  async notify(events: ReadonlyArray<WorkspaceEvent>, wakeAt?: number): Promise<void> {
    if (events.length > 0) {
      await this.#storage.put(CHANGED_KEY, Date.now())
      this.#send(events)

      const changed = new Set(events.flatMap((item) => item.type === "publication" ? [item.publicationId] : []))

      for (const waiter of this.#waiters.values()) {
        if (changed.size > 0 && [...waiter.publicationIds].some((id) => changed.has(id))) {
          waiter.changed = true
          waiter.resolve?.(true)
        }
      }
    }

    if (wakeAt !== undefined) await this.#wakeBy(wakeAt)
  }

  /** Holds one RPC open while the Worker rereads D1, so the DO stays active with its subscription installed. */
  async waitForEvent(id: string, publicationIds: ReadonlyArray<string>, timeoutMs: number): Promise<boolean> {
    let resolve!: (event: boolean) => void
    const event = new Promise<boolean>((done) => { resolve = done })
    const waiter = { publicationIds: new Set(publicationIds), changed: false, resolve }

    this.#waiters.set(id, waiter)

    // The HTTP request is deliberately capped at 25 seconds, and this timer is
    // cleared below whether an event arrives, the deadline expires, or the RPC is cancelled.
    const timer = setTimeout(() => resolve(false), timeoutMs)

    try {
      return await event
    } finally {
      clearTimeout(timer)
      this.#waiters.delete(id)
    }
  }

  cancelWait(id: string): void {
    this.#waiters.get(id)?.resolve?.(false)
  }

  /**
   * Claims and recovers what is due in this workspace, tells its tabs, checks
   * its due feeds, and arms the next deadline. If the work fails (D1 down, a queue error) it tries
   * again after a wait that doubles from a minute to a quarter of an hour, instead of letting the runtime's six
   * immediate retries run out, and stops after ALARM_GIVE_UP_AFTER failures in a row: see there.
   */
  override async alarm(): Promise<void> {
    await this.#run(Date.now())
  }

  /**
   * Local end-to-end runs only: runs the alarm's work as if the clock read `time` (by default the time the alarm is armed
   * for), so a spec moves to a deadline instead of waiting for it. It answers the alarm armed afterwards.
   */
  async testAlarm(time?: number): Promise<{ readonly ranAt: number; readonly armed: number | null }> {
    if (!this.env.FAKE_PROVIDER_URL) throw new Error("testAlarm is for local end-to-end runs")
    const ranAt = time ?? (await this.#storage.getAlarm()) ?? Date.now()
    // A real alarm is spent when it fires; without this the old deadline would stay armed and win over the next one.
    await this.#storage.deleteAlarm()
    await this.#run(ranAt)

    return { ranAt, armed: await this.#storage.getAlarm() }
  }

  /** Local end-to-end runs only: when the alarm is armed, as the specs read it to move there. */
  async armedAlarm(): Promise<number | null> {
    if (!this.env.FAKE_PROVIDER_URL) throw new Error("armedAlarm is for local end-to-end runs")

    return this.#storage.getAlarm()
  }

  /** Local end-to-end runs only: sets the waits of this workspace (see test-timings.ts), replacing any set before. */
  async setTestTimings(timings: TestTimings): Promise<void> {
    if (!this.env.FAKE_PROVIDER_URL) throw new Error("setTestTimings is for local end-to-end runs")
    await this.#storage.put(TEST_TIMINGS_KEY, timings)
  }

  /** The waits set by setTestTimings. Production reads no storage for them: nothing is ever set there. */
  async testTimings(): Promise<TestTimings> {
    if (!this.env.FAKE_PROVIDER_URL) return {}

    return (await this.#storage.get<TestTimings>(TEST_TIMINGS_KEY)) ?? {}
  }

  /**
   * Local end-to-end runs only: whether nothing this workspace owns can still run. True when the alarm is unarmed or armed for later
   * and no copy is claimed or publishing, none waits on a look or check that is already due, and no deletion is pending. Work armed
   * for a later time is future work, which a spec moves to with the alarm routes.
   */
  async idle(): Promise<boolean> {
    if (!this.env.FAKE_PROVIDER_URL) throw new Error("idle is for local end-to-end runs")
    const now = Date.now()
    const alarm = await this.#storage.getAlarm()

    if (alarm !== null && alarm <= now) return false

    const busy = await this.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM publication WHERE workspace_id = ?1 AND (
         state IN ('claimed', 'publishing') OR deletion = 'pending' OR (state IN ('processing', 'unconfirmed') AND next_check_at <= ?2))`,
    ).bind(this.ctx.id.name, now).first<{ n: number }>()

    return busy?.n === 0
  }

  async #run(now: number): Promise<void> {
    const workspaceId = this.ctx.id.name

    if (!workspaceId) return console.error("workspace alarm without a name")

    try {
      const { changed, next } = await Effect.runPromise(catchUp(now, workspaceId, await this.testTimings()))
      // What the sweep ended (an expired unconfirmed copy, a stuck publish) is told to the owner's endpoints like any other ending.
      await Effect.runPromise(emitEndings(changed))
      // Publications are claimed and queued above, so the feed reads below, which take seconds, never delay one.
      await this.notify(changed.map(toEvent))
      const nextFeed = await Effect.runPromise(checkDueFeeds(workspaceId, now))
      // Arms whose commits may still be on the way are not in D1 yet; keep them.
      const pending = await this.#pendingIntents(now)
      const wakeAt = Math.min(next ?? Infinity, nextFeed ?? Infinity, ...pending.map((i) => i.wakeAt))
      await this.notify([], Number.isFinite(wakeAt) ? Math.max(wakeAt, now + MIN_GAP_MS) : undefined)

      if (await this.#storage.get(FAILURES_KEY)) await this.#storage.delete(FAILURES_KEY)
    } catch (error) {
      const failures = ((await this.#storage.get<number>(FAILURES_KEY)) ?? 0) + 1
      await this.#storage.put(FAILURES_KEY, failures)

      if (failures >= ALARM_GIVE_UP_AFTER) return console.error(`workspace alarm failed ${failures} times in a row; it waits for the daily run`, error)
      const wait = Math.min(((await this.testTimings()).alarmRetryMs ?? alarmRetryMs()) * 2 ** (failures - 1), ALARM_RETRY_MAX_MS)
      console.error(`workspace alarm failed ${failures} times in a row; trying again in ${Math.round(wait / 1000)} seconds`, error)
      await this.#wakeBy(now + wait)
    }
  }

  /** RPC before a commit that creates a deadline at `at`; see COMMIT_MARGIN_MS. */
  async armBefore(at: number): Promise<void> {
    const now = Date.now()
    const intent: Intent = { wakeAt: Math.max(at, now + COMMIT_MARGIN_MS), committedBy: now + COMMIT_MARGIN_MS }
    await this.#storage.put("intents", [...(await this.#pendingIntents()), intent])
    await this.#wakeBy(intent.wakeAt)
  }

  /** Arms made within the commit margin; older ones are in D1 and drop out. */
  async #pendingIntents(now = Date.now()): Promise<ReadonlyArray<Intent>> {
    return ((await this.#storage.get<ReadonlyArray<Intent>>("intents")) ?? []).filter((i) => i.committedBy > now)
  }

  /** Moves the alarm earlier, never later: a later deadline means an earlier one still waits. */
  async #wakeBy(at: number): Promise<void> {
    const current = await this.#storage.getAlarm()

    if (current === null || at < current) await this.#storage.setAlarm(at)
  }

  #send(events: ReadonlyArray<WorkspaceEvent>): void {
    const data = JSON.stringify(events)
    const now = Date.now()

    for (const socket of this.ctx.getWebSockets()) {
      try {
        // SAFETY: the attachment is what fetch() above serialized when the socket was accepted.
        const { openedAt } = (socket.deserializeAttachment() ?? { openedAt: 0 }) as { openedAt: number }

        if (now - openedAt > MAX_SOCKET_AGE_MS) socket.close(4001, "Reauthenticate")
        else socket.send(data)
      } catch {
        // The socket is closing; its tab reconnects and refetches.
      }
    }
  }
}

meterObject(WorkspaceEvents.prototype, ["fetch", "notify", "waitForEvent", "cancelWait", "armBefore", "alarm"])

/**
 * Sends events to one workspace's open tabs and arms its alarm. It never
 * fails its caller: a lost event costs one stale view until the next
 * reconnect. Deadlines are armed before their commit (armBefore), so a lost
 * wake-up here only delays work until the workspace's next alarm.
 */
const notify = (workspaceId: string, events: ReadonlyArray<WorkspaceEvent>, wakeAt?: number) =>
  Effect.tryPromise(() => env.EVENTS.getByName(workspaceId).notify(events, wakeAt)).pipe(
    Effect.timeout("2 seconds"),
    Effect.catchCause((cause) => Effect.sync(() => console.warn("announce failed", cause))),
  )

/** The webhook events for the publications among `rows` that reached a state with one. Every path that commits a publication's ending goes through here, so none can skip its webhook. */
export const emitEndings = (rows: ReadonlyArray<Pick<ChangedRow, "id" | "state">>) =>
  emitPublications(rows.flatMap((r) => (EVENT_STATES.has(r.state) ? [r.id] : [])))

/** Tells open tabs that these publications changed, and arms the alarm at their next deadline. Call it after the change is committed. */
export const announce = (publicationIds: ReadonlyArray<string>) =>
  publicationIds.length === 0
    ? Effect.void
    : Effect.gen(function* () {
        const rows = yield* all<ChangedRow & DeadlineRow>(
          `SELECT id, workspace_id, post_id, state, updated_at, due_at, lease_until, next_check_at, deletion, deletion_requested_at, ${HELD_SQL} AS held
           FROM publication WHERE id IN (SELECT value FROM json_each(?1))`,
          JSON.stringify([...new Set(publicationIds)]),
        )

        yield* announceRows(rows)
      }).pipe(Effect.catchCause((cause) => Effect.sync(() => console.warn("announce failed", cause))))

/** `announce` for a caller that has just read the rows. */
export const announceRows = (rows: ReadonlyArray<ChangedRow & DeadlineRow>) =>
  Effect.gen(function* () {
    // The publisher announces after every message, so this sees the same state again; an event is made once (webhook-events.ts).
    yield* emitEndings(rows)

    yield* Effect.forEach(
      Map.groupBy(rows, (r) => r.workspace_id),
      ([workspaceId, items]) => notify(workspaceId, items.map(toEvent), earliest(items.map(deadlineOf)) ?? undefined),
      { concurrency: "unbounded", discard: true },
    )
  }).pipe(Effect.catchCause((cause) => Effect.sync(() => console.warn("announce failed", cause))))

/** Arms a workspace's alarm without telling its tabs anything; a failure is only logged. */
export const arm = (workspaceId: string, at: number) => notify(workspaceId, [], at)

/**
 * Arms a workspace's alarm before a commit that creates a deadline, and fails
 * (500, so the client retries) if it cannot. Arming first means a commit is
 * never left without its wake-up; if the commit then fails, the alarm finds
 * nothing to do. It wakes no sooner than COMMIT_MARGIN_MS from now: a post due
 * now is claimed by its own request, and this is the fallback. The announce
 * after the commit arms the exact deadline and tells open tabs.
 */
export const armBefore = (workspaceId: string, at: number) =>
  Effect.tryPromise(() => env.EVENTS.getByName(workspaceId).armBefore(at)).pipe(Effect.timeout("2 seconds"), Effect.orDie)

/** Tells open tabs that a reviewer commented on a post or decided on it. */
export const announceReview = (workspaceId: string, event: Omit<Extract<WorkspaceEvent, { type: "review" }>, "type" | "at">) =>
  notify(workspaceId, [{ type: "review", ...event, at: Date.now() }])

/** Tells open tabs that the workspace's plan changed, so they read it again. */
export const announceBilling = (workspaceId: string) => notify(workspaceId, [{ type: "billing", at: Date.now() }])

/** Tells open tabs that a channel appeared or changed outside any request of theirs (Telegram's webhook), so they read the channels again. */
export const announceChannels = (workspaceId: string) => notify(workspaceId, [{ type: "channels", at: Date.now() }])

/** Tells open tabs that these posts were deleted. Their rows are gone, so the caller names them. */
export const announceRemoved = (workspaceId: string, postIds: ReadonlyArray<string>) =>
  postIds.length === 0
    ? Effect.void
    : Effect.andThen(emitDeleted(workspaceId, postIds), notify(workspaceId, postIds.map((postId) => ({ type: "post-removed" as const, postId, at: Date.now() }))))
