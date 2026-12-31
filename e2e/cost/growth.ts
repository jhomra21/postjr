/**
 * Local growth test: `bun run cost:growth`. One account grows in one dimension at a time (the copies of one post, its
 * published history, its waiting copies, a thread's parts and images, its accounts) to n, 2n and 4n, and each endpoint is
 * called at each size. An endpoint whose rows read grow faster than the data fails the run. Writes
 * e2e/cost/results/<date>-growth.json. docs/research/cost-model.md explains the method.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Schema } from "effect"
import { LIMITS } from "../../packages/domain/src/api.ts"
import { localState } from "../local-state.ts"
import { Created, postId, PostView, randomJpeg, signUp, type Harness, type Json } from "./client.ts"
import { parseMeterLog } from "./meter-log.ts"
import { commit, mapLimit, startStack, until } from "./run.ts"
import { fakeAddress, queriesByRequest, required, sum, waitPublished } from "./scale.ts"

const PORT_SHIFT = 40
const DAY = 86_400_000

/** log2(rows at 4n / rows at n) / 2: 1 is linear, 2 is quadratic. */
const MAX_EXPONENT = 1.3

/** Growth of fewer rows than this says nothing about its shape. */
const MIN_GROWTH = 200
const IMAGES_PER_PART = 4
const resultsDir = join(import.meta.dirname, "results")

const Me = Schema.Struct({ workspaceId: Schema.String })

/** What the endpoints are called on at one size. */
interface Target {
  /** A post with a scheduled copy on each of `channelIds`. */
  readonly post: string
  /** A copy in a final state, so waiting for it answers at once. */
  readonly copy: string
  readonly channelIds: ReadonlyArray<string>
  readonly content: { readonly [key: string]: Json }
}

interface Dimension {
  readonly name: string
  readonly sizes: readonly [number, number, number]
  /** Brings the account to `size`; the sizes come in order. */
  readonly grow: (size: number) => Promise<Target>
}

interface Sample {
  readonly dimension: string
  readonly size: number
  readonly endpoint: string
  readonly tag: string
}

