import { revalidate } from "@solidjs/router"

/**
 * The router's query cache refetches an entry that no mounted view reads once
 * it is five seconds old, so every navigation re-reads lists nothing changed.
 * Reads go through `remember` instead: while the live socket is connected an
 * answer stays until `refresh` names it (a live event, this client's own
 * mutation, or a recovery after a gap). While the socket is down, an answer
 * counts as fresh for this long, so data is never stale forever.
 */
const OFFLINE_FRESH_MS = 30_000

interface Entry {
  readonly at: number
  readonly value: Promise<unknown>
}

const entries = new Map<string, Entry>()

let live = false

/** Counts refreshes, so a read that began before one is not stored after it. */
let epoch = 0

export const keyOf = (name: string, args: ReadonlyArray<unknown>) => name + JSON.stringify(args)

/** The socket's state, set by events.ts. Answers fetched while it was down and have since aged out are dropped as it connects. */
export const setLive = (connected: boolean) => {
  live = connected

  if (connected) {
    const now = Date.now()

    for (const [key, entry] of entries) if (now - entry.at >= OFFLINE_FRESH_MS) entries.delete(key)
  }
}

/** The answer kept under `key`, or `load()`, kept for the next read. Identical reads in flight share one request; a failed read is not kept. */
export const remember = <T>(key: string, load: () => Promise<T>): Promise<T> => {
  const kept = entries.get(key)
  // SAFETY: a key is the query name plus its arguments, and each name has one `load`, so the promise kept under it resolves to T.
  const reusable = kept && (live || Date.now() - kept.at < OFFLINE_FRESH_MS) ? (kept.value as Promise<T>) : undefined

  if (reusable) return reusable

  const value = load()
  const entry: Entry = { at: Date.now(), value }
  entries.set(key, entry)
  value.catch(() => entries.get(key) === entry && entries.delete(key))

  return value
}

/** Whether a held answer's read began at or before `time`, so something that changed then may be missing from it. */
export const readBefore = (time: number) => {
  for (const entry of entries.values()) if (entry.at <= time) return true

  return false
}

/** The epoch to hand to `seed` before starting a read. */
export const mark = () => epoch

/** Stores an answer a different read already holds (a post from a list), unless a refresh came since `since`. */
export const seed = <T>(since: number, key: string, value: T) => {
  if (since === epoch) entries.set(key, { at: Date.now(), value: Promise.resolve(value) })
}

/**
 * Drops what the named keys prefix (all when none) and refetches the views
 * showing them. A post's detail is also a row of the posts lists, so a change
 * to "posts" drops the details too; the views of "post" are not refetched.
 */
export const refresh = (keys?: ReadonlyArray<string>) => {
  epoch += 1
  const dropped = keys?.includes("posts") ? [...keys, "post"] : keys

  for (const key of entries.keys()) if (!dropped || dropped.some((prefix) => key.startsWith(prefix))) entries.delete(key)

  return revalidate(keys && [...keys])
}
