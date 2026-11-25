import type { PostInput } from "@postjr/domain/api"
import { createSignal } from "solid-js"
import { api, ApiError, messageOf, NetworkError, POST_LIST } from "../api.ts"
import { refresh } from "../freshness.ts"
import { hasMediaInFlight } from "./composer-media.ts"

/** Typing, or a key-driven canvas move, pauses this long before the draft autosaves. */
const IDLE_MS = 800

/** A failed save is sent again after this long, doubling with each failure up to the cap. */
const RETRY_MS = 2_000
const RETRY_CAP_MS = 30_000

/** This many failed sends in a row end the retrying: the draft is "stuck" until the person asks again, edits, or the browser comes back online. */
const GIVE_UP_AFTER = 6

/** Worth sending again: no answer came back, or the server failed. A refusal of the content itself would be refused again. */
const retriable = (cause: unknown) => cause instanceof NetworkError || (cause instanceof ApiError && cause.status >= 500)

/**
 * `failed` is a send that will be tried again on its own; `stuck` has used up its tries and waits for the person; `conflict`
 * means the server holds a newer revision and only a reload can continue.
 */
export type Autosave = "idle" | "saving" | "saved" | "failed" | "stuck" | "conflict"

export const AUTOSAVE_LABELS: Record<Autosave, string> = { idle: "", saving: "Saving…", saved: "All changes saved", failed: "Not saved", stuck: "Not saved", conflict: "Edited elsewhere" }

const EDITED_ELSEWHERE = "This post was edited elsewhere. Reload it to keep editing."

/** What a save carries: everything a post holds except its schedule. */
export type Content = Omit<typeof PostInput.Type, "schedule">

export interface Session {
  /** The revision last saved from here, or the one the post was opened at; null until a new draft's first save. The next save edits it. */
  readonly revision: () => number | null
  readonly state: () => Autosave
  /** Why the last autosave failed, in words; null until one does. */
  readonly problem: () => string | null
  /** The draft changed: save once the user pauses, so a held key is one save, not sixty. */
  readonly soon: () => void
  /** The draft holds text that is not the user's post yet (an open slash menu): nothing is sent until `soon` is asked again. */
  readonly hold: () => void
  /** Save now, as the canvas does for each edit (a dropped file needs a post row to belong to). */
  readonly now: () => void
  /**
   * The canvas was rearranged: where things sit is kept with the post, but it is not the post's content, so it saves after the
   * same pause without saying "Saving…". A failure still shows, and a content edit owed at the same time is reported as usual.
   */
  readonly arrange: () => void
  /** The draft was emptied: after the same pause as typing, its row is deleted if it is still empty then; an edit in the pause cancels it. */
  readonly discard: () => void
  /** Sends the draft again after the tries ran out (`stuck`). */
  readonly retry: () => void
  /** Stops this session without sending; a composer reopened on the same post replaces it. */
  readonly abandon: () => void
  /** Sends what is owed and answers once the session is idle; false when the last save failed or the post was edited elsewhere. */
  readonly settle: () => Promise<boolean>
  /** Waits for the autosave in flight, which carries the revision an explicit save edits; none starts until the returned function is called. */
  readonly lock: () => Promise<() => void>
  /** Records a revision an explicit save wrote. */
  readonly adopt: (revision: number) => void
  /** Records an explicit save that failed: the indicator stops saying "Saved" while the server holds an older draft, and the next autosave or save sends the edit again. */
  readonly fail: (cause: unknown) => void
  /** The composer is gone; an edit still owed is sent and the session ends once it is. */
  readonly release: () => void
}

interface Options {
  /** The revision the post was opened at; null for a new draft, which the first save creates. */
  readonly revision: number | null
  /** The draft as it stands, read when a save starts so the latest wins. */
  readonly read: () => Content
  /** A new draft was saved for the first time, while its composer is still here. */
  readonly onCreated?: (id: string) => void
  /** Whether the draft holds nothing worth a row and was never scheduled, read again just before a discard is sent. */
  readonly empty?: () => boolean
  /** The emptied draft's row is gone, while its composer is still here. */
  readonly onDiscarded?: () => void
}

/**
 * Sessions still alive by post id: those of a mounted composer, and those of a
 * closed one that has saves left to send. A session outlives its composer on
 * purpose, so an edit made just before leaving still lands.
 */
