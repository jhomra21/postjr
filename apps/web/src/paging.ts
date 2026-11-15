import { createEffect, createMemo, createSignal, untrack } from "solid-js"

/** One page of a list, and where the next starts; null on the last page. */
export interface Page<T> {
  readonly rows: ReadonlyArray<T>
  readonly next: string | null
}

export interface Pages<T> {
  readonly items: () => ReadonlyArray<T>
  /** Rows follow the ones loaded. */
  readonly more: () => boolean
  readonly loadMore: () => void
  /** The last read of more rows failed; the next `loadMore` tries again and clears it. */
  readonly failed: () => boolean
}

/**
 * A list that grows by a page on request. `first` is a cached query, so a
 * revalidation refreshes it; `next` reads the page after a cursor. "Load more"
 * reads one page and appends it. When the first page is refreshed, the loaded
 * pages are read again from its new end, so an edited row shows once, at its
 * new place, and a deleted one is gone. A "Load more" read still in flight when the first page is refreshed is dropped, unless it is the first one and the refresh returned the same rows and cursor. Read `items` and `more` under a Loading boundary.
 */
export const usePages = <T extends { readonly id: string }>(first: () => Promise<Page<T>>, next: (cursor: string) => Promise<Page<T>>): Pages<T> => {
  // Called without the memo's previous value, which would become part of the cache key.
  const head = createMemo(() => first())
  const [tail, setTail] = createSignal<ReadonlyArray<Page<T>>>([])
  const [failed, setFailed] = createSignal(false)
  // A read that finishes after a head refresh started is dropped. Every refresh starts one, even with no pages loaded.
  let generation = 0
  let loading = false

  const readAfter = async (start: string | null, pages: number) => {
    const read: Array<Page<T>> = []
    let cursor = start

    while (cursor !== null && read.length < pages) {
      const page = await next(cursor)

      read.push(page)
      cursor = page.next === cursor ? null : page.next
    }

    return read
  }

  let seen: Page<T> | undefined

  // The same rows from the same cursor: a first Load more read in flight still starts at this head's end.
  const unchanged = (page: Page<T>) => seen !== undefined && seen.next === page.next && seen.rows.length === page.rows.length && seen.rows.every((row, i) => row.id === page.rows[i]?.id)

  createEffect(head, (page) => {
    const same = unchanged(page)
    seen = page

    const pages = untrack(tail).length

    // With pages loaded past the head they are read again, since a refresh can mean one of their rows changed.
    if (same && loading && pages === 0) return
    const mine = ++generation
    // A Load more read in flight came from the list before this refresh: it is dropped, and the next click reads from the new end.
    loading = pages > 0

    if (pages === 0) return

    // On failure the pages already loaded stay, and the list says the rows after them could not be read.
    void readAfter(page.next, pages)
      .then((read) => {
        if (mine !== generation) return
        setTail(read)
        setFailed(false)
      }, () => mine === generation && setFailed(true))
      .finally(() => {
        if (mine === generation) loading = false
      })
  })

  const items = createMemo(() => {
    const rows = new Map<string, T>()

    for (const row of [head(), ...tail()].flatMap((page) => page.rows)) if (!rows.has(row.id)) rows.set(row.id, row)

    return [...rows.values()]
  })

  const cursor = () => {
    const last = tail().at(-1)

    return last ? last.next : head().next
  }

  const loadMore = () => {
    const from = cursor()

    if (from === null || loading) return
    const mine = generation
    loading = true

    setFailed(false)

    // A failed read leaves the button with a message, so a click tries again.
    void next(from)
      .then((page) => mine === generation && setTail((pages) => [...pages, page]))
      .catch(() => mine === generation && setFailed(true))
      .finally(() => {
        if (mine === generation) loading = false
      })
  }

  return { items, more: () => cursor() !== null, loadMore, failed }
}
