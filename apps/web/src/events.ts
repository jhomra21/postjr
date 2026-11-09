import { revalidate } from "@solidjs/router"
import { Option, Schema } from "effect"
import { onCleanup } from "solid-js"
import { api } from "./api.ts"
import { departed } from "./ui/toast.tsx"

const KEYS = ["publications", "post", "posts", "channels", "groups"]

/** Events that arrive together (one batch finishing) cause one refetch. */
const COALESCE_MS = 100

/** Keeps intermediaries from closing an idle socket. The server answers without waking up. */
const PING_MS = 30_000
const MAX_BACKOFF_MS = 30_000

/** The one event this page acts on (apps/worker/src/events.ts, WorkspaceEvent): a copy that was published. */
const Published = Schema.Struct({ type: Schema.Literal("publication"), state: Schema.Literal("published"), publicationId: Schema.String })
const isPublished = Schema.is(Published)

/** The server sends a JSON array of events in each message; anything else reads as none. */
const eventsOf = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.Unknown)))

const publishedIds = (data: string | ArrayBuffer | Blob): ReadonlyArray<string> =>
  Option.getOrElse(eventsOf(data), () => []).flatMap((e) => (isPublished(e) ? [e.publicationId] : []))

/** The departure toast is a courtesy: if the copy cannot be read, the refetch still shows it. */
const announce = (id: string) => api.publication(id).then(departed, () => undefined)

/**
 * Listens for publication changes on /v1/events and refetches the affected
 * views as each one arrives, so every publication shows its own result the
 * moment it finishes. Events are hints: the page always refetches from the
 * API, and refetches again after reconnecting or regaining focus, so a missed
 * event only delays an update. Call once inside the signed-in layout.
 */
export const useLiveEvents = () => {
  let socket: WebSocket | undefined
  let ping: ReturnType<typeof setInterval> | undefined
  let pending: ReturnType<typeof setTimeout> | undefined
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let closed = false

  const refetch = () => {
    // Timer justified: coalesces a burst of events into one refetch; cleared on cleanup.
    if (pending === undefined) pending = setTimeout(() => ((pending = undefined), revalidate(KEYS)), COALESCE_MS)
  }

  const connect = () => {
    const url = new URL("/v1/events", window.location.href)
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
    socket = new WebSocket(url)
    socket.onopen = () => {
      failures = 0
      refetch()
      // Timer justified: keep-alive for proxies; cleared on close and cleanup.
      ping = setInterval(() => socket?.send("ping"), PING_MS)
    }

    socket.onmessage = (event) => {
      if (event.data === "pong") return
      refetch()

      for (const id of publishedIds(event.data)) void announce(id)
    }

    socket.onclose = () => {
      clearInterval(ping)

      if (closed) return
      // Timer justified: reconnect with capped exponential backoff; cleared on cleanup.
      reconnect = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 500 * 2 ** failures++))
    }
  }

  const onVisible = () => document.visibilityState === "visible" && refetch()
  document.addEventListener("visibilitychange", onVisible)
  connect()

  onCleanup(() => {
    closed = true
    document.removeEventListener("visibilitychange", onVisible)
    clearInterval(ping)
    clearTimeout(pending)
    clearTimeout(reconnect)
    socket?.close()
  })
}
