import { revalidate } from "@solidjs/router"
import { onCleanup } from "solid-js"

/** Router queries that show publication state. */
const KEYS = ["publications", "post", "channels"]
/** Events that arrive together (one batch finishing) cause one refetch. */
const COALESCE_MS = 100
/** Keeps intermediaries from closing an idle socket. The server answers without waking up. */
const PING_MS = 30_000
const MAX_BACKOFF_MS = 30_000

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
    if (pending === undefined) pending = setTimeout(() => ((pending = undefined), void revalidate(KEYS)), COALESCE_MS)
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
      if (event.data !== "pong") refetch()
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
