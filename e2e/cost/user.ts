import { Schema } from "effect"
import { Created, FRAME_JPEG, PostView, postId, randomJpeg, Waited, type Session, type Tag } from "./client.ts"
import { pageViewsPerSession, type Profile } from "./profiles.ts"

/**
 * One user's compressed day, played through the same requests the web app (apps/web/src) and an agent make.
 *
 * The read mix comes from what the signed-in layout and each page mount (the `query` calls in api.ts and the
 * pages that use them):
 * - load: the sidebar (me, health, channels, upcoming copies, failed, unconfirmed) and the agenda (published, one page
 *   of posts). The tab's socket opening then revalidates every active query once more (events.ts, RECOVER), so a load is
 *   two waves of the same eight reads.
 * - event: one coalesced batch of socket messages revalidates the union of what each event can change (events.ts,
 *   keysFor): an in-flight copy only the upcoming list and posts, a scheduled one every list, a failed, unconfirmed or
 *   published one also channels. A publishing event right after claimed reads nothing. Each `published` event also
 *   reads that publication for the toast.
 * - action: opening the composer reads channels, groups and one page of posts; each autosave revalidates the post
 *   list; scheduling revalidates the publication lists and the post list (api.ts, mutate).
 * - page view: calendar, history or accounts, one every MINUTES_PER_PAGE_VIEW minutes the app is open.
 */

const UPCOMING = "state=scheduled,claimed,publishing,processing"
const CALENDAR = "scheduled,claimed,publishing,processing,published,failed,unconfirmed"
const HOUR = 3_600_000

const READS = {
  me: "/v1/me",
  health: "/v1/health",
  channels: "/v1/channels",
  groups: "/v1/groups",
  upcoming: `/v1/publications?${UPCOMING}&limit=500`,
  failed: "/v1/publications?state=failed&limit=200",
  unconfirmed: "/v1/publications?state=unconfirmed&limit=200",
  published: "/v1/publications?state=published&limit=200",
  posts: "/v1/posts?limit=200",
  history: "/v1/publications?state=published,failed,cancelled&limit=200",
} as const

type Read = keyof typeof READS | "calendar"

const LOAD: ReadonlyArray<Read> = ["me", "health", "channels", "upcoming", "failed", "unconfirmed", "published", "posts"]

/** What one socket event refetches among the live queries (events.ts, keysFor): an in-flight copy only moves between the lists that draw in-flight copies; a failed, unconfirmed or published one may also change its channel. */
const EVENT: ReadonlyArray<Read> = ["upcoming", "failed", "unconfirmed", "published", "posts", "channels"]

const IN_FLIGHT = new Set(["claimed", "publishing", "processing"])

const eventReads = (state: string): ReadonlyArray<Read> =>
  IN_FLIGHT.has(state) ? ["upcoming", "posts"] : ["failed", "unconfirmed", "published"].includes(state) ? EVENT : EVENT.filter((read) => read !== "channels")

const AFTER_SCHEDULE: ReadonlyArray<Read> = ["upcoming", "failed", "unconfirmed", "posts"]
const PAGE_VIEWS: ReadonlyArray<ReadonlyArray<Read>> = [["channels", "groups", "calendar"], ["history", "upcoming"], ["channels", "health", "upcoming", "groups"]]

const FINAL = new Set(["published", "failed", "unconfirmed", "cancelled"])

/** The calendar page asks for a window around now, so its path is made when it is read. */
const pathOf = (read: Read) => (read === "calendar" ? `/v1/publications?from=${Date.now() - 15 * 24 * HOUR}&to=${Date.now() + 15 * 24 * HOUR}&state=${CALENDAR}&limit=500` : READS[read])

/** A browser fires these together. */
const reads = (session: Session, set: ReadonlyArray<Read>, tag: Tag) => Promise.all(set.map((read) => session.call("GET", pathOf(read), tag).then((r) => r.arrayBuffer())))

/** Timer justified: the harness compresses a day into a few minutes by waiting until each step's time. */
const sleepUntil = (at: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, at - Date.now())))

/** A small seeded generator, so a run repeats. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t

  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const SocketEvents = Schema.fromJsonString(Schema.Array(Schema.Struct({ type: Schema.String, state: Schema.optional(Schema.String), publicationId: Schema.optional(Schema.String) })))
const decodeEvents = Schema.decodeUnknownSync(SocketEvents)

/** One agent's wait for a post: from when it started waiting to when every copy was final, over `rounds` wait calls. */
export interface AgentWait {
  readonly startedAt: number
  readonly endedAt: number
  readonly due: number
  readonly rounds: number
}

