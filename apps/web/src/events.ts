import { Option, Schema } from "effect"
import { onCleanup } from "solid-js"
import { api, IN_FLIGHT_LISTS } from "./api.ts"
import { noteBuild } from "./build.ts"
import { isInFlight } from "./format.ts"
import { readBefore, refresh, setLive } from "./freshness.ts"
import { departed, toast } from "./ui/toast.tsx"

/** What a publication event can change. */
const KEYS = ["publications", "post", "posts", "channels", "groups", "review", "billing", "analytics"]

/** After a reconnect or a return to the tab anything may have failed meanwhile, including the sidebar's "me" and "health": all of it refetches, so failed areas recover together. */
const RECOVER = [...KEYS, "me", "health"]

/** Events that arrive together (one batch finishing) cause one refetch. */
const COALESCE_MS = 100

/** Keeps intermediaries from closing an idle socket. The server answers without waking up. */
const PING_MS = 30_000

/** The longest first wait. Every deploy closes every socket at once, so each tab waits a random part of its turn instead of all returning together. */
const FIRST_BACKOFF_MS = 4_000
const MAX_BACKOFF_MS = 30_000

/**
 * A tab hidden for less than this keeps its data: its socket stayed open and
 * delivered every event. Past it, browsers freeze background tabs and phones
 * drop their sockets without a close event, so a return refetches everything.
 */
const HIDDEN_RECOVER_MS = 5 * 60_000

/** A copy changed state (apps/worker/src/events.ts, WorkspaceEvent). */
const Changed = Schema.Struct({ type: Schema.Literal("publication"), state: Schema.String, publicationId: Schema.String })
const isChanged = Schema.is(Changed)

/** The Worker's build id (apps/worker/src/events.ts). */
const Build = Schema.Struct({ type: Schema.Literal("build"), id: Schema.String })
const isBuild = Schema.is(Build)

/** When the workspace last announced an event, and the Worker's clock (apps/worker/src/events.ts). */
const Opened = Schema.Struct({ type: Schema.Literal("open"), changedAt: Schema.Finite, now: Schema.Finite })
const isOpened = Schema.is(Opened)

/** The views a copy's new state can change. Copies move to an in-flight state from scheduled, never from failed, unconfirmed or published, so only the lists that draw in-flight copies, the posts and the open post or review can differ. */
const IN_FLIGHT_KEYS = [...IN_FLIGHT_LISTS, "post", "posts", "review"]

/** A copy that was scheduled again, or that settled: any publication list can gain or lose it. */
const SETTLED_KEYS = ["publications", "post", "posts", "review", "analytics"]

/** A copy that failed, went unconfirmed or published may have turned its channel to needing a reconnect (a failed deletion does so on a published one). */
const CHANNEL_KEYS = [...SETTLED_KEYS, "channels"]

const keysFor = (state: string) => (isInFlight(state) ? IN_FLIGHT_KEYS : ["failed", "unconfirmed", "published"].includes(state) ? CHANNEL_KEYS : SETTLED_KEYS)

/** A reviewer commented on a post or decided on it. */
const Reviewed = Schema.Struct({ type: Schema.Literal("review"), postId: Schema.String, kind: Schema.Literals(["comment", "approved", "changes_requested"]), author: Schema.String })
const isReviewed = Schema.is(Reviewed)

const REVIEW_TITLES = { comment: "commented", approved: "approved", changes_requested: "asked for changes" } as const

/** The server sends a JSON array of events in each message; anything else reads as none. */
const eventsOf = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Unknown)))



/** The departure toast is a courtesy: if the copy cannot be read, the refetch still shows it. */
const announce = (id: string) => api.publication(id).then(departed, () => undefined)

/**
 * Listens for publication changes on /v1/events and refetches the affected
 * views as each one arrives, so every publication shows its own result the
 * moment it finishes. While the socket is open, reads stay cached until an
 * event names them (freshness.ts); everything refetches after a reconnect and
 * after a tab returns from a long absence. Call once inside the signed-in layout.
 */
