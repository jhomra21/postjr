import type { Publication } from "@postjr/domain/api"

/** A post's copies that go out together: one row or one block. */
export interface CopyGroup {
  readonly key: string
  readonly postId: string
  readonly dueAt: number
  readonly text: string
  /** Parts of the thread the copies send, the longest of them; 1 for a plain post. */
  readonly parts: number
  readonly copies: ReadonlyArray<Publication>
}

/**
 * Whether a copy has a later one for the same post and account that was not
 * cancelled: a retry already went out, so retrying this one again would
 * publish a third time.
 */
export const supersededIn = (publications: ReadonlyArray<Publication>) => {
  const latest = new Map<string, number>()

  for (const p of publications) {
    const key = `${p.postId}:${p.channelId}`

    if (p.state !== "cancelled") latest.set(key, Math.max(latest.get(key) ?? 0, p.dueAt))
  }

  return (p: Publication) => (latest.get(`${p.postId}:${p.channelId}`) ?? 0) > p.dueAt
}

/**
 * Groups copies by post and time. Groups keep first-seen order and copies keep
 * input order. One pass with push: appending with a spread copies the bucket on
 * every copy. Map.groupBy would do the same, but apps/web is typed against
 * ES2023, which has no Map.groupBy.
 */
export const groupCopies = (publications: ReadonlyArray<Publication>): ReadonlyArray<CopyGroup> => {
  const groups = new Map<string, Array<Publication>>()

  for (const p of publications) {
    const key = `${p.postId}:${p.dueAt}`
    const copies = groups.get(key)

    if (copies) copies.push(p)
    else groups.set(key, [p])
  }

  return [...groups].map(([key, copies]): CopyGroup => ({ key, postId: copies[0]!.postId, dueAt: copies[0]!.dueAt, text: copies[0]!.text, parts: Math.max(...copies.map((c) => c.partCount)), copies }))
}