export interface DayResult {
  readonly waits: ReadonlyArray<AgentWait>
  /** The latest due time of any post this user scheduled (0: none). */
  readonly lastDueAt: number
  readonly expected: number
  readonly finished: number
  readonly wsMessages: number
  /** Milliseconds from each copy's due time to the socket's `published` event for it, for the copies that reported one. */
  readonly publishLatenciesMs: ReadonlyArray<number>
}

/** Onboarding: the user connects the channels they will post to. */
export const onboard = async (session: Session, profile: Profile, index: number) => {
  const channels: Array<string> = []

  for (let c = 0; c < profile.channels; c++) {
    const channel = await session.json(Created, "POST", "/v1/channels/fake", "onboarding", { handle: `cost-${index}-${c}` })

    if (channel) channels.push(channel.id)
  }

  return channels
}

export const playDay = async (base: string, session: Session, profile: Profile, index: number, channels: ReadonlyArray<string>, t0: number): Promise<DayResult> => {
  const random = seeded(index * 7919 + profile.posts)
  const window = profile.windowMs
  const start = t0 + random() * 0.1 * window
  const finals = new Map<string, string>()
  const dueAt = new Map<string, number>()
  const publishedAt = new Map<string, number>()
  const expectedIds = new Set<string>()
  let messages = 0
  let pending: ReturnType<typeof setTimeout> | undefined
  let seenProgress = false
  const wanted = new Set<Read>()
  const claimed = new Set<string>()
  const toasts: Array<Promise<unknown>> = []
  let allDone: (() => void) | undefined
  const done = new Promise<void>((resolve) => (allDone = resolve))
  // Copies are added as posts are scheduled, so "all known copies are final" is only the end of the day once scheduling has stopped.
  let schedulingDone = false
  const check = () => schedulingDone && [...expectedIds].every((id) => FINAL.has(finals.get(id) ?? "")) && allDone?.()

  // SAFETY: Bun's WebSocket takes request headers as its second argument; the Workers typings that tsconfig loads do not know it.
  // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- the constructor type is replaced wholesale; there is no narrower cast to Bun's signature
  const BunWebSocket = WebSocket as unknown as new (url: string, options: { readonly headers: Record<string, string> }) => WebSocket
  const socket = new BunWebSocket(`${base.replace("http", "ws")}/v1/events`, { headers: { cookie: session.cookie, origin: base, "x-meter-tag": "ws-connect", "cf-connecting-ip": session.ip } })

  const opened = new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve()
    socket.onerror = () => reject(new Error("events socket failed"))
  })

  socket.onmessage = (message) => {
    if (message.data === "pong") return
    messages++

    for (const event of decodeEvents(String(message.data))) {
      if (event.type !== "publication" || !event.publicationId || !event.state) {
        for (const read of EVENT) wanted.add(read)
        continue
      }

      finals.set(event.publicationId, event.state)

      if (event.state === "published") publishedAt.set(event.publicationId, Date.now())

      if (event.state === "published") toasts.push(session.call("GET", `/v1/publications/${event.publicationId}`, "tab-event").then((r) => r.arrayBuffer()))
      // A copy's publishing event draws the same as its claimed one, so the web app does not refetch for it (events.ts, keysOf).
      const unchanged = event.state === "publishing" && claimed.delete(event.publicationId)

      if (event.state === "claimed") claimed.add(event.publicationId)
      else claimed.delete(event.publicationId)

      if (unchanged) continue

      for (const read of eventReads(event.state)) wanted.add(read)

      if (event.state !== "scheduled") seenProgress = true
    }

    check()

    // Timer justified: the web app coalesces a burst of events into one refetch after 100 ms (events.ts, COALESCE_MS).
    if (pending === undefined && wanted.size > 0) {
      pending = setTimeout(() => {
        pending = undefined
        // A schedule's own announcement reaches a tab that is certainly open; progress events reach it only when it is.
        const tag: Tag = seenProgress ? "tab-event" : "tab-own"
        const set = [...wanted]
        seenProgress = false
        wanted.clear()
        toasts.push(reads(session, set, tag))
      }, 100)
    }
  }

  let giveUp: ReturnType<typeof setTimeout> | undefined

  try {
    await sleepUntil(start)
    await opened

    // Sessions: each is a load (two waves) plus page views; they are spread over the day.
    const sessionTask = (async () => {
      for (let s = 0; s < profile.sessions; s++) {
        await sleepUntil(start + ((s + 0.3) / profile.sessions) * 0.8 * window)
        await reads(session, LOAD, "tab-load")
        await reads(session, LOAD, "tab-load")

        for (let v = 0; v < pageViewsPerSession(profile); v++) await reads(session, PAGE_VIEWS[(s + v) % PAGE_VIEWS.length]!, "tab-load")
      }
    })()

    const agents: Array<Promise<void>> = []
    const waits: Array<AgentWait> = []
    let images = 0

    const postTask = (async () => {
      for (let k = 0; k < profile.posts; k++) {
        await sleepUntil(start + 0.02 * window + (k / profile.posts) * 0.25 * window)
        const id = postId()
        await reads(session, ["channels", "groups", "posts"], "tab-action")
        const body = `Cost run, user ${index}, post ${k}: a short note about the day's work.`
        const draft = await session.json(PostView, "POST", "/v1/posts", "action", { id, body, channelIds: channels })
        await reads(session, ["posts"], "tab-action")

        if (!draft) continue
        let media: ReadonlyArray<{ readonly assetId: string; readonly alt: string | undefined }> = []

        if (profile.imageEvery > 0 && (k + 1) % profile.imageEvery === 0) {
          images++
          // The composer re-encodes every image to a JPEG before it uploads one.
          const upload = await session.call("POST", "/v1/media", "action", randomJpeg(), "image/jpeg")
          const asset = upload.ok ? Schema.decodeUnknownSync(Created)(await upload.json()) : undefined
          // Every describeEvery-th image has no caption, so the composer asks for alt text as soon as it is uploaded, sending its own small JPEG of the image.
          const described = profile.describeEvery > 0 && images % profile.describeEvery === 0
          let alt: string | undefined = "A photo from the day"

          if (asset && described) {
            const answer = await session.call("POST", `/v1/media/${asset.id}/describe`, "action", FRAME_JPEG, "image/jpeg")
            alt = answer.ok ? Schema.decodeUnknownSync(Schema.Struct({ alt: Schema.String }))(await answer.json()).alt : undefined
          }

          if (asset) media = [{ assetId: asset.id, alt }]
        }

        const edited = await session.json(PostView, "PATCH", `/v1/posts/${id}`, "action", { body: `${body} More detail.`, channelIds: channels, media, expectedRevision: draft.revision })
        await reads(session, ["posts"], "tab-action")

        if (!edited) continue

        const due = Math.max(Date.now() + 40_000, start + 0.45 * window + ((k + random()) / profile.posts) * 0.5 * window)

        const scheduled = await session.json(PostView, "PATCH", `/v1/posts/${id}`, "action", {
          body: `${body} More detail.`,
          channelIds: channels,
          media,
          expectedRevision: edited.revision,
          schedule: { channelIds: channels, dueAt: Math.round(due) },
        })

        await reads(session, AFTER_SCHEDULE, "tab-action")

        if (!scheduled) continue

        const ids = scheduled.publications.map((publication) => publication.id)

        for (const publication of ids) {
          expectedIds.add(publication)
          dueAt.set(publication, Math.round(due))
        }

        if (profile.agent) {
          agents.push((async () => {
            // An agent starts waiting shortly before the post is due and repeats until its copies are done (25 s is the endpoint's longest wait).
            await sleepUntil(due - profile.agentLeadMs)
            const startedAt = Date.now()
            let rounds = 0

            for (;;) {
              rounds++
              const result = await session.json(Waited, "POST", "/v1/publications/wait", "agent", { ids, timeoutMs: 25_000, view: "brief" })

              if (!result || result.done) break
            }

            waits.push({ startedAt, endedAt: Date.now(), due: Math.round(due), rounds })
          })())
        }
      }
    })()

    await Promise.all([sessionTask, postTask])
    schedulingDone = true
    // Publications that finish while the user is composing are caught by the events; one that finished before its id was known is read once.
    // Timer justified: a publication that never finishes must not hang the run; cleared below.
    giveUp = setTimeout(() => allDone?.(), window + 120_000)
    check()
    await done
    // Timer justified: lets the last coalesced refetch (100 ms) start, so it belongs to the day and not to what follows.
    await new Promise((resolve) => setTimeout(resolve, 150))
    await Promise.all([...agents, ...toasts])

    const publishLatenciesMs = [...dueAt].flatMap(([id, due]) => (publishedAt.has(id) ? [publishedAt.get(id)! - due] : []))

    return { waits, lastDueAt: Math.max(0, ...dueAt.values()), expected: expectedIds.size, finished: [...expectedIds].filter((id) => finals.get(id) === "published").length, wsMessages: messages, publishLatenciesMs }
  } finally {
    // On the error path too: a left-over timer or socket would keep the whole harness process alive.
    clearTimeout(pending)
    clearTimeout(giveUp)
    socket.close()
  }
}