const sessions = new Map<string, Session>()

/** True while a session holds an edit the server does not have (one waiting to save, saving, or refused), or a file is still being processed or uploaded. */
export const hasUnsavedEdits = () => hasMediaInFlight() || [...sessions.values()].some((session) => session.state() !== "idle" && session.state() !== "saved")

/** True while a composer holds a draft whose emptied row it deleted: the post 404s, yet it is still on screen and its next edit creates it again under the same id. */
export const discardedHere = (id: string) => sessions.get(id)?.revision() === null

/** Resolves once every save a closed composer left for the post has landed. A reopened composer waits on it, or its next save is refused as edited elsewhere. */
export const pendingSave = (id: string) => sessions.get(id)?.settle()

/**
 * The one owner of a post's autosave, whether or not a composer is mounted: it
 * holds the revision, runs one request at a time, and lets the latest draft
 * win (each save reads the draft when it starts). A 409 means the post
 * changed elsewhere: say so and stop. A new draft is created by its first
 * save, and nothing is created while the composer is empty; a draft emptied
 * again is deleted (the composer decides when to ask).
 */
export const openSession = (id: string, options: Options): Session => {
  // A closed composer's session may still be retrying a failed save; the reopened composer owns the post now.
  sessions.get(id)?.abandon()

  /** The signal feeds the UI; a signal write can stay pending while a route change settles, so the next save reads this. */
  let current = options.revision
  const [revision, setRevision] = createSignal(options.revision)
  const [state, setState] = createSignal<Autosave>("idle")
  const [problem, setProblem] = createSignal<string | null>(null)
  let created = options.onCreated
  let discarded = options.onDiscarded
  let attached = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  /** Set when the page is going away: the next send must outlive it. */
  let leaving = false
  let tail: Promise<void> = Promise.resolve()
  let jobs = 0
  /**
   * The autosave waiting its turn, if any; it reads the draft when it starts, so asking again changes
   * nothing. An explicit save ends this one's claim on later edits: they need a save of their own after it.
   */
  let queued: number | null = null
  let tickets = 0
  /** The save owed carries only a rearranged canvas: it runs without moving the indicator. A content edit makes it loud again. */
  let quiet = false
  /** What is owed is the emptied draft's removal, not a save. Any edit makes it a save again. */
  let discarding = false

  const owed = () => timer !== undefined || queued !== null

  let wrote = false

  const landed = (next: number, silent = false) => {
    wrote = true
    failures = 0
    current = next
    setRevision(next)

    if (!silent || state() === "saving" || state() === "failed" || state() === "stuck") setState(owed() && !quiet ? "saving" : "saved")
  }

  /** Nothing is left to send: the session ends, and a cached copy of the post from before its saves is stale. */
  const end = () => {
    if (sessions.get(id) === session) sessions.delete(id)
    clearTimer()
    window.removeEventListener("online", resend)
    window.removeEventListener("pagehide", flush)
    document.removeEventListener("visibilitychange", hidden)

    if (wrote) refresh(["post"])
  }

  /** A closed composer's session lives on while its last save is failing and being retried, so an edit the server never got is not dropped on leaving. */
  const finished = () => !attached && jobs === 0 && state() !== "failed"

  const finish = () => {
    jobs -= 1

    if (finished()) end()
  }

  const enqueue = <T>(job: () => Promise<T>) => {
    jobs += 1
    const result = tail.then(job)
    tail = result.then(finish, finish)

    return result
  }

  const idle = async () => {
    let seen: Promise<void>

    do {
      seen = tail
      await seen
    } while (seen !== tail)
  }

  /** Ends the pause before a save and any back-off before a resend. */
  const clearTimer = () => {
    clearTimeout(timer)
    clearTimeout(retry)
    timer = undefined
    retry = undefined
  }

  const fail = (cause: unknown) => {
    const conflict = cause instanceof ApiError && cause.status === 409
    setProblem(conflict ? EDITED_ELSEWHERE : messageOf(cause))

    if (conflict || !retriable(cause)) return setState(conflict ? "conflict" : "stuck")
    clearTimeout(retry)
    failures += 1

    if (failures >= GIVE_UP_AFTER) return setState("stuck")
    setState("failed")
    // Timer justified: back-off before a failed save is sent again; cleared when any save starts and when the session ends.
    retry = setTimeout(now, Math.min(RETRY_MS * 2 ** (failures - 1), RETRY_CAP_MS))
  }

  const sendTicket = async (ticket: number, silent: boolean) => {
    if (queued === ticket) queued = null

    if (state() === "conflict") return

    try {
      const base = current
      const content = options.read()
      const keepalive = leaving
      leaving = false

      const post = base === null
        ? await api.createPost({ ...content, id }, POST_LIST, keepalive)
        : await api.updatePost(id, { ...content, expectedRevision: base }, POST_LIST, keepalive)

      landed(post.revision, silent)

      if (base === null) created?.(post.id)
    } catch (cause) {
      fail(cause)
    }
  }

  const send = (silent: boolean) => {
    clearTimer()

    if (state() === "conflict" || queued !== null) return
    const ticket = ++tickets
    queued = ticket

    if (!silent) setState("saving")
    void enqueue(() => sendTicket(ticket, silent))
  }

  /** Deletes the emptied draft's row. An edit since the pause, or a row never made, leaves it alone. */
  const drop = () => {
    clearTimer()
    discarding = false
    void enqueue(async () => {
      if (current === null || state() === "conflict" || !options.empty?.()) return

      try {
        await api.deletePosts([id])
        current = null
        setRevision(null)
        setState("idle")
        discarded?.()
      } catch (cause) {
        fail(cause)
      }
    })
  }

  /** Sends what is owed, quietly when all it carries is a rearranged canvas. */
  const flushOwed = () => (discarding ? drop() : send(quiet))

  const now = () => {
    quiet = false
    discarding = false
    send(false)
  }

  /** The network is back: a save that failed goes out now instead of waiting out its back-off. */
  const resend = () => {
    if (state() === "failed" || state() === "stuck") again()
  }

  /** The person asked again, or the network is back: the tries start over. */
  const again = () => {
    failures = 0
    now()
  }

  /** The page is going away (reload, closed tab, app switched away): what is owed goes out now, and survives the page. */
  const flush = () => {
    if (timer === undefined && state() !== "failed") return
    leaving = true
    flushOwed()
  }

  const hidden = () => {
    if (document.visibilityState === "hidden") flush()
  }

  window.addEventListener("online", resend)
  window.addEventListener("pagehide", flush)
  document.addEventListener("visibilitychange", hidden)

  const session: Session = {
    revision: () => (revision(), current),
    state,
    problem,
    soon: () => {
      if (state() === "conflict") return
      clearTimer()
      quiet = false

      discarding = false

      // Typing after the tries ran out is a new attempt.
      if (state() === "stuck") failures = 0

      setState("saving")
      // Timer justified: the pause that ends a burst of typing; cleared when a save starts and when the composer leaves.
      timer = setTimeout(flushOwed, IDLE_MS)
    },
    arrange: () => {
      if (state() === "conflict") return
      // Quiet only when nothing louder is already owed.
      const louder = timer !== undefined && !quiet
      clearTimer()
      discarding = false
      quiet = !louder
      // Timer justified: the same pause as typing, so a burst of moves is one save; cleared when a save starts and when the composer leaves.
      timer = setTimeout(flushOwed, IDLE_MS)
    },
    hold: () => {
      clearTimer()

      if (state() === "saving" && !owed() && jobs === 0) setState("idle")

      quiet = false
    },
    discard: () => {
      if (state() === "conflict") return
      clearTimer()
      quiet = false
      discarding = true
      // Timer justified: the same pause as typing, so clearing the text to retype it keeps the draft; cleared by any edit, a save, and when the session ends.
      timer = setTimeout(flushOwed, IDLE_MS)
    },
    now,
    retry: again,
    abandon: end,
    settle: async () => {
      if (timer !== undefined) flushOwed()
      await idle()

      return state() !== "failed" && state() !== "stuck" && state() !== "conflict"
    },
    lock: () => {
      // The explicit save carries the draft as it stands now; an edit after this point is owed a save after it.
      clearTimer()

      return new Promise((unlock) => {
        void enqueue(() => new Promise<void>((done) => unlock(done)))
        queued = null
      })
    },
    adopt: landed,
    fail,
    release: () => {
      attached = false
      created = undefined
      discarded = undefined

      if (timer !== undefined) flushOwed()

      if (finished()) end()
    },
  }

  sessions.set(id, session)

  return session
}
