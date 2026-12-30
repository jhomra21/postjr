/**
 * Local scale test: `bun e2e/cost/scale.ts [workspaces=4000]`. It runs the same probes at a tenth of the size and at the
 * full size, each on a fresh stack: two signed-up users ("small", "large") whose data is identical at both sizes, beside
 * that many other synthetic workspaces (scale-fill.ts). Each endpoint is called one at a time, then the hourly and daily
 * scheduled runs. A statement whose rows read grow with the number of other workspaces does not scale. Writes
 * e2e/cost/results/<date>-scale.json. docs/research/cost-model.md explains the method.
 */
import type { Database } from "bun:sqlite"
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"
import { Schema } from "effect"
import { ORPHAN_ASSETS_SQL } from "../../apps/worker/src/media-sweep.ts"
import { ANALYTICS_CRON, MAINTENANCE_CRON } from "../../packages/domain/src/publication.ts"
import { derivePasswordKey } from "../../packages/domain/src/password.ts"
import { Created, PostView, postId, randomJpeg, signUp, type Harness, type Json, type Session } from "./client.ts"
import { parseMeterLog, Sizes, type MeterRecord } from "./meter-log.ts"
import { PRICES } from "../fake/stripe.ts"
import { commit, cron, startStack, until, type Stack } from "./run.ts"
import { AGENT_TOKENS_EACH, fill, LARGE_TOKENS_EACH, openD1, rowCounts, SHARED_CLIENTS, type Probe } from "./scale-fill.ts"

const PORT_SHIFT = 20
const REPEATS = 5
const DAY = 86_400_000
const HOUR = 3_600_000
const resultsDir = join(import.meta.dirname, "results")
const workerSrc = join(import.meta.dirname, "..", "..", "apps", "worker", "src")

const ENV = {
  // Billing is on, as in production, so plan checks read the subscription. The fake network answers as Stripe.
  E2E_STRIPE_SECRET_KEY: "sk_test_fake",
  E2E_STRIPE_WEBHOOK_SECRET: "whsec_fake",
  E2E_STRIPE_PRICE_ID: PRICES.starter.month,
  E2E_STRIPE_PRICE_AGENCY_MONTHLY: PRICES.agency.month,
  BUN_OPTIONS: `--preload=${join(import.meta.dirname, "full-sql.preload.ts").replaceAll("\\", "/")}`,
}

interface Call {
  readonly tag: string
  readonly probe: string
  readonly endpoint: string
  readonly from: number
  readonly to: number
}

interface Query {
  readonly sql: string
  readonly rr: number
  readonly rw: number
  readonly ms: number
  readonly returned: number
  readonly batch: boolean
  readonly t: number
}

const Metered = Schema.Struct({ sql: Schema.String, rr: Schema.Finite, rw: Schema.Finite, ms: Schema.Finite, returned: Schema.Finite, batch: Schema.Boolean, t: Schema.Finite })
const decodeQuery = Schema.decodeUnknownSync(Metered)

const median = (values: ReadonlyArray<number>) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0
export const sum = (values: ReadonlyArray<number>) => values.reduce((total, value) => total + value, 0)

/** A batch is one round trip to D1; the meter logs its statements back to back. */
const roundTrips = (queries: ReadonlyArray<Query>) => queries.filter((q, i) => !(q.batch && queries[i - 1]?.batch && q.t - queries[i - 1]!.t <= 2)).length

export const queriesByRequest = (records: ReadonlyArray<MeterRecord>) => Map.groupBy(records.filter((r) => r.u === "d1"), (r) => r.r ?? "")

const sent = (records: ReadonlyArray<MeterRecord>) => sum(records.flatMap((r) => (r.u === "queue.send" ? [Schema.decodeUnknownSync(Sizes)(r.sizes).length] : [])))

// ---------------------------------------------------------------- setup

const PostId = Schema.Struct({ id: Schema.String, publications: Schema.Array(Schema.Struct({ id: Schema.String })) })
const State = Schema.Struct({ state: Schema.String })
const Me = Schema.Struct({ userId: Schema.String, workspaceId: Schema.String })
const Uploaded = Schema.Struct({ id: Schema.String })

export const required = <A>(value: A | undefined | null, what: string): A => {
  if (value === undefined || value === null) throw new Error(`setup failed: ${what}`)

  return value
}

const upload = async (session: Session, tag: `step-${string}`) => session.call("POST", "/v1/media", tag, randomJpeg(), "image/jpeg")

export const waitPublished = async (session: Session, publicationId: string) =>
  until(`publication ${publicationId}`, async () => {
    const got = await session.json(State, "GET", `/v1/publications/${publicationId}?view=brief`, "verify")

    if (got?.state === "failed" || got?.state === "unconfirmed") throw new Error(`publication ${publicationId} ${got.state}`)

    return got?.state === "published"
  }, 60_000, 500)

