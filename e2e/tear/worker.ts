// The real publisher (due.ts, consume.ts) and the real saves of a post (posts.ts) in this process. D1 is bun:sqlite, the queue is an array, the workspace's Durable Object
// does nothing, and the network is whatever answers the adapter's fetch.
import type { PublicationState } from "../../packages/domain/src/publication.ts"
import type { Message } from "../../apps/worker/src/publisher/messages.ts"
import { plugin } from "bun"
import { AsyncLocalStorage } from "node:async_hooks"
import { Effect, Result } from "effect"
import { d1 } from "./d1.ts"
import { NETWORK_URL } from "./network.ts"

export const WORKSPACE = "ws"

export const POSTS = ["post1", "post2"] as const

export type PostId = (typeof POSTS)[number]

/** A post's text names the post and which save wrote it, so what reaches the network says both. */
const textOf = (post: string, version: number) => `${post}#${version}`
export const postOf = (text: string) => text.slice(0, text.indexOf("#"))

/** A person's save: new text at the same time, or the same text at another one (`dueInMs`; 0 is "post now"). */
export type Save = { readonly post: PostId } & ({ readonly kind: "edit" } | { readonly kind: "reschedule"; readonly dueInMs: number })

interface Queued {
  readonly id: number
  readonly body: Message
  attempts: number
  visibleAt: number
}

const createTrial = () => {
  const queued: Array<Queued> = []
  const delivered: Array<Queued> = []
  let sent = 0

  const enqueue = (body: Message, delaySeconds = 0) =>
    void queued.push({ id: ++sent, body: structuredClone(body), attempts: 1, visibleAt: Date.now() + delaySeconds * 1000 })

  return { db: d1(), queued, delivered, enqueue, errors: new Array<string>() }
}

type Trial = ReturnType<typeof createTrial>

/** One invocation of the Worker: a sweep, or one delivery of a message. */
interface Job {
  readonly trial: Trial
  readonly message?: Queued
  /** Evicted mid-way: it can no longer reach D1 or the queue. */
  dead: boolean
  /** A save's: how its commit goes, once the test lets it. */
  readonly commit?: Promise<Commit>
  /** Runs when the save has read everything and is about to wait for its commit. */
  readonly read?: () => void
  /** Runs when the save's commit has won the post. */
  readonly won?: () => void
}

/** "cut": the commit lands and the Worker is evicted before it does anything after it. */
export type Commit = "land" | "cut"

// Work a closed trial left behind keeps its own database: it can never write into the next trial's.
const current = new AsyncLocalStorage<Job>()

const trial = () => {
  const job = current.getStore()

  if (!job) throw new Error("publisher code ran outside a trial")

  if (job.dead) throw new Error("the Worker was evicted")

  return job.trial
}

const bindings = {
  FAKE_PROVIDER_URL: NETWORK_URL,
  J_POST_MASTER_KEY: Buffer.alloc(32, 7).toString("base64"),
  get DB() {
    const { db } = trial()
    const job = current.getStore()!

    if (!job.commit) return db

    // A save reads and validates, then writes everything in its first batch: held here, anything can happen in between.
    return {
      ...db,
      batch: async (statements: Parameters<typeof db.batch>[0]) => {
        job.read?.()
        const how = await job.commit

        try {
          const results = await trial().db.batch(statements)

          // The post's own update comes first in both saves; its change count says whether the save won. A save that lost fails its batch.
          if (results[0]!.meta.changes === 1) job.won?.()

          return results
        } finally {
          if (how === "cut") job.dead = true
        }
      },
    }
  },
  PUBLISH_QUEUE: {
    send: async (body: Message, options?: { readonly delaySeconds?: number }) => trial().enqueue(body, options?.delaySeconds),
    sendBatch: async (messages: ReadonlyArray<{ readonly body: Message }>) => {
      for (const { body } of messages) trial().enqueue(body)
    },
  },
  EVENTS: { getByName: () => ({ notify: async () => {}, armBefore: async () => {}, testTimings: async () => ({}) }) },
}

plugin({
  name: "cloudflare-workers",
  setup: (build) => {
    build.module("cloudflare:workers", () => ({ loader: "object", exports: { env: bindings, DurableObject: class {}, waitUntil: () => {} } }))
  },
})

