/** The connection states a channel is in (the `channel.status` column). */
export type ChannelState = "active" | "needs_reconnect" | "disconnected"

/**
 * Everything that happens to a connected channel's status. A provider's health answer is `healthy`, `auth_failed` (it
 * refused the credentials: the owner must connect again) or `unreachable` (down, slow or rate-limiting: it says nothing
 * about the credentials).
 */
export type ChannelEvent = "connected" | "healthy" | "refreshed" | "auth_failed" | "unreachable" | "deauthorized" | "disconnected"

/**
 * The one table of channel transitions. A disconnected channel stays disconnected until it is connected again, and an
 * unreachable provider changes nothing: the status stays, the error is recorded, and the next daily check retries.
 * `state` is the status the caller read, or null when it has none (a channel being connected for the first time, or a
 * disconnect that reads nothing). Every status write binds this result, with its own guard making the write atomic.
 */
export const channelStep = (state: ChannelState | null, event: ChannelEvent): ChannelState => {
  switch (event) {
    case "connected":
      return "active"
    case "disconnected":
      return "disconnected"
    case "healthy":
    case "refreshed":
      return state === "disconnected" ? state : "active"
    case "auth_failed":
    case "deauthorized":
      return state === "disconnected" ? state : "needs_reconnect"
    case "unreachable":
      return state ?? "active"
  }
}
