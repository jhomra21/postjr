import { revalidate } from "@solidjs/router"
import { onCleanup } from "solid-js"
import { api } from "./api.ts"
import { departed } from "./ui/toast.tsx"

const KEYS = ["publications", "post", "posts", "channels", "groups"]

/** Events that arrive together (one batch finishing) cause one refetch. */
const COALESCE_MS = 100

/** Keeps intermediaries from closing an idle socket. The server answers without waking up. */
const PING_MS = 30_000
const MAX_BACKOFF_MS = 30_000

/** What the server sends (apps/worker/src/events.ts, WorkspaceEvent): a JSON array; only a copy's "published" matters here. */
const publishedIds = (data: unknown): ReadonlyArray<string> => {
  if (typeof data !== "string") return []

  try {
    const events: unknown = JSON.parse(data)

    if (!Array.isArray(events)) return []

    return events.flatMap((e: unknown) =>
      typeof e === "object" && e !== null && "type" in e && e.type === "publication" && "state" in e && e.state === "published" && "publicationId" in e && typeof e.publicationId === "string"
        ? [e.publicationId]
        : [],
    )
  } catch {
    return []
  }
}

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
