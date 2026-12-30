import { TooManyRequests } from "@postjr/domain/api"
import { TRIAL_DAYS, TRIAL_GATE_MESSAGE, TRIAL_POSTS_MESSAGE, TRIAL_POSTS_PER_DAY } from "@postjr/domain/billing"
import { type Network, rulesFor, sendsParts, TIKTOK_INBOX_DRAFTS } from "@postjr/domain/networks"
import { Effect } from "effect"
import { isEntitled, trialOf } from "./billing.ts"
import type { ChannelRow } from "./channels.ts"
import { all, first } from "./db.ts"
import { DAY_MS, limits, postsPerDayFor, secondsUntil, waitWords } from "./limits.ts"
import { BY_STATE_SQL } from "./publisher/held.ts"

/**
 * The abuse limits on posts (docs/research/abuse-limits-plan.md): how many a workspace may create in a day, how many
 * one account and all of a workspace's X accounts may send in any 24 hours, and how many may wait to go out.
 */

const count = (n: number) => n.toLocaleString("en-US")

/** The workspace's posts created in the last 24 hours (drafts and scheduled alike) against its day's number; a workspace with no plan has the smaller one. */
const postDay = (workspaceId: string) =>
  Effect.gen(function* () {
    const now = Date.now()
    const planned = yield* isEntitled(workspaceId)
    const used = (yield* first<{ n: number; oldest: number | null }>("SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM post WHERE workspace_id = ?1 AND created_at > ?2", workspaceId, now - DAY_MS))!

    return { now, planned, cap: planned ? limits.postsPerDay : limits.postsPerDayNoPlan, used: used.n, retryAfter: secondsUntil((used.oldest ?? now) + DAY_MS, now) }
  })

/** How many more posts the workspace may create now. */
export const postsLeft = (workspaceId: string) => Effect.map(postDay(workspaceId), (day) => Math.max(0, day.cap - day.used))

/**
 * Refuses a workspace that has already made its day's posts. A post that already exists is never counted again:
 * callers ask only for ones they are about to insert.
 */
export const requirePostRoom = (workspaceId: string, adding: number) =>
  Effect.gen(function* () {
    const day = yield* postDay(workspaceId)

    if (day.used + adding <= day.cap) return
    const { retryAfter } = day

    const message = day.planned
      ? `This workspace has made ${count(day.used)} posts in the last 24 hours. Try again in ${waitWords(retryAfter)}.`
      : `Without a plan you can make ${count(day.cap)} posts a day. Start your ${TRIAL_DAYS}-day free trial to make more, or try again in ${waitWords(retryAfter)}.`

    return yield* new TooManyRequests({ message, retryAfter })
  })

type Target = Pick<ChannelRow, "id" | "network" | "handle">

/** The copies of other posts due on `dueAt`'s UTC day, counted up to the trial's end, so a copy due after it is never counted and never refused. */
export const trialDayCopies = (workspaceId: string, dueAt: number, trialEnd: number, exceptPostId: string) =>
  Effect.map(
    first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM publication WHERE workspace_id = ?1 AND post_id <> ?2 AND state NOT IN ('cancelled', 'failed') AND due_at >= ?3 AND due_at < ?4",
      workspaceId, exceptPostId, Math.floor(dueAt / DAY_MS) * DAY_MS, Math.min((Math.floor(dueAt / DAY_MS) + 1) * DAY_MS, trialEnd),
    ),
    (row) => row!.n,
  )

/** What scheduling would break: one message list per channel (the shape the composer marks accounts with), and what no channel owns: the trial's day, or the waiting limit. */
export interface ScheduleLimits {
  readonly channels: Readonly<Record<string, ReadonlyArray<string>>>
  readonly schedule: string | null
  /** Per channel, things worth knowing that do not stop the schedule. */
  readonly notes: Readonly<Record<string, ReadonlyArray<string>>>
}

/**
 * Per TikTok channel in `ids`, the drafts PostJr sent or has waiting to send to its inbox in the 24 hours ending at `dueAt`, except
 * those of `postId` (its copy is replaced). Failed and cancelled copies never reached the inbox, and a draft marked deleted is gone from it.
 * The rows come from the (workspace, due time) index; the published time is read from what that range holds.
 */
const inboxDrafts = (workspaceId: string, postId: string, ids: ReadonlyArray<string>, dueAt: number) =>
  Effect.map(
    all<{ channel_id: string; n: number }>(
      `SELECT channel_id, COUNT(*) AS n FROM publication
       WHERE workspace_id = ?1 AND post_id <> ?2 AND due_at > ?3 AND due_at < ?4 AND channel_id IN (SELECT value FROM json_each(?5))
         AND ((state = 'published' AND inbox = 1 AND deletion IS NULL AND published_at > ?6 AND published_at <= ?7)
           OR (state IN ('scheduled', 'claimed', 'publishing', 'processing') AND json_extract(snapshot_json, '$.settings.tiktok.mode') = 'inbox' AND due_at > ?6 AND due_at <= ?7))
       GROUP BY channel_id`,
      workspaceId, postId, dueAt - 3 * DAY_MS, dueAt + DAY_MS, JSON.stringify(ids), dueAt - DAY_MS, dueAt,
    ),
    (rows) => new Map(rows.map((row) => [row.channel_id, row.n])),
  )

