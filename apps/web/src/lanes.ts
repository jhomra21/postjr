export interface Placed<T> {
  readonly item: T
  readonly top: number
  /** Side-by-side slot, from 0, among the items it overlaps. */
  readonly lane: number
  /** Slots its cluster of overlapping items needs. */
  readonly lanes: number
  /** Which cluster of overlapping items it belongs to. */
  readonly cluster: number
}

/**
 * Places items that are `height` tall at their `top` side by side where they
 * overlap, as a calendar does: each item takes the first lane that is free at
 * its top, and a cluster of items that overlap share its widest lane count.
 * `entries` must be sorted by top.
 */
export const placeInLanes = <T>(entries: ReadonlyArray<readonly [item: T, top: number]>, height: number): ReadonlyArray<Placed<T>> => {
  const placed: Array<Omit<Placed<T>, "lanes">> = []
  const widest: Array<number> = []
  let ends: Array<number> = []
  let clusterEnd = -Infinity
  let cluster = -1

  for (const [item, top] of entries) {
    if (top >= clusterEnd) {
      ends = []
      cluster += 1
    }

    const free = ends.findIndex((end) => end <= top)
    const lane = free === -1 ? ends.length : free
    ends[lane] = top + height
    clusterEnd = Math.max(clusterEnd, top + height)
    widest[cluster] = Math.max(widest[cluster] ?? 0, lane + 1)
    placed.push({ item, top, lane, cluster })
  }

  return placed.map((p) => ({ ...p, lanes: widest[p.cluster]! }))
}