export const useLiveEvents = () => {
  let socket: WebSocket | undefined
  let ping: ReturnType<typeof setInterval> | undefined
  let pending: ReturnType<typeof setTimeout> | undefined
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let closed = false
  /** True until a socket has delivered its "open" message. */
  let firstOpen = true

  const wanted = new Set<string>()
  /** Copies last heard as claimed. Their next event, publishing, draws the same as claimed, so it refetches nothing. */
  const claimed = new Set<string>()

  const refetch = (keys: ReadonlyArray<string>) => {
    for (const key of keys) wanted.add(key)

    // Timer justified: coalesces a burst of events into one refetch; cleared on cleanup.
    if (pending === undefined && wanted.size > 0) pending = setTimeout(() => ((pending = undefined), refresh([...wanted]), wanted.clear()), COALESCE_MS)
  }

  /** The views one copy's event changes; none when the copy looks the same as it did. */
  const keysOf = (event: typeof Changed.Type) => {
    const unchanged = event.state === "publishing" && claimed.delete(event.publicationId)

    if (event.state === "claimed") claimed.add(event.publicationId)
    else claimed.delete(event.publicationId)

    return unchanged ? [] : keysFor(event.state)
  }

  const connect = () => {
    const url = new URL("/v1/events", window.location.href)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    socket = new WebSocket(url)
    socket.onopen = () => {
      failures = 0
      claimed.clear()
      setLive(true)

      // A reconnect may have missed events. The first open is judged by the Worker's "open" message instead.
      if (!firstOpen) refetch(RECOVER)
      // Timer justified: keep-alive for proxies; cleared on close and cleanup.
      ping = setInterval(() => socket?.send("ping"), PING_MS)
    }

    socket.onmessage = (event) => {
      if (event.data === "pong") return
      const all = Option.getOrUndefined(eventsOf(event.data))

      // The build the Worker serves, sent when the socket opens: a stale-tab signal, not a data change.
      const events = all?.filter((e) => {
        if (isOpened(e)) {
          // Reads stay cached while the socket is open, so a copy that finished after a read began would stay stale. Refetch only if some read began before the last change, in the Worker's clock (the estimate errs toward refetching).
          if (firstOpen && readBefore(e.changedAt - (e.now - Date.now()))) refetch(RECOVER)
          firstOpen = false

          return false
        }

        if (!isBuild(e)) return true
        noteBuild(e.id)

        return false
      })

      if (events?.length === 0) return
      // A message that cannot be read says nothing about what changed.
      refetch(events ? events.flatMap((e) => (isChanged(e) ? keysOf(e) : KEYS)) : KEYS)

      for (const e of events ?? []) {
        if (isChanged(e) && e.state === "published") void announce(e.publicationId)

        if (isReviewed(e)) toast({ key: `review:${e.postId}`, title: `${e.author} ${REVIEW_TITLES[e.kind]}`, href: `/posts/${e.postId}` })
      }
    }

    socket.onclose = () => {
      clearInterval(ping)
      setLive(false)

      if (closed) return
      // Timer justified: reconnect with capped, randomized exponential backoff; cleared on cleanup.
      reconnect = setTimeout(connect, Math.random() * Math.min(MAX_BACKOFF_MS, FIRST_BACKOFF_MS * 2 ** failures++))
    }
  }

  let hiddenAt = Date.now()

  const onVisible = () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now()

      return
    }

    if (Date.now() - hiddenAt < HIDDEN_RECOVER_MS) return
    claimed.clear()
    refetch(RECOVER)
  }

  document.addEventListener("visibilitychange", onVisible)
  connect()

  onCleanup(() => {
    closed = true
    setLive(false)
    document.removeEventListener("visibilitychange", onVisible)
    clearInterval(ping)
    clearTimeout(pending)
    clearTimeout(reconnect)
    socket?.close()
  })
}