/**
 * Checks a schedule against the 24 hours on both sides of its time: a steady poster reaches an account's cap at about
 * half of it a day, which is what makes "no more than N in any 24 hours" true when posts are scheduled out of order.
 * `postId` is left out of every count, because its old copies are cancelled by the same batch. A thread counts each part.
 * It is a read before the write, so schedules in flight at once can pass the cap together by that many calls.
 */
export const scheduleLimits = (o: { readonly workspaceId: string; readonly postId?: string; readonly targets: ReadonlyArray<Target>; readonly dueAt: number; readonly threadParts: number; readonly gated?: ReadonlyArray<string>; readonly inbox?: ReadonlyArray<string> }) =>
  Effect.gen(function* () {
    const own = o.postId ?? ""

    const used = yield* all<{ channel_id: string; network: Network; units: number }>(
      `SELECT p.channel_id, c.network, SUM(1 + coalesce(json_array_length(p.snapshot_json, '$.thread'), 0)) AS units
       FROM publication p JOIN channel c ON c.id = p.channel_id
       WHERE p.workspace_id = ?1 AND p.post_id <> ?2 AND p.state NOT IN ('cancelled', 'failed') AND p.due_at > ?3 AND p.due_at < ?4
       GROUP BY p.channel_id`,
      o.workspaceId, own, o.dueAt - DAY_MS, o.dueAt + DAY_MS,
    )

    const perChannel = new Map(used.map((row) => [row.channel_id, row.units]))
    const channels: Record<string, Array<string>> = {}
    const problem = (id: string, message: string) => (channels[id] ??= []).push(message)
    const unitsOf = (network: Network) => 1 + (sendsParts(network) ? o.threadParts : 0)

    for (const target of o.targets) {
      const cap = postsPerDayFor(target.network)
      const existing = perChannel.get(target.id) ?? 0

      if (existing + unitsOf(target.network) > cap) {
        problem(target.id, `This ${rulesFor(target.network).label} account already has ${count(existing)} posts in the 24 hours around this time. Choose another time or account.`)
      }
    }

    const trial = yield* trialOf(o.workspaceId)

    // The trial's UTC day: copies due that day, counted up to the trial's end, so a copy due after it is never counted and never refused.
    const trialDay = trial && o.dueAt < trial.end ? yield* trialDayCopies(o.workspaceId, o.dueAt, trial.end, own) : null

    // X is not read during the trial, and a part that waits for likes or replies is a read: it starts with the plan.
    if (trial && o.dueAt < trial.end) {
      for (const id of o.gated ?? []) problem(id, TRIAL_GATE_MESSAGE)
    }

    // Networks that cost the instance something per post (X's credits, YouTube's shared upload quota) also have a workspace-wide cap.
    const workspaceCaps = [
      { network: "x", noun: "X posts", to: "X accounts", cap: limits.xPerDay, trialCap: limits.xPerDayTrial },
      { network: "youtube", noun: "YouTube Shorts", to: "YouTube channels", cap: limits.youtubePerDay, trialCap: limits.youtubePerDayTrial },
      { network: "pinterest", noun: "Pins", to: "Pinterest accounts", cap: limits.pinterestPerDay, trialCap: limits.pinterestPerDayTrial },
    ] as const

    for (const capped of workspaceCaps) {
      const cappedTargets = o.targets.filter((t) => t.network === capped.network)

      if (cappedTargets.length === 0) continue
      const cap = trial ? capped.trialCap : capped.cap
      const existing = used.filter((row) => row.network === capped.network).reduce((sum, row) => sum + row.units, 0)

      if (existing + cappedTargets.length * unitsOf(capped.network) > cap) {
        const message = `This workspace already has ${count(existing)} ${capped.noun} in the 24 hours around this time, and ${trial ? "during the free trial it" : "it"} can send ${count(cap)} to ${capped.to} in a day. Choose another time.`

        for (const target of cappedTargets) problem(target.id, message)
      }
    }

    // A sixth draft is not refused: TikTok may still have room, and PostJr tries again by itself if it has none.
    const notes: Record<string, Array<string>> = {}
    const drafts = o.inbox?.length ? yield* inboxDrafts(o.workspaceId, own, o.inbox, o.dueAt) : new Map<string, number>()

    for (const id of o.inbox ?? []) {
      const next = (drafts.get(id) ?? 0) + 1

      if (next > TIKTOK_INBOX_DRAFTS) {
        notes[id] = [`This would make ${next} drafts sent from PostJr to this account in 24 hours. TikTok keeps at most ${TIKTOK_INBOX_DRAFTS} unfinished drafts from apps: if ${TIKTOK_INBOX_DRAFTS} are still unfinished in TikTok, TikTok refuses it and PostJr tries again a day later.`]
      }
    }

    const waiting = (yield* first<{ n: number }>(`SELECT COUNT(*) AS n FROM publication WHERE workspace_id = ?1 AND ${BY_STATE_SQL} AND state = 'scheduled' AND post_id <> ?2`, o.workspaceId, own))!.n

    return {
      channels,
      notes,
      schedule: trialDay !== null && trialDay + o.targets.length > TRIAL_POSTS_PER_DAY
        ? TRIAL_POSTS_MESSAGE
        : waiting + o.targets.length > limits.postsWaiting
          ? `This workspace has ${count(waiting)} posts waiting to go out. Cancel some, or wait for some to publish, then schedule more.`
          : null,
    } satisfies ScheduleLimits
  })