/** Signs up, gets a plan and connects `channels` fake accounts, all through the API but the subscription row. */
const account = async (stack: Stack, db: Database, harness: Harness, index: number, runId: string, channels: number) => {
  const session = required(await signUp(stack.base, index, runId, harness), "sign-up")
  const me = required(await session.json(Me, "GET", "/v1/me", "onboarding"), "me")
  db.query(`INSERT INTO subscription (workspace_id, stripe_customer_id, stripe_subscription_id, status, current_period_end, trial_used, updated_at, reconciled_at, price_id)
    VALUES (?1, ?2, ?3, 'active', ?4, 1, ?5, ?5, ?6)`).run(me.workspaceId, `cus_probe_${index}`, `sub_syn_probe_${index}`, Date.now() + 20 * DAY, Date.now(), PRICES.agency.month)
  const ids: Array<string> = []

  for (let c = 0; c < channels; c++) ids.push(required(await session.json(Created, "POST", "/v1/channels/fake", "onboarding", { handle: `probe-${index}-${c}` }), "channel").id)

  return { session, me, channels: ids }
}

/** The rows the Worker writes for one image post and one text post, which the fill copies. */
const writeTemplates = async (session: Session, channels: ReadonlyArray<string>) => {
  const uploaded = await upload(session, "step-template")
  const asset = Schema.decodeUnknownSync(Uploaded)(await uploaded.json())

  for (const media of [[{ assetId: asset.id, alt: "A photo of the sea" }], []]) {
    const id = postId()
    required(await session.json(PostView, "POST", "/v1/posts", "onboarding", { id, body: "Template post about our launch week.", media, channelIds: [channels[0]!] }), "template post")
    const scheduled = required(await session.json(PostView, "POST", `/v1/posts/${id}/schedule`, "onboarding", { channelIds: [channels[0]!] }), "template publish")
    await waitPublished(session, scheduled.publications[0]!.id)
  }
}

// ---------------------------------------------------------------- measured requests

interface Person {
  readonly probe: Probe["name"]
  readonly session: Session
  readonly channels: ReadonlyArray<string>
  readonly workspaceId: string
  readonly password: string
  apiKey: string | undefined
}

const UPCOMING = "state=scheduled,claimed,publishing,processing"
const CALENDAR = "scheduled,claimed,publishing,processing,published,failed,unconfirmed"

/** The reads of the web app (apps/web/src/api.ts, e2e/cost/user.ts), by the label the report uses. */
const reads = (db: Database, person: Person, now: number): ReadonlyArray<readonly [string, string]> => {
  const one = (sql: string) => db.query<{ id: string }, [string]>(sql).get(person.workspaceId)!.id
  const publication = one("SELECT id FROM publication WHERE workspace_id = ?1 AND state = 'published' ORDER BY due_at DESC LIMIT 1")
  const post = one("SELECT post_id AS id FROM review_link WHERE workspace_id = ?1 ORDER BY id LIMIT 1")
  const media = one("SELECT id FROM media_asset WHERE workspace_id = ?1 ORDER BY id LIMIT 1")
  const range = (days: number, back: number) => `from=${now - back * DAY}&to=${now - back * DAY + days * DAY}&state=${CALENDAR}&limit=500`

  const paths = [
    "/api/auth/get-session", "/api/auth/list-accounts", "/api/auth/passkey/list-user-passkeys",
    "/v1/me", "/v1/health", "/v1/channels", "/v1/groups",
    `/v1/publications?${UPCOMING}&limit=500`, "/v1/publications?state=failed&limit=200", "/v1/publications?state=unconfirmed&limit=200",
    "/v1/publications?state=published&limit=200", "/v1/publications?state=published,failed,cancelled&limit=200",
    "/v1/posts?limit=200", "/v1/posts?limit=50", "/v1/posts?q=launch&limit=20", "/v1/posts?q=nothingmatchesthis&limit=20",
    "/v1/api-keys", "/v1/connected-agents", "/v1/feeds", "/v1/webhooks", "/v1/series", "/v1/billing",
  ]

  return [
    ...paths.map((path) => [`GET ${path}`, path] as const),
    ["GET /v1/publications (calendar, 30 days)", `/v1/publications?${range(30, 15)}`],
    ["GET /v1/publications (calendar, week)", `/v1/publications?${range(7, 3)}`],
    ["GET /v1/publications (calendar, month 3 back)", `/v1/publications?${range(31, 90)}`],
    ["GET /v1/publications/:id", `/v1/publications/${publication}`],
    ["GET /v1/posts/:id", `/v1/posts/${post}`],
    ["GET /v1/posts/:id/review", `/v1/posts/${post}/review`],
    ["GET /v1/media/:id", `/v1/media/${media}`],
    ["GET /v1/analytics (30 days)", "/v1/analytics"],
    ["GET /v1/analytics (7 days)", `/v1/analytics?from=${now - 7 * DAY}&to=${now}`],
    ["GET /v1/analytics (90 days)", `/v1/analytics?from=${now - 90 * DAY}&to=${now}`],
  ]
}

const createMeasure = (calls: Array<Call>) => {
  let next = 0

  return async (probe: string, endpoint: string, send: (tag: `step-${string}`) => Promise<Response>) => {
    const tag = `step-${++next}` as const
    const from = Date.now()
    const response = await send(tag)
    const body = await response.text()

    if (!response.ok) console.log(`FAILED ${probe} ${endpoint}: ${response.status} ${body.slice(0, 200)}`)
    calls.push({ tag, probe, endpoint, from, to: Date.now() })

    return body
  }
}

