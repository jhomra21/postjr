// The real publisher (due.ts, consume.ts) in this process. D1 is bun:sqlite, the queue is an array, the workspace's Durable Object
// does nothing, and the network is whatever answers the adapter's fetch.
import type { PublicationState } from "../../packages/domain/src/publication.ts"
import type { Message } from "../../apps/worker/src/publisher/messages.ts"
import { plugin } from "bun"
import { AsyncLocalStorage } from "node:async_hooks"
import { Effect } from "effect"
import { d1 } from "./d1.ts"
import { NETWORK_URL } from "./network.ts"

export const WORKSPACE = "ws"

export const PUBLICATIONS = ["pub1", "pub2"] as const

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
}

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
    return trial().db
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
  const [due, consume, crypto, fake] = await Promise.all([
    import("../../apps/worker/src/publisher/due.ts"),
    import("../../apps/worker/src/publisher/consume.ts"),
    import("../../apps/worker/src/crypto.ts"),
    import("../../packages/providers/src/fake.ts"),
  ])

  return { catchUp: due.catchUp, consumeBatch: consume.consumeBatch, encrypt: crypto.encrypt, fakeCredentials: fake.fakeCredentials }
}

let loaded: ReturnType<typeof load> | undefined

export const openPublisher = async () => {
  loaded ??= load()
  const app = await loaded
  const state = createTrial()
  const jobs = new Set<Job>()
  const now = Date.now()

  const start = <A>(work: () => Promise<A>, message?: Queued) => {
    const job: Job = { trial: state, message, dead: false }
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

  for (const [index, id] of PUBLICATIONS.entries()) {
    const post = `post${index + 1}`
    state.db.run("INSERT INTO post (id, workspace_id, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)", post, WORKSPACE, id, now)
    // The second is due a minute later, so a sweep can find one, the other, or both.
    state.db.run(
      `INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, created_at, updated_at)
       VALUES (?1, ?2, ?3, 'ch', 1, ?4, ?5, 'scheduled', ?6, ?6)`,
      id, WORKSPACE, post, JSON.stringify({ text: id, images: [] }), now + index * 60_000, now,
    )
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
    start(work, message)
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
    },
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
      state.db.query<{ id: string; state: PublicationState; external_id: string | null; next_check_at: number | null }>(
        "SELECT id, state, external_id, next_check_at FROM publication ORDER BY id",
      ),
  }
}

export type Publisher = Awaited<ReturnType<typeof openPublisher>>