const load = async () => {
  const [due, consume, posts, channels, db, crypto, fake] = await Promise.all([
    import("../../apps/worker/src/publisher/due.ts"),
    import("../../apps/worker/src/publisher/consume.ts"),
    import("../../apps/worker/src/posts.ts"),
    import("../../apps/worker/src/channels.ts"),
    import("../../apps/worker/src/db.ts"),
    import("../../apps/worker/src/crypto.ts"),
    import("../../packages/providers/src/fake.ts"),
  ])

  return { catchUp: due.catchUp, consumeBatch: consume.consumeBatch, updatePost: posts.updatePost, schedulePost: posts.schedulePost, disconnectStatements: channels.disconnectStatements, batch: db.batch, encrypt: crypto.encrypt, fakeCredentials: fake.fakeCredentials }
}

let loaded: ReturnType<typeof load> | undefined

export const openPublisher = async () => {
  loaded ??= load()
  const app = await loaded
  const state = createTrial()
  const jobs = new Set<Job>()
  const now = Date.now()

  const start = <A>(work: () => Promise<A>, own: Pick<Job, "message" | "commit" | "read" | "won"> = {}) => {
    const job: Job = { trial: state, dead: false, ...own }
    jobs.add(job)

    void current
      .run(job, work)
      .catch((error) => {
        if (!job.dead) state.errors.push(String(error))
      })
      .finally(() => jobs.delete(job))
  }

  const credentials = await current.run({ trial: state, dead: false }, () =>
    Effect.runPromise(app.encrypt(JSON.stringify(app.fakeCredentials("tear")), [WORKSPACE, "ch", "credentials"])),
  )

  state.db.run("INSERT INTO workspace (id, name, created_at) VALUES (?1, 'Tear', ?2)", WORKSPACE, now)
  state.db.run(
    `INSERT INTO channel (id, workspace_id, network, external_id, handle, credentials_ct, status, created_at, updated_at)
     VALUES ('ch', ?1, 'fake', 'tear', 'tear', ?2, 'active', ?3, ?3)`,
    WORKSPACE, credentials, now,
  )

  /** What the last save that won each post asked for: its text, and the earliest it may go. */
  const accepted = new Map(POSTS.map((post, index) => [post, { text: textOf(post, 0), dueAt: now + index * 60_000 }]))
  /** What went wrong with a save or with what was sent, in words. */
  const wrong: Array<string> = []
  /** Saves that have read the post and wait to commit. */
  const held = new Map<number, (how: Commit) => void>()
  let saves = 0

  const isPost = (id: string): id is PostId => POSTS.some((post) => post === id)

  for (const [index, post] of POSTS.entries()) {
    const { text, dueAt } = accepted.get(post)!
    state.db.run("INSERT INTO post (id, workspace_id, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)", post, WORKSPACE, text, now)
    // The second is due a minute later, so a sweep can find one, the other, or both.
    state.db.run(
      `INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, created_at, updated_at)
       VALUES (?1, ?2, ?3, 'ch', 1, ?4, ?5, 'scheduled', ?6, ?6)`,
      `pub${index + 1}`, WORKSPACE, post, JSON.stringify({ text, images: [] }), dueAt, now,
    )
  }

  const connected = () => state.db.query("SELECT 1 FROM channel WHERE status = 'active'").length > 0

  const save = (what: Save) => {
    const id = ++saves
    const before = accepted.get(what.post)!
    const asked = what.kind === "edit" ? { ...before, text: textOf(what.post, id) } : { ...before, dueAt: Date.now() + what.dueInMs }
    const { promise, resolve } = Promise.withResolvers<Commit>()
    let won = false
    let hadCopy = false
    const waiting = () => state.db.query<{ text: string; due_at: number }>(`SELECT json_extract(snapshot_json, '$.text') AS text, due_at FROM publication WHERE post_id = '${what.post}' AND state = 'scheduled'`)

    held.set(id, (how) => {
      held.delete(id)
      resolve(how)
    })

    start(async () => {
      const answer = await Effect.runPromise(Effect.result<unknown, { readonly _tag: string }, never>(
        what.kind === "edit"
          ? app.updatePost(WORKSPACE, what.post, { body: asked.text })
          : app.schedulePost(WORKSPACE, what.post, { channelIds: ["ch"], ...(what.dueInMs > 0 && { dueAt: asked.dueAt }) }),
      ))

      // Refused before its commit: it never waited for one.
      held.delete(id)

      if (Result.isSuccess(answer) !== won) wrong.push(`save ${id} of ${what.post} answered ${Result.isSuccess(answer) ? "200" : answer.failure._tag} and ${won ? "won" : "lost"} the post`)

      if (Result.isFailure(answer) && !["Conflict", "Invalid"].includes(answer.failure._tag)) wrong.push(`save ${id} of ${what.post} failed with ${answer.failure._tag}`)
    }, {
      commit: promise,
      read: () => {
        hadCopy = waiting().length > 0
      },
      won: () => {
        won = true
        // An edit takes over the time as it is now, and a reschedule the text.
        accepted.set(what.post, { ...accepted.get(what.post)!, ...(what.kind === "edit" ? { text: asked.text } : { dueAt: asked.dueAt }) })
        const [copy, ...others] = waiting()
        const { text } = accepted.get(what.post)!

        // An edit that found no waiting copy, as after its account was disconnected, has none to change; any other save leaves one.
        const right = copy ? others.length === 0 && copy.text === text && (what.kind === "edit" || copy.due_at === asked.dueAt) : what.kind === "edit" && !hadCopy

        if (!right) {
          wrong.push(`save ${id} won ${what.post} with ${text}, whose waiting copy is ${copy ? `${copy.text} at ${copy.due_at}` : "gone"}`)
        }

        // The copy it read may have been a tried one, which it replaces with a new one instead of changing it.
        if (copy && !connected()) wrong.push(`save ${id} won ${what.post} and left a copy waiting on a disconnected account`)
      },
    })
  }

  /** The publisher sends `text` now: it must be what the last accepted save asked for, and not before its time. */
  const sending = (text: string) => {
    const post = postOf(text)

    if (!isPost(post)) return void wrong.push(`an unknown post was sent: ${text}`)
    const { text: wanted, dueAt } = accepted.get(post)!

    if (text !== wanted) wrong.push(`${text} was sent after ${wanted} was accepted`)

    if (Date.now() < dueAt) wrong.push(`${text} was sent ${dueAt - Date.now()} ms before its accepted time`)
  }

  const deliver = (message: Queued) => {
    let settled = false

    const settle = (retryAfterSeconds?: number) => {
      // Queues takes the first of ack() or retry() for a delivery.
      if (settled || current.getStore()!.dead) return
      settled = true

      if (retryAfterSeconds === undefined) return
      state.queued.push({ ...message, attempts: message.attempts + 1, visibleAt: Date.now() + retryAfterSeconds * 1000 })
    }

    const work = () =>
      Effect.runPromise(
        app.consumeBatch([
          {
            id: String(message.id),
            timestamp: new Date(),
            body: structuredClone(message.body),
            attempts: message.attempts,
            ack: () => settle(),
            retry: (options) => settle(options?.delaySeconds ?? 0),
          },
        ]),
      )

    state.delivered.push(message)
    start(work, { message })
  }

  return {
    ...state,
    jobs,
    /** True inside an invocation that was evicted: what it then reports is not the publisher's doing. */
    evicted: () => current.getStore()?.dead === true,
    /** The Worker is evicted: every invocation now running stops having any effect, and an unacknowledged message comes back. */
    evict: () => {
      for (const job of jobs) {
        if (job.dead) continue
        job.dead = true

        if (job.message) state.queued.push({ ...job.message, attempts: job.message.attempts + 1, visibleAt: Date.now() + 30_000 })
      }

      // A held save of an evicted Worker never commits: letting it go ends it.
      for (const release of held.values()) release("land")
    },
    wrong,
    sending,
    save,
    held: () => [...held.keys()],
    commit: (id: number, how: Commit) => held.get(id)?.(how),
    connected,
    /** The person disconnects the account: its waiting copies are cancelled, and a save that read them loses. */
    disconnect: () => start(() => Effect.runPromise(app.batch(app.disconnectStatements("ch", Date.now())))),
    running: () => [...jobs].filter((job) => !job.dead).length,
    /** A send that never arrives. */
    lose: (id: number) => {
      const index = state.queued.findIndex((m) => m.id === id)

      if (index >= 0) state.queued.splice(index, 1)
    },
    sweep: () => start(() => Effect.runPromise(app.catchUp(Date.now()))),
    deliver: (id: number) => {
      const index = state.queued.findIndex((m) => m.id === id)

      if (index >= 0) deliver(state.queued.splice(index, 1)[0]!)
    },
    /** At-least-once: the queue may hand out a message again after its first delivery began. */
    redeliver: (id: number) => {
      const message = state.delivered.find((m) => m.id === id)

      if (message) deliver(message)
    },
    publications: () =>
      state.db.query<{ id: string; post_id: PostId; state: PublicationState; external_id: string | null; next_check_at: number | null; error_code: string | null }>(
        "SELECT id, post_id, state, external_id, next_check_at, error_code FROM publication ORDER BY post_id, created_at, id",
      ),
  }
}

export type Publisher = Awaited<ReturnType<typeof openPublisher>>