type Measure = ReturnType<typeof createMeasure>

const readPhase = async (stack: Stack, db: Database, measure: Measure, person: Person, now: number) => {
  for (const [endpoint, path] of reads(db, person, now)) {
    for (let i = 0; i < REPEATS; i++) await measure(person.probe, endpoint, (tag) => person.session.call("GET", path, tag))
  }

  if (person.apiKey) {
    for (let i = 0; i < REPEATS; i++) {
      await measure(person.probe, "GET /v1/publications (API key)", (tag) =>
        fetch(`${stack.base}/v1/publications?${UPCOMING}&limit=500`, { headers: { authorization: `Bearer ${person.apiKey}`, "x-meter-tag": tag } }))
    }
  }
}

const writePhase = async (stack: Stack, measure: Measure, person: Person) => {
  const { probe, session, channels } = person
  const id = postId()
  const channelIds = channels.slice(0, 2)
  const call = (endpoint: string, method: string, path: string, body?: Json) => measure(probe, endpoint, (tag) => session.call(method, path, tag, body))
  const view = (text: string) => Schema.decodeUnknownSync(PostView)(JSON.parse(text))
  const draft = view(await call("POST /v1/posts (draft)", "POST", "/v1/posts", { id, body: "A new draft for the scale test.", channelIds }))
  const edited = view(await call("PATCH /v1/posts/:id (edit)", "PATCH", `/v1/posts/${id}`, { body: "An edited draft for the scale test.", channelIds, expectedRevision: draft.revision }))
  await call("POST /v1/posts/check", "POST", "/v1/posts/check", { body: "A new draft for the scale test.", channelIds })
  await call("POST /v1/posts/:id/schedule", "POST", `/v1/posts/${id}/schedule`, { channelIds, dueAt: Date.now() + 2 * DAY })
  await call("POST /v1/posts/:id/schedule (reschedule)", "POST", `/v1/posts/${id}/schedule`, { channelIds, dueAt: Date.now() + 3 * DAY })
  await call("POST /v1/posts/:id/cancel", "POST", `/v1/posts/${id}/cancel`)
  await call("DELETE /v1/posts/:id", "DELETE", `/v1/posts/${edited.id}`)
  await measure(probe, "POST /v1/media (image upload)", (tag) => upload(session, tag))
  await call("POST /v1/channels/fake (connect)", "POST", "/v1/channels/fake", { handle: `${probe}-extra` })

  const reviewed = postId()
  await call("POST /v1/posts (draft)", "POST", "/v1/posts", { id: reviewed, body: "A post a client reviews.", channelIds })
  const link = Schema.decodeUnknownSync(Schema.Struct({ url: Schema.String }))(JSON.parse(await call("POST /v1/posts/:id/review-links", "POST", `/v1/posts/${reviewed}/review-links`, {})))
  const token = link.url.split("/").at(-1)!
  await measure(probe, "GET /v1/review/:token (client)", (tag) => fetch(`${stack.base}/v1/review/${token}`, { headers: { "x-meter-tag": tag, "cf-connecting-ip": "10.9.9.9" } }))

  // Publish one copy now, through the queue, to the fake network.
  const published = postId()
  await call("POST /v1/posts (draft)", "POST", "/v1/posts", { id: published, body: "Published now by the scale test.", channelIds: [channels[0]!] })
  const from = Date.now()
  const scheduled = Schema.decodeUnknownSync(PostId)(JSON.parse(await call("POST /v1/posts/:id/schedule (publish now)", "POST", `/v1/posts/${published}/schedule`, { channelIds: [channels[0]!] })))
  await waitPublished(session, scheduled.publications[0]!.id)
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  queueWindows.push({ probe, from, to: Date.now() })

  await measure(probe, "POST /api/auth/sign-in/email", (tag) =>
    fetch(`${stack.base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: stack.base, "x-meter-tag": tag, "cf-connecting-ip": "10.8.8.8" },
      body: JSON.stringify({ email: session.email, password: person.password }),
    }))
}

const queueWindows: Array<{ probe: string; from: number; to: number }> = []

// ---------------------------------------------------------------- scheduled runs and their caps

const count = (db: Database, sql: string, ...params: Array<number>) => db.query<{ n: number }, Array<number>>(`SELECT COUNT(*) AS n FROM (${sql})`).get(...params)!.n

/** What each scheduled step has waiting, so a fixed cap shows as work left over. */
const backlog = (db: Database, now: number) => {
  db.exec("BEGIN")
  const sweep = db.query<{ r2_key: string }, [number, number, string]>(ORPHAN_ASSETS_SQL)
  const orphans = sum(db.query<{ id: string }, []>("SELECT id FROM workspace").all().map(({ id }) => sweep.all(now - 7 * DAY, -1, id).length))
  db.exec("ROLLBACK")

  return {
    duePublications: count(db, "SELECT 1 FROM publication WHERE state = 'scheduled' AND due_at <= ?1", now),
    pendingWebhookDeliveries: count(db, "SELECT 1 FROM webhook_delivery WHERE state = 'pending' AND next_attempt_at <= ?1", now),
    orphanMedia: orphans,
    staleSubscriptions: count(db, "SELECT 1 FROM subscription WHERE status IN ('trialing','active','past_due','incomplete') AND stripe_subscription_id IS NOT NULL AND max(event_created, coalesce(reconciled_at, 0)) < ?1", now - 23 * HOUR),
    workspacesWithPostDeadlines: count(db, "SELECT DISTINCT workspace_id FROM publication WHERE state IN ('scheduled','claimed','publishing','processing','unconfirmed')"),
    workspacesWithFeedOrWebhookDeadlines: count(db, "SELECT workspace_id FROM feed WHERE status = 'active' UNION SELECT workspace_id FROM webhook_delivery WHERE state = 'pending'"),
    metricChannelsDue: count(db, "SELECT DISTINCT channel_id FROM publication WHERE metrics_due_at <= ?1", now),
    metricCopiesDue: count(db, "SELECT 1 FROM publication WHERE metrics_due_at <= ?1", now),
    channelsNeedingHealthCheck: count(db, "SELECT 1 FROM channel WHERE status = 'active' AND (last_checked_at IS NULL OR last_checked_at < ?1)", now - 23 * HOUR),
    channelsNeedingRefresh: count(db, "SELECT 1 FROM channel WHERE status = 'active' AND access_expires_at IS NOT NULL AND access_expires_at < ?1", now + 7 * DAY),
    expiredWebhookDeliveries: count(db, "SELECT 1 FROM webhook_delivery WHERE created_at < ?1", now - 7 * DAY),
  }
}

/** Lost alarms: copies the workspaces' own alarms should have claimed, which only the cron is left to claim. Text only, so they publish without stored media. */
const loseAlarms = (db: Database, now: number, n: number) =>
  db.query(`UPDATE publication SET due_at = ?1 - 60000 WHERE id IN (
    SELECT p.id FROM publication p WHERE p.state = 'scheduled' AND p.due_at > ?1 + 3600000 AND json_array_length(p.snapshot_json, '$.images') = 0
      AND p.workspace_id NOT IN (SELECT workspace_id FROM webhook_endpoint) AND p.id LIKE '0%' ORDER BY p.id LIMIT ?2)`).run(now, n)

/** One scheduled run, with its queue drained; the records are those logged in its window. */
const scheduledRun = async (stack: Stack, db: Database, expression: string, prepare: (now: number) => void | Promise<void>) => {
  await prepare(Date.now())
  const now = Date.now()
  const before = backlog(db, now)
  const window = await cron(stack, now, { expression, timeoutMs: 40 * 60_000 })

  return { window, before, after: backlog(db, now) }
}

const prepareHourly = (db: Database) => (now: number) => {
  // One hour of the reads the schedule says are due in the hour ahead.
  db.query("UPDATE publication SET metrics_due_at = ?1 - 1000 WHERE metrics_due_at > ?1 AND metrics_due_at <= ?1 + 3600000").run(now)
  loseAlarms(db, now, 100)
}

/**
 * The daily billing comparison reads every row not compared for a day. The fake Stripe answers 404 for a subscription made by SQL, which would
 * cancel it, so one workspace gets a real one through the fake's own Checkout, whose webhooks write its row, and the fake answers for the others with that one.
 */
const staleBilling = async (stack: Stack, db: Database, now: number) => {
  const price = PRICES.starter.month
  const post = (path: string, body: URLSearchParams | string) => fetch(`${ENV_FAKE()}${path}`, { method: "POST", headers: { authorization: `Bearer ${ENV.E2E_STRIPE_SECRET_KEY}` }, body, redirect: "manual" })
  await post("/__stripe/config", JSON.stringify({ webhookUrl: `${stack.base}/v1/billing/webhook`, secret: ENV.E2E_STRIPE_WEBHOOK_SECRET }))
  const { workspace_id } = db.query<{ workspace_id: string }, []>("SELECT workspace_id FROM subscription WHERE stripe_subscription_id LIKE 'sub_syn_%' ORDER BY workspace_id LIMIT 1").get()!
  db.query("DELETE FROM subscription WHERE workspace_id = ?1").run(workspace_id)

  const created = await post("/stripe/v1/checkout/sessions", new URLSearchParams({
    mode: "subscription", "line_items[0][price]": price, "line_items[0][quantity]": "1", "metadata[price_id]": price, "metadata[workspace_id]": workspace_id,
    "subscription_data[metadata][workspace_id]": workspace_id, client_reference_id: workspace_id, payment_method_collection: "always",
    "managed_payments[enabled]": "true", success_url: `${stack.base}/settings`, cancel_url: `${stack.base}/settings`,
  }))

  const session = Schema.decodeUnknownSync(Uploaded)(await created.json())
  const paid = await post(`/stripe/pay/${session.id}/complete`, "")

  if (paid.status !== 303) throw new Error(`fake checkout failed: ${paid.status}`)
  db.query("UPDATE subscription SET event_created = ?1, reconciled_at = 0").run(now - 10 * DAY)
}

const prepareDaily = (stack: Stack, db: Database) => async (now: number) => {
  await staleBilling(stack, db, now)
  db.query("UPDATE channel SET last_checked_at = ?1 - 86400000 WHERE status = 'active'").run(now)
  // One account in twenty has a token that expires within the week.
  db.exec("UPDATE channel SET access_expires_at = unixepoch() * 1000 + 86400000 WHERE rowid % 20 = 0")
  db.exec("DELETE FROM maintenance_task")
  loseAlarms(db, now, 100)
}

// ---------------------------------------------------------------- analysis

interface Use {
  readonly endpoint: string
  readonly probe: string
  readonly queries: ReadonlyArray<Query>
}

/** For each call: the queries its request made, and the ones made while it ran by no request (a Durable Object, or work after the answer). */
const usesOf = (records: ReadonlyArray<MeterRecord>, calls: ReadonlyArray<Call>) => {
  const byRequest = queriesByRequest(records)
  const requestOfTag = new Map(records.flatMap((r) => (r.u === "worker.fetch" ? [[String(r.tag), r] as const] : [])))
  const measured = new Set([...requestOfTag].flatMap(([tag, r]) => (tag === "" ? [] : [r.r!])))
  const loose = records.filter((r) => r.u === "d1" && (r.r === undefined || !byRequest.has(r.r)))

  return calls.map((call) => {
    const fetch = requestOfTag.get(call.tag)

    if (!fetch) throw new Error(`no meter record for ${call.endpoint} (${call.tag})`)

    return {
      call,
      ms: Number(fetch.ms),
      queries: (byRequest.get(fetch.r!) ?? []).map((r) => decodeQuery(r)),
      background: loose.flatMap((r) => (r.t >= call.from && r.t <= call.to && !measured.has(r.r ?? "") ? [decodeQuery(r)] : [])),
    }
  })
}

/**
 * Where a statement is written: the file and line where its opening text is, preferring the literal that ends where the match ends.
 * A statement whose opening is built in code is placed by the longest stretch of its text found anywhere.
 */
const sourceIndex = () => {
  const files = readdirSync(workerSrc, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith(".ts")).map((f) => join(f.parentPath, f.name))

  const texts = files.map((file) => {
    let text = ""
    const lines: Array<number> = []

    readFileSync(file, "utf8").split("\n").forEach((line, index) => {
      const flat = `${line.replace(/\s+/g, " ").trim()} `
      text += flat

      for (let i = 0; i < flat.length; i++) lines.push(index + 1)
    })

    return { file: relative(join(workerSrc, "..", "..", ".."), file).replaceAll("\\", "/"), text, lines }
  })

  const opening = (sql: string) => {
    for (let length = sql.length; length >= Math.min(sql.length, 40); length--) {
      const head = sql.slice(0, length)

      const found = texts.flatMap(({ file, text, lines }) => {
        const at = text.indexOf(head)

        return at < 0 ? [] : [{ ends: "`\"".includes(text[at + length] ?? " "), at: `${file}:${lines[at]}` }]
      })

      if (found.length > 0) return (found.find((f) => f.ends) ?? found[0]!).at
    }

    return undefined
  }

  return (sql: string) => {
    const atOpening = opening(sql)

    if (atOpening) return atOpening
    let best = { length: 0, at: "generated (Better Auth)" }

    for (let start = 0; start < sql.length - 20; start += 4) {
      for (const { file, text, lines } of texts) {
        let length = Math.max(best.length + 1, 24)
        let found = -1

        while (start + length <= sql.length) {
          const at = text.indexOf(sql.slice(start, start + length))

          if (at < 0) break
          found = at
          length += 4
        }

        if (found >= 0) best = { length: length - 4, at: `${file}:${lines[found]}` }
      }
    }

    return best.at
  }
}