const main = async () => {
  const started = Date.now()
  const harness: Harness = { failures: [], calls: new Map() }
  const stack = await startStack("growth", PORT_SHIFT)

  try {
    const db = localState(".state-cost-growth")
    const session = required(await signUp(stack.base, 1, started.toString(36), harness), "sign-up")
    const { workspaceId } = required(await session.json(Me, "GET", "/v1/me", "onboarding"), "me")

    const send = async (method: string, path: string, body?: Json) => required(await session.json(PostView, method, path, "onboarding", body), `${method} ${path}`)
    const create = (content: Target["content"]) => send("POST", "/v1/posts", { id: postId(), ...content })
    const schedule = (post: string, channelIds: ReadonlyArray<string>, dueAt?: number) => send("POST", `/v1/posts/${post}/schedule`, { channelIds, dueAt })
    const connect = async (network: "fake" | "bluesky", body: Json) => required(await session.json(Created, "POST", `/v1/channels/${network}`, "onboarding", body), "channel").id

    const publish = async (content: Target["content"], channelId: string) => {
      const { id } = await create(content)
      const copy = (await schedule(id, [channelId])).publications[0]!.id
      await waitPublished(session, copy)

      return { id, copy }
    }

    const first = await connect("fake", { handle: "growth-a" })
    const second = await connect("fake", { handle: "growth-b" })
    const bluesky = await connect("bluesky", { identifier: "growth.example", appPassword: "app-password", service: fakeAddress(PORT_SHIFT) })
    const template = await publish({ body: "Template 0" }, first)
    const templateDone = Date.now()

    /** Every post but the template, with all that hangs from them. */
    const clear = () => {
      const posts = `SELECT id FROM post WHERE workspace_id = '${workspaceId}' AND id <> '${template.id}'`

      for (const table of ["publication_metric", "publication_part", "publish_attempt"]) db.sql(`DELETE FROM ${table} WHERE publication_id IN (SELECT id FROM publication WHERE post_id IN (${posts}))`)

      for (const table of ["publication", "post_variant"]) db.sql(`DELETE FROM ${table} WHERE post_id IN (${posts})`)
      db.sql(`DELETE FROM post WHERE id IN (${posts})`)
    }

    const scheduled = async (content: Target["content"], channelIds: ReadonlyArray<string>) => {
      const { id } = await create(content)
      await schedule(id, channelIds, Date.now() + 3 * DAY)

      return id
    }

    const plain = { body: "The post the endpoints are called on." }
    let rescheduled = ""
    let history = 1
    let waiting = 0

    const dimensions: ReadonlyArray<Dimension> = [
      {
        name: "copies of one post",
        sizes: [40, 80, 160],
        grow: async (size) => {
          rescheduled ||= await scheduled(plain, [first, second])
          // The cancel measured at the last size left nothing waiting.
          await schedule(rescheduled, [first, second], Date.now() + 2 * DAY)
          const rows = db.sql<{ id: string }>(`SELECT id FROM publication WHERE post_id = '${rescheduled}'`).length

          // A reschedule used to cancel an account's waiting copy and add another, and production keeps those rows: cancelled, never tried
          // and older than the copy that replaced them.
          const replaced = Array.from({ length: size - rows }, (_, n) => ({ id: postId(), channel: n % 2 ? second : first, age: (rows + n) * 60_000 }))
          db.sql(`INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, created_at, updated_at)
            SELECT r.value ->> 'id', p.workspace_id, p.post_id, p.channel_id, p.revision, p.snapshot_json, p.due_at - (r.value ->> 'age'), 'cancelled', p.created_at - (r.value ->> 'age'), p.created_at - (r.value ->> 'age') + 60000
            FROM json_each('${JSON.stringify(replaced)}') r JOIN publication p ON p.post_id = '${rescheduled}' AND p.channel_id = r.value ->> 'channel' AND p.state = 'scheduled'`)
          // The edit measured at the last size began a revision, and a post lists only the copies of its own.
          db.sql(`UPDATE publication SET revision = (SELECT revision FROM post WHERE id = post_id) WHERE post_id = '${rescheduled}'`)
          const [oldest] = db.sql<{ id: string }>(`SELECT id FROM publication WHERE post_id = '${rescheduled}' ORDER BY created_at, id LIMIT 1`)

          return { post: rescheduled, copy: oldest!.id, channelIds: [first, second], content: plain }
        },
      },
      {
        name: "published history",
        sizes: [1_000, 2_000, 4_000],
        grow: async (size) => {
          const { publications } = db.clonePosts({ template: template.id, count: size - history, prefix: "Template", from: history, due: { first: Date.now() - 28 * DAY + history * 1_000, step: Math.floor((27 * DAY) / (size - history)) } })
          const ids = `SELECT value FROM json_each('${JSON.stringify(publications)}')`
          db.sql(`UPDATE publication SET published_at = due_at WHERE id IN (${ids})`)
          db.sql(`INSERT INTO publication_metric (publication_id, read_at, likes, replies, reposts) SELECT id, due_at + 3600000, 5, 1, 1 FROM publication WHERE id IN (${ids})`)
          history = size

          return { post: await scheduled(plain, [first]), copy: template.copy, channelIds: [first], content: plain }
        },
      },
      {
        name: "waiting copies",
        sizes: [200, 400, 800],
        grow: async (size) => {
          const one = await scheduled({ body: "Waiting 0" }, [second])
          db.clonePosts({ template: one, count: size - waiting - 1, prefix: "Waiting", from: waiting + 1, due: { first: Date.now() + DAY, step: Math.floor((13 * DAY) / (size - waiting)) } })
          waiting = size

          return { post: await scheduled(plain, [first]), copy: template.copy, channelIds: [first], content: plain }
        },
      },
      {
        name: "thread parts",
        sizes: [LIMITS.threadParts / 4, LIMITS.threadParts / 2, LIMITS.threadParts],
        grow: async (size) => {
          clear()

          const media = await mapLimit(Array.from({ length: (size + 1) * IMAGES_PER_PART }), 8, async () => {
            const uploaded = await session.call("POST", "/v1/media", "onboarding", randomJpeg(), "image/jpeg")

            return { assetId: Schema.decodeUnknownSync(Created)(await uploaded.json()).id, alt: "A photo of the sea" }
          })

          const imagesOf = (part: number) => media.slice(part * IMAGES_PER_PART, (part + 1) * IMAGES_PER_PART)
          const content = { body: "Part 1", media: imagesOf(0), thread: Array.from({ length: size }, (_, i) => ({ body: `Part ${i + 2}`, media: imagesOf(i + 1) })) }
          const { copy } = await publish(content, bluesky)

          return { post: await scheduled(content, [bluesky]), copy, channelIds: [bluesky], content }
        },
      },
      {
        name: "accounts",
        sizes: [LIMITS.channels / 4, LIMITS.channels / 2, LIMITS.channels],
        grow: async (size) => {
          clear()
          const connected = db.sql<{ id: string }>(`SELECT id FROM channel WHERE workspace_id = '${workspaceId}' AND network = 'fake'`).map((row) => row.id)
          const channelIds = [...connected, ...(await mapLimit(Array.from({ length: size - connected.length }), 8, (_, i) => connect("fake", { handle: `growth-${size}-${i}` })))]

          return { post: await scheduled(plain, channelIds), copy: template.copy, channelIds, content: plain }
        },
      },
    ]

    const samples: Array<Sample> = []

    const measure = async (dimension: string, size: number, { post, copy, channelIds, content }: Target) => {
      const call = async (endpoint: string, method: string, path: string, body?: Json) => {
        const tag = `step-${samples.length + 1}` as const
        samples.push({ dimension, size, endpoint, tag })
        await (await session.call(method, path, tag, body)).text()
      }

      const list = (name: string, query: string) => call(`publications list, ${name}`, "GET", `/v1/publications?${query}`)
      await call("post get", "GET", `/v1/posts/${post}`)
      await call("posts list", "GET", "/v1/posts?limit=200")
      await call("posts search", "GET", "/v1/posts?q=nothingmatchesthis&limit=20")
      await list("upcoming", "state=scheduled,claimed,publishing,processing&limit=500")
      await list("published", "state=published&limit=200")
      await list("cancelled", "state=cancelled&limit=200")
      await list("all", "limit=500")
      // Its few rows lie past every copy a newer one replaced.
      await list("past replaced copies", "state=published,failed,cancelled&limit=5")
      await call("single publication", "GET", `/v1/publications/${copy}`)
      await call("wait", "POST", "/v1/publications/wait", { ids: [copy], timeoutMs: 1_000 })
      await call("analytics", "GET", "/v1/analytics")
      await call("channels list", "GET", "/v1/channels")
      const fresh = await create(content)
      await call("schedule", "POST", `/v1/posts/${fresh.id}/schedule`, { channelIds, dueAt: Date.now() + 3 * DAY })
      await call("reschedule", "POST", `/v1/posts/${post}/schedule`, { channelIds, dueAt: Date.now() + 4 * DAY })
      await call("patch", "PATCH", `/v1/posts/${post}`, { body: `Edited at ${size}` })
      await call("cancel", "POST", `/v1/posts/${post}/cancel`)
    }

    for (const { name, sizes, grow } of dimensions) {
      clear()

      for (const size of sizes) await measure(name, size, await grow(size))
      console.log(`${name}: measured at ${sizes.join(", ")} after ${((Date.now() - started) / 1000).toFixed(0)} s`)
    }

    if (harness.failures.length > 0) throw new Error(`${harness.failures.length} request(s) failed, first ${JSON.stringify(harness.failures[0])}`)
    const lastTag = samples.at(-1)!.tag
    await until("the meter log", () => parseMeterLog(stack.log).some((r) => r.u === "worker.fetch" && r.tag === lastTag), 30_000)

    const records = parseMeterLog(stack.log)
    const queries = queriesByRequest(records)
    const requests = new Map(records.flatMap((r) => (r.u === "worker.fetch" ? [[String(r.tag), r.r!] as const] : [])))
    const total = (request: string, unit: "rr" | "rw") => sum((queries.get(request) ?? []).map((q) => Number(q[unit])))

    const results = [...Map.groupBy(samples, (s) => `${s.dimension}\u0000${s.endpoint}`).values()].map((list) => {
      const rowsRead = list.map((s) => total(requests.get(s.tag)!, "rr"))
      const [low, high] = [rowsRead[0]!, rowsRead.at(-1)!]
      const exponent = Math.round(Math.log2(high / low) * 50) / 100

      return {
        dimension: list[0]!.dimension,
        endpoint: list[0]!.endpoint,
        sizes: list.map((s) => s.size),
        rowsRead,
        rowsWritten: list.map((s) => total(requests.get(s.tag)!, "rw")),
        exponent,
        fails: exponent > MAX_EXPONENT && high - low > MIN_GROWTH,
      }
    })

    const queueRowsWritten = sum(records.flatMap((r) => (r.u === "worker.queue" && r.t <= templateDone + 500 ? [total(r.r!, "rw")] : [])))
    const report = { commit: commit(), date: new Date().toISOString().slice(0, 10), seconds: Math.round((Date.now() - started) / 1000), maxExponent: MAX_EXPONENT, minGrowth: MIN_GROWTH, queueRowsWrittenPerPublishedCopy: queueRowsWritten, results }
    mkdirSync(resultsDir, { recursive: true })
    const path = join(resultsDir, `${report.date}-growth.json`)
    writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)

    console.table(results.map((r) => ({ dimension: r.dimension, endpoint: r.endpoint, n: r.sizes[0], "rows at n": r.rowsRead[0], "at 2n": r.rowsRead[1], "at 4n": r.rowsRead[2], exponent: r.exponent, verdict: r.fails ? "FAIL" : "ok" })))
    console.log(`queue work for one published copy: ${queueRowsWritten} rows written`)
    console.log(`wrote ${path} after ${report.seconds} s`)

    for (const r of results.filter((r) => r.fails)) {
      console.log(`FAIL ${r.endpoint} grows with ${r.dimension}: ${r.rowsRead.join(" / ")} rows read at ${r.sizes.join(" / ")}, exponent ${r.exponent} (limit ${MAX_EXPONENT})`)
      process.exitCode = 1
    }
  } finally {
    await stack.stop()
  }
}

await main()