const planOf = (db: Database, sql: string) => {
  try {
    return db.query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`).all().map((row) => row.detail)
  } catch (error) {
    return [`not explained: ${String(error)}`]
  }
}

interface Measured {
  readonly workspaces: number
  readonly endpoints: ReadonlyArray<ReturnType<typeof endpointRows>[number]>
  readonly statements: Map<string, Map<string, { rows: number; returned: number; written: number; calls: number; maxMs: number; total: number; endpoints: Set<string> }>>
  readonly plans: Map<string, ReadonlyArray<string>>
  readonly cron: ReadonlyArray<{ readonly run: string }>
  readonly storage: unknown
  readonly indexes: ReadonlyArray<string>
  readonly rows: Record<string, number>
  readonly databaseBytes: number
  readonly background: ReadonlyArray<{ endpoint: string; probe: string; statements: number; rowsRead: number }>
  readonly failures: number
}

/** Rows a statement read per call, per probe: the most any endpoint saw, each the median of its calls. */
const statementsOf = (uses: ReadonlyArray<Use>) =>
  new Map(
    [...Map.groupBy(uses.flatMap((use) => use.queries.map((q) => ({ ...q, endpoint: use.endpoint, probe: use.probe }))), (q) => q.sql)].map(([sql, all]) => [
      sql,
      new Map([...Map.groupBy(all, (q) => q.probe)].map(([probe, ofProbe]) => {
        const perEndpoint = [...Map.groupBy(ofProbe, (q) => q.endpoint).values()]

        return [probe, {
          rows: Math.max(...perEndpoint.map((list) => median(list.map((q) => q.rr)))),
          returned: Math.max(...perEndpoint.map((list) => median(list.map((q) => q.returned)))),
          written: Math.max(...perEndpoint.map((list) => median(list.map((q) => q.rw)))),
          calls: ofProbe.length,
          total: sum(ofProbe.map((q) => q.rr)),
          maxMs: Math.max(...ofProbe.map((q) => q.ms)),
          endpoints: new Set(ofProbe.map((q) => q.endpoint)),
        }]
      })),
    ]),
  )

const endpointRows = (uses: ReturnType<typeof usesOf>) =>
  [...Map.groupBy(uses, (u) => `${u.call.probe}\u0000${u.call.endpoint}`).values()].map((list) => ({
    probe: list[0]!.call.probe,
    endpoint: list[0]!.call.endpoint,
    calls: list.length,
    queries: median(list.map((u) => u.queries.length)),
    roundTrips: median(list.map((u) => roundTrips(u.queries))),
    rowsRead: median(list.map((u) => sum(u.queries.map((q) => q.rr)))),
    rowsWritten: median(list.map((u) => sum(u.queries.map((q) => q.rw)))),
    ms: median(list.map((u) => u.ms)),
    d1Ms: Math.round(median(list.map((u) => sum(u.queries.map((q) => q.ms)))) * 10) / 10,
  }))

const storageOf = (db: Database) => {
  const bytes = db.query<{ name: string; table: string; type: string; bytes: number }, []>(
    `SELECT s.name, coalesce(m.tbl_name, s.name) AS "table", coalesce(m.type, 'table') AS type, SUM(s.pgsize) AS bytes
     FROM dbstat s LEFT JOIN sqlite_master m ON m.name = s.name GROUP BY s.name ORDER BY bytes DESC`,
  ).all()

  const columns = (table: string) => {
    const names = db.query<{ name: string }, []>(`SELECT name FROM pragma_table_info('${table}')`).all().map((c) => c.name)
    const row = db.query<Record<string, number>, []>(`SELECT ${names.map((n) => `AVG(coalesce(length(CAST("${n}" AS BLOB)), 0)) AS "${n}"`).join(", ")} FROM "${table}"`).get()!

    return Object.fromEntries(Object.entries(row).map(([name, value]) => [name, Math.round(value * 10) / 10]).sort((a, b) => Number(b[1]) - Number(a[1])))
  }

  const publications = db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM publication").get()!.n
  const perPublication = ["publication", "publish_attempt", "publication_metric", "publication_part", "webhook_delivery"]

  return {
    bytes,
    publications,
    bytesPerPublication: Object.fromEntries(perPublication.map((table) => [table, Math.round(sum(bytes.filter((b) => b.table === table).map((b) => b.bytes)) / publications)])),
    averageColumnBytes: Object.fromEntries(["publication", "publish_attempt", "post"].map((table) => [table, columns(table)])),
  }
}

// ---------------------------------------------------------------- one size

const measureAt = async (workspaces: number): Promise<Measured> => {
  const harness: Harness = { failures: [], calls: new Map() }
  // A folder per size: this process keeps the last size's database open, so Windows would not let the next Worker wipe it.
  const name = `scale-${workspaces}`
  const stateDir = join(import.meta.dirname, "..", `.state-cost-${name}`)
  const stack = await startStack(name, PORT_SHIFT, true, ENV)
  queueWindows.length = 0
  console.log(`[${workspaces}] stack up at ${stack.base}`)

  try {
    const db = openD1(stateDir)
    const runId = Date.now().toString(36)
    const template = await account(stack, db, harness, 1, runId, 1)
    const small = await account(stack, db, harness, 2, runId, 3)
    const large = await account(stack, db, harness, 3, runId, 6)
    await writeTemplates(template.session, template.channels)

    const fillStart = Date.now()
    await fill(db, {
      workspaces,
      now: Date.now(),
      masterKey: readFileSync(join(stateDir, ".master-key"), "utf8").trim(),
      probes: [{ name: "small", ...small.me }, { name: "large", ...large.me }],
      template: template.me.workspaceId,
    })
    console.log(`[${workspaces}] filled in ${((Date.now() - fillStart) / 1000).toFixed(0)} s`)
    const rows = rowCounts(db)

    const person = async (name: Probe["name"], from: typeof small): Promise<Person> => ({
      probe: name,
      session: from.session,
      channels: from.channels,
      workspaceId: from.me.workspaceId,
      password: await derivePasswordKey("correct horse battery staple", from.session.email, stack.base),
      apiKey: undefined,
    })

    const people = [await person("small", small), await person("large", large)]

    for (const p of people) {
      await p.session.json(Schema.Unknown, "POST", "/v1/webhooks", "onboarding", { url: `${ENV_FAKE()}/__webhook/scale-${p.probe}` })
    }

    people[1]!.apiKey = required(await people[1]!.session.json(Schema.Struct({ key: Schema.String }), "POST", "/v1/api-keys", "onboarding", { name: "Scale test" }), "API key").key

    const calls: Array<Call> = []
    const measure = createMeasure(calls)
    const now = Date.now()

    for (const p of people) await readPhase(stack, db, measure, p, now)
    console.log(`[${workspaces}] reads done (${calls.length} calls)`)

    for (const p of people) await writePhase(stack, measure, p)
    console.log(`[${workspaces}] writes done`)
    const storage = storageOf(db)

    const hourly = await scheduledRun(stack, db, ANALYTICS_CRON, prepareHourly(db))
    console.log(`[${workspaces}] hourly run done in ${((hourly.window.to - hourly.window.from) / 1000).toFixed(0)} s`)
    const daily = await scheduledRun(stack, db, MAINTENANCE_CRON, prepareDaily(stack, db))
    console.log(`[${workspaces}] daily run done in ${((daily.window.to - daily.window.from) / 1000).toFixed(0)} s`)

    const records = parseMeterLog(stack.log)
    const uses = usesOf(records, calls)
    const byRequest = queriesByRequest(records)

    const queueUses: Array<Use> = queueWindows.map((w) => ({
      endpoint: "queue: publish one copy",
      probe: w.probe,
      queries: records.filter((r) => r.u === "worker.queue" && r.t >= w.from && r.t <= w.to).flatMap((r) => (byRequest.get(r.r!) ?? []).map((q) => decodeQuery(q))),
    }))

    const cronRuns = [["cron hourly", hourly], ["cron daily", daily]] as const

    const cronUses: Array<Use> = []

    const cronReport = cronRuns.map(([name, run]) => {
      const inWindow = records.filter((r) => r.t >= run.window.from && r.t <= run.window.to + 500)
      const scheduled = inWindow.filter((r) => r.u === "worker.scheduled")
      const consumers = inWindow.filter((r) => r.u === "worker.queue")
      const ofRequests = (list: ReadonlyArray<MeterRecord>) => list.flatMap((r) => (byRequest.get(r.r!) ?? []).map((q) => decodeQuery(q)))
      const own = ofRequests(scheduled)
      const consumed = ofRequests(consumers)
      const all = inWindow.filter((r) => r.u === "d1").map((r) => decodeQuery(r))
      cronUses.push({ endpoint: name, probe: "cron", queries: own }, { endpoint: `${name} (queue)`, probe: "cron", queries: consumed })

      return {
        run: name,
        scheduledMs: Number(scheduled[0]?.ms),
        drainMs: run.window.to - run.window.from - 2_000,
        scheduledStatements: own.length,
        scheduledRowsRead: sum(own.map((q) => q.rr)),
        scheduledRowsWritten: sum(own.map((q) => q.rw)),
        queueMessagesSent: sent(inWindow),
        queueMessagesConsumed: sum(consumers.map((r) => Number(r.n))),
        queueStatements: consumed.length,
        allStatements: all.length,
        allRowsRead: sum(all.map((q) => q.rr)),
        allRowsWritten: sum(all.map((q) => q.rw)),
        backlogBefore: run.before,
        backlogAfter: run.after,
      }
    })

    const statements = statementsOf([...uses.map((u) => ({ endpoint: u.call.endpoint, probe: u.call.probe, queries: u.queries })), ...queueUses, ...cronUses])
    const plans = new Map([...statements.keys()].map((sql) => [sql, planOf(db, sql)]))
    const indexes = db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name").all().map((r) => r.name)
    const databaseBytes = db.query<{ n: number }, []>("SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()").get()!.n

    const background = [...Map.groupBy(uses.filter((u) => u.background.length > 0), (u) => `${u.call.probe}\u0000${u.call.endpoint}`).values()].map((list) => ({
      endpoint: list[0]!.call.endpoint,
      probe: list[0]!.call.probe,
      statements: median(list.map((u) => u.background.length)),
      rowsRead: median(list.map((u) => sum(u.background.map((q) => q.rr)))),
    }))

    const queueEndpoints = queueUses.map((u) => ({
      probe: u.probe, endpoint: u.endpoint, calls: 1, queries: u.queries.length, roundTrips: roundTrips(u.queries),
      rowsRead: sum(u.queries.map((q) => q.rr)), rowsWritten: sum(u.queries.map((q) => q.rw)), ms: 0, d1Ms: Math.round(sum(u.queries.map((q) => q.ms)) * 10) / 10,
    }))

    for (const failure of harness.failures) console.log(`failed request: ${failure.user} ${failure.what}`)
    db.close()

    return { workspaces, endpoints: [...endpointRows(uses), ...queueEndpoints], statements, plans, cron: cronReport, storage, indexes, rows, databaseBytes, background, failures: harness.failures.length }
  } finally {
    await stack.stop()
  }
}

/** The fake network's address beside a stack (run.ts, ports). */
export const fakeAddress = (shift: number) => `http://127.0.0.1:${7401 + shift}`

const ENV_FAKE = () => fakeAddress(PORT_SHIFT)

// ---------------------------------------------------------------- report

const main = async () => {
  const full = Number(Bun.argv[2] ?? 4000)
  const sizes = [Math.round(full / 10), full]
  const started = Date.now()
  const low = await measureAt(sizes[0]!)
  const high = await measureAt(sizes[1]!)
  const locate = sourceIndex()

  const statements = [...new Set([...low.statements.keys(), ...high.statements.keys()])].flatMap((sql) =>
    [...new Set([...(low.statements.get(sql)?.keys() ?? []), ...(high.statements.get(sql)?.keys() ?? [])])].map((probe) => {
      const at = low.statements.get(sql)?.get(probe)
      const to = high.statements.get(sql)?.get(probe)

      return {
        probe,
        source: locate(sql),
        rowsReadSmallSize: at?.rows ?? null,
        rowsReadLargeSize: to?.rows ?? null,
        growth: at && to ? Math.round((to.rows / Math.max(1, at.rows)) * 10) / 10 : null,
        rowsReturned: to?.returned ?? at!.returned,
        rowsWritten: to?.written ?? at!.written,
        calls: to?.calls ?? 0,
        totalRowsRead: to?.total ?? 0,
        maxMs: Math.round((to?.maxMs ?? at!.maxMs) * 10) / 10,
        endpoints: [...(to ?? at!).endpoints],
        plan: high.plans.get(sql) ?? low.plans.get(sql)!,
        sql,
      }
    }),
  ).sort((a, b) => (b.rowsReadLargeSize ?? 0) - (a.rowsReadLargeSize ?? 0))

  const grows = (s: (typeof statements)[number]) => (s.growth ?? 0) >= 2 && (s.rowsReadLargeSize ?? 0) - (s.rowsReadSmallSize ?? 0) >= 50
  const growing = statements.filter(grows)
  const heavy = statements.filter((s) => !grows(s) && s.probe === "large" && ((s.rowsReadLargeSize ?? 0) > 1_000 || ((s.rowsReadLargeSize ?? 0) > 100 && s.rowsReadLargeSize! > 10 * Math.max(1, s.rowsReturned))))
  const used = new Set([...high.plans.values()].flatMap((plan) => plan.flatMap((line) => /USING (?:COVERING )?INDEX (\S+)/.exec(line)?.[1] ?? [])))

  const report = {
    commit: commit(),
    date: new Date().toISOString().slice(0, 10),
    sizes,
    minutes: Math.round((Date.now() - started) / 60_000),
    mix: {
      otherWorkspaces: "skewed posts over 90 days: 1% 900, 10% 270, the rest 60 (about 1 a day on average), plus 2 or 3 scheduled posts on all 3 accounts (6 or 9 copies); past posts go to 1 to 3 accounts; copies 93% published, 4% cancelled, 3% failed (and unconfirmed for some of the last day); one attempt per sent copy; variants 20%, media 30% of posts (30 assets and 5 orphans per workspace), short links 10%, review links 2%, series 5%, metrics at 1h, 6h, 1d, 3d, 7d, 30d, followers daily; feeds 10% (2 each), webhooks 5% with a week of deliveries; API keys 10%; active Starter subscription each",
      agents: `10% of workspaces use one of ${SHARED_CLIENTS} shared OAuth clients with ${AGENT_TOKENS_EACH} access and ${AGENT_TOKENS_EACH} refresh tokens each; the small probe has 10 of each on a shared client`,
      smallProbe: "3 accounts, 10 posts (7 past on 2 accounts, 3 scheduled)",
      largeProbe: `6 accounts, 5,000 posts over a year (200 scheduled), 15,000 copies, 2,000 media, ${LARGE_TOKENS_EACH} access and ${LARGE_TOKENS_EACH} refresh tokens (expired) on its own client`,
      rows: { [sizes[0]!]: low.rows, [sizes[1]!]: high.rows },
    },
    databaseBytes: { [sizes[0]!]: low.databaseBytes, [sizes[1]!]: high.databaseBytes },
    failedRequests: low.failures + high.failures,
    growing,
    heavy,
    statements,
    endpoints: high.endpoints.map((e) => {
      const at = low.endpoints.find((o) => o.probe === e.probe && o.endpoint === e.endpoint)

      return { ...e, rowsReadSmallSize: at?.rowsRead ?? null, msSmallSize: at?.ms ?? null }
    }),
    background: high.background,
    cron: { [sizes[0]!]: low.cron, [sizes[1]!]: high.cron },
    storage: high.storage,
    unusedIndexes: high.indexes.filter((name) => !used.has(name)),
  }

  mkdirSync(resultsDir, { recursive: true })
  const path = join(resultsDir, `${report.date}-scale.json`)
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)

  const short = (s: (typeof statements)[number]) => ({ probe: s.probe, small: s.rowsReadSmallSize, large: s.rowsReadLargeSize, growth: s.growth, returned: s.rowsReturned, source: s.source, sql: s.sql.slice(0, 80) })
  console.log("\nStatements whose rows read grow with other workspaces")
  console.table(growing.map(short))
  console.log("\nHeavy for the large account, not growing")
  console.table(heavy.map(short))
  console.log("\nEndpoints (large size)")
  console.table(report.endpoints)
  console.log("\nScheduled runs")
  console.log(JSON.stringify(report.cron, null, 2))
  console.log("\nStorage at the large size")
  console.table(high.storage)
  console.log(`\nIndexes no measured statement used: ${report.unusedIndexes.join(", ")}`)
  console.log(`failed requests: ${report.failedRequests}; wrote ${path} after ${report.minutes} min`)
}

if (import.meta.main) await main()
