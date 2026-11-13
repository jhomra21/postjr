/**
 * CPU profiles of the PostJr Worker in workerd, cold and warm.
 *
 *   bun e2e/profile/profile.ts prep [n]                     one-time state: account, channel, n claimed posts per kind
 *   bun e2e/profile/profile.ts run <label> <A-H> [cold] [warm]   A text and C image queue messages, B list posts, D create a post over REST, E over MCP, F over MCP after an unprofiled initialize, G MCP tools/list, H MCP list_publications
 *   bun e2e/profile/profile.ts report <label>               tables from the saved profiles
 *
 * `wrangler dev` runs the Worker (alchemy dev gives no inspector option, see
 * docs/effect-on-workers.md). Every cold sample is a fresh workerd; the
 * profile is taken over the Chrome DevTools protocol from workerd's inspector.
 * Needs wrangler 4.157.0 in e2e/.state-profile/tools and ports 4411, 8890, 9339.
 */
import { Database } from "bun:sqlite"
import { Schema } from "effect"
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { ApiKey, Channel, Media, Post } from "../../packages/domain/src/api.ts"
import { derivePasswordKey } from "../../packages/domain/src/password.ts"
import { killProcessTree } from "../process-tree.ts"

const here = import.meta.dirname
const state = resolve(here, "../.state-profile")
const persist = join(state, "persist")
const snapshot = join(state, "persist-prepared")
const wrangler = join(state, "tools/node_modules/.bin", process.platform === "win32" ? "wrangler.exe" : "wrangler")

/**
 * PROFILE_SPLIT=1 runs WorkspaceEvents in a Worker of its own (events/), so the
 * Durable Object gets its own isolate as in production and the main Worker's
 * profile holds only the caller's side of each call.
 */
const split = process.env.PROFILE_SPLIT === "1"
const ORIGIN = "http://localhost:8890"
const FAKE = "http://127.0.0.1:4411"
const ACCOUNT = { email: "profile@example.com", name: "Profile", password: "correct horse battery staple" }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A queue message prep() claimed for the publisher, as /__send takes it. */
const Message = Schema.Struct({ kind: Schema.Literal("publish"), channelId: Schema.String, publicationId: Schema.String, claimToken: Schema.String })

const Plan = Schema.Struct({
  cookie: Schema.String,
  /** For the MCP scenarios (E-H), which call /mcp with an API key. */
  apiKey: Schema.String,
  A: Schema.Array(Message),
  C: Schema.Array(Message),
})

type Plan = typeof Plan.Type

const planFile = join(state, "plan.json")
const readPlan = () => Schema.decodeSync(Schema.fromJsonString(Plan))(readFileSync(planFile, "utf8"))

/** Reads a JSON body through its schema. */
const json = <S extends Schema.ConstraintDecoder<unknown>>(schema: S) => async (response: Response): Promise<S["Type"]> => Schema.decodeUnknownSync(schema)(await response.json())

// ------------------------------------------------------------------ processes

/**
 * The master key is random per state directory, like e2e/start-worker.ts, and
 * reaches each Worker through wrangler's gitignored .dev.vars. It must stay the
 * same between `prep` and later runs, because prep stores encrypted credentials.
 */
const writeDevVars = () => {
  mkdirSync(state, { recursive: true })
  const keyFile = join(state, ".master-key")

  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("base64"))
  const vars = `J_POST_MASTER_KEY=${readFileSync(keyFile, "utf8").trim()}\n`

  for (const dir of [here, join(here, "startup"), join(here, "events")]) writeFileSync(join(dir, ".dev.vars"), vars)
}

const spawnLogged = (name: string, cmd: Array<string>, env: Record<string, string>, cwd = here) => {
  const log = Bun.file(join(state, `${name}.log`))

  return Bun.spawn({ cmd, cwd, env: { ...process.env, ...env, WRANGLER_SEND_METRICS: "false" }, stdout: log, stderr: log })
}

/** The harness has to wait for the process to listen; there is no event to wait on. */
const until = async <T>(what: string, probe: () => Promise<T | undefined | false> | T | undefined | false, timeoutMs = 60_000) => {
  const end = Date.now() + timeoutMs
  let last: unknown

  for (;;) {
    const value = await Promise.resolve(probe()).catch((e) => ((last = e), undefined))

    if (value) return value

    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`, { cause: last })
    await sleep(100)
  }
}

const startFake = async () => {
  const fake = spawnLogged("fake", ["bun", join(here, "../fake-provider.ts")], { FAKE_PROVIDER_PORT: "4411", RECEIPTS_FILE: join(state, "receipts.jsonl") })
  await until("fake network", async () => (await fetch(`${FAKE}/health`)).ok)

  return fake
}

const startWorker = async () => {
  writeDevVars()

  const proc = spawnLogged("wrangler", [
    wrangler, "dev", "-c", "producer/wrangler.jsonc", "-c", split ? "wrangler.split.jsonc" : "wrangler.jsonc", ...(split ? ["-c", "events/wrangler.jsonc"] : []),
    "--port", "8890", "--ip", "127.0.0.1", "--inspector-port", "9339", "--persist-to", persist,
  ], {})

  // The front door answers /__ping itself, so waiting does not invoke the main Worker.
  await until("wrangler", async () => (await fetch(`${ORIGIN}/__ping`)).ok)

  return proc
}

/** workerd serves every Worker as a target on a random inspector port; wrangler's own proxy shows only the front door. */
const workerdPorts = () => {
  if (process.platform !== "win32") {
    // lsof exits 1 when nothing listens yet.
    const out = (() => { try { return execFileSync("lsof", ["-nP", "-a", "-c", "workerd", "-iTCP", "-sTCP:LISTEN", "-Fn"], { encoding: "utf8" }) } catch { return "" } })()

    return [...new Set(out.split("\n").filter((l) => l.startsWith("n")).map((l) => l.slice(l.lastIndexOf(":") + 1)))]
  }

  const script = `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'workerd.exe' -and $_.ExecutablePath -like '*.state-profile*' } | ForEach-Object { Get-NetTCPConnection -State Listen -OwningProcess $_.ProcessId -ErrorAction SilentlyContinue } | ForEach-Object { $_.LocalPort }`

  return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).split(/\s+/).filter(Boolean)
}

const inspectorTarget = async () => {
  return until("workerd inspector", async () => {
    const ports = workerdPorts()

    for (const port of ports) {
      // Most listening ports are sockets of the Workers themselves, not the inspector.
      const targets = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(2000) })
        .then(json(Schema.Array(Schema.Struct({ id: Schema.String, webSocketDebuggerUrl: Schema.String }))))
        .catch(() => [])

      const main = targets.find((t) => t.id === "core:user:postjr-profile")

      if (main) return main.webSocketDebuggerUrl
    }
  })
}

// ------------------------------------------------------------------ DevTools protocol

interface Cdp {
  send(method: string, params?: Readonly<Record<string, number>>): Promise<any>
  close(): void
}

/** workerd closes the first inspector connection right after the handshake; the next one stays. */
const open = async (url: string) => {
  for (let attempt = 0; attempt < 10; attempt++) {
    const ws = new WebSocket(url)
    let closed = false
    ws.onclose = () => (closed = true)
    await new Promise<void>((ok, fail) => {
      ws.onopen = () => ok()
      ws.onerror = () => fail(new Error("inspector connection failed"))
    })
    await sleep(300)

    if (!closed) return ws
    await sleep(1000)
  }

  throw new Error("The inspector kept closing the connection")
}

const connect = async (url: string): Promise<Cdp> => {
  const ws = await open(url)
  const pending = new Map<number, (message: any) => void>()
  let id = 0
  ws.onmessage = (event) => {
    const message = JSON.parse(String(event.data))
    pending.get(message.id)?.(message)
  }

  return {
    send: (method, params = {}) =>
      new Promise((ok, fail) => {
        const mine = ++id
        pending.set(mine, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result)))
        ws.send(JSON.stringify({ id: mine, method, params }))
      }),
    close: () => ws.close(),
  }
}

// ------------------------------------------------------------------ prep

const api = async (path: string, init: RequestInit & { cookie?: string } = {}) => {
  const { cookie, ...rest } = init
  const headers = new Headers(rest.headers)
  headers.set("origin", ORIGIN)

  if (cookie) headers.set("cookie", cookie)
  const response = await fetch(`${ORIGIN}${path}`, { ...rest, headers })

  if (!response.ok) throw new Error(`${path} ${response.status} ${await response.text()}`)

  return response
}

const d1File = () => {
  const dir = join(persist, "v3/d1/miniflare-D1DatabaseObject")
  const file = readdirSync(dir).find((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite")

  if (!file) throw new Error("No D1 file")

  return join(dir, file)
}

const prep = async (n: number) => {
  rmSync(state + "/persist", { recursive: true, force: true })
  mkdirSync(state, { recursive: true })
  execFileSync(wrangler, ["d1", "migrations", "apply", "DB", "--local", "--persist-to", persist, "-c", "wrangler.jsonc"], { cwd: here, stdio: "ignore", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } })
  const fake = await startFake()
  const worker = await startWorker()

  try {
    const password = await derivePasswordKey(ACCOUNT.password, ACCOUNT.email, ORIGIN)
    const signUp = await api("/api/auth/sign-up/email", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...ACCOUNT, password }) })
    const cookie = signUp.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ")
    const channel = await api("/v1/channels/fake", { method: "POST", cookie, headers: { "content-type": "application/json" }, body: JSON.stringify({ handle: "profile" }) }).then(json(Channel))
    const png = readFileSync(join(here, "../fixtures/landscape.png"))
    const media = await api("/v1/media", { method: "POST", cookie, headers: { "content-type": "image/png" }, body: png }).then(json(Media))

    const messages = async (kind: "A" | "C") => {
      const out: Array<typeof Message.Type> = []

      for (let i = 0; i < n; i++) {
        const body = JSON.stringify({ body: `Profile post ${kind} ${i}`, media: kind === "C" ? [{ assetId: media.id, alt: "A landscape test image" }] : [] })
        const post = await api("/v1/posts", { method: "POST", cookie, headers: { "content-type": "application/json" }, body }).then(json(Post))
        const dueAt = Date.now() + 2 * 60 * 60_000
        const scheduled = await api(`/v1/posts/${post.id}/schedule`, { method: "POST", cookie, headers: { "content-type": "application/json" }, body: JSON.stringify({ channelIds: [channel.id], dueAt }) }).then(json(Post))
        out.push({ kind: "publish", channelId: channel.id, publicationId: scheduled.publications[0]!.id, claimToken: `profile-${kind}-${i}` })
      }

      return out
    }

    const { key: apiKey } = await api("/v1/api-keys", { method: "POST", cookie, headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "profile" }) }).then(json(Schema.Struct({ ...ApiKey.fields, key: Schema.String })))
    const plan: Plan = { cookie, apiKey, A: await messages("A"), C: await messages("C") }
    writeFileSync(planFile, JSON.stringify(plan))
  } finally {
    killProcessTree(worker.pid)
    killProcessTree(fake.pid)
  }

  // Claim what the cron would claim, so a queue message is the first thing the main Worker sees.
  const db = new Database(d1File())
  const claim = db.prepare("UPDATE publication SET state = 'claimed', claim_token = ?2, lease_until = ?3 WHERE id = ?1 AND state = 'scheduled'")
  const plan = readPlan()

  for (const m of [...plan.A, ...plan.C]) claim.run(m.publicationId, m.claimToken, Date.now() + 6 * 60 * 60_000)
  db.close()
  rmSync(snapshot, { recursive: true, force: true })
  cpSync(persist, snapshot, { recursive: true })
  console.log(`prepared ${n} claimed publications per kind`)
}

// ------------------------------------------------------------------ run

const mainBundle = () => {
  const root = join(here, ".wrangler/tmp")
  const files = readdirSync(root, { recursive: true, withFileTypes: false }).map(String).filter((f) => /dev-[^\\/]+[\\/]index\.js$/.test(f)).map((f) => join(root, f))

  return files.sort((a, b) => statSync(b).size - statSync(a).size)[0]!
}

const Scenario = Schema.Literals(["A", "B", "C", "D", "E", "F", "G", "H"])

type Scenario = typeof Scenario.Type

/** Scenarios that are requests, not queue messages: B lists posts, D creates one over REST, E creates one over MCP, F does too after an initialize, G lists the MCP tools, H lists publications over MCP. */
const REQUESTS = new Set(["B", "D", "E", "F", "G", "H"])

/** One MCP request, as an agent sends it (the stateless handler needs no initialize first). */
const mcp = async (apiKey: string, method: string, params: Readonly<Record<string, string | Readonly<Record<string, string>>>>) => {
  const response = await api("/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  })

  const text = await response.text()

  if (!text.includes('"result"') || text.includes('"isError":true')) throw new Error(`MCP ${method} failed: ${text}`)
}

const run = async (label: string, scenario: Scenario, cold: number, warm: number) => {
  const out = join(state, "results", label)
  mkdirSync(out, { recursive: true })
  rmSync(join(here, ".wrangler/tmp"), { recursive: true, force: true }) // so mainBundle finds this run's build only
  // Every run starts from the prepared database, so claimed messages are never used up.
  rmSync(persist, { recursive: true, force: true })
  cpSync(snapshot, persist, { recursive: true })
  const plan = readPlan()
  const queue = scenario === "A" || scenario === "C" ? plan[scenario] : []
  const fake = await startFake()
  let used = 0

  try {
    for (let c = 0; c < cold; c++) {
      const worker = await startWorker()

      try {
        const cdp = await connect(await inspectorTarget())
        await cdp.send("Profiler.enable")
        await cdp.send("Profiler.setSamplingInterval", { interval: 100 })

        if (c === 0) copyFileSync(mainBundle(), join(out, "bundle.js"))

        // Production's order after a deploy: the client initializes, then calls; only the call is profiled.
        if (scenario === "F") await mcp(plan.apiKey, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "profile", version: "1" } })

        for (let k = 0; k <= warm; k++) {
          const message = queue[used]

          if (!REQUESTS.has(scenario) && !message) throw new Error("Out of prepared messages; run prep with a larger n")

          if (!REQUESTS.has(scenario)) used++
          await cdp.send("Profiler.start")

          if (scenario === "B") {
            await api("/v1/posts?limit=20", { cookie: plan.cookie })
          } else if (scenario === "D") {
            await api("/v1/posts", { method: "POST", cookie: plan.cookie, headers: { "content-type": "application/json" }, body: JSON.stringify({ body: `Profile post D ${c} ${k}` }) })
          } else if (scenario === "E" || scenario === "F") {
            await mcp(plan.apiKey, "tools/call", { name: "create_post", arguments: { body: `Profile post E ${c} ${k}` } })
          } else if (scenario === "G") {
            await mcp(plan.apiKey, "tools/list", {})
          } else if (scenario === "H") {
            await mcp(plan.apiKey, "tools/call", { name: "list_publications", arguments: { state: "published" } })
          } else {
            await api("/__send", { method: "POST", body: JSON.stringify(message) })
            const db = new Database(d1File(), { readonly: true })
            await until("publication", () => db.query<{ state: string }, [string]>("SELECT state FROM publication WHERE id = ?1").get(message!.publicationId)?.state === "published", 30_000).finally(() => db.close())
          }

          await sleep(400) // acks and the live-update announcement finish after the row changes
          const { profile } = await cdp.send("Profiler.stop")
          writeFileSync(join(out, `${scenario}-${k === 0 ? "cold" : "warm"}-r${c}-${k}.cpuprofile`), JSON.stringify(profile))
        }

        cdp.close()
      } finally {
        killProcessTree(worker.pid)
        await sleep(1500)
      }
    }
  } finally {
    killProcessTree(fake.pid)
  }
}

// ------------------------------------------------------------------ startup

/** Module evaluation time of the real Worker in a fresh workerd, from startup/harness.ts. */
const startup = async (n: number) => {
  const times: Array<number> = []
  writeDevVars()

  for (let i = 0; i < n; i++) {
    const worker = spawnLogged("wrangler", [wrangler, "dev", "-c", "startup/wrangler.jsonc", "--port", "8890", "--ip", "127.0.0.1", "--persist-to", join(state, "persist-startup")], {})

    try {
      const body = await until("harness", async () => {
        const response = await fetch(ORIGIN)

        return response.ok && (await json(Schema.Struct({ evaluationMs: Schema.Finite }))(response))
      })

      times.push(body.evaluationMs)
    } finally {
      killProcessTree(worker.pid)
      await sleep(1500)
    }
  }

  console.log(`startup ms: ${times.map((t) => t.toFixed(0)).join(", ")}; median ${median(times).toFixed(0)}`)
}

// ------------------------------------------------------------------ report

interface Node {
  id: number
  callFrame: { functionName: string; url: string; lineNumber: number }
}

const regions = (bundle: string) => {
  const found: Array<[number, string]> = []
  readFileSync(bundle, "utf8").split("\n").forEach((line, i) => {
    const m = line.match(/^\/\/ (\S.*\.(?:[cm]?[jt]sx?|json))$/)

    if (m) found.push([i, m[1]!])
  })

  return (line: number) => {
    let lo = 0, hi = found.length - 1, best = ""

    while (lo <= hi) {
      const mid = (lo + hi) >> 1

      if (found[mid]![0] <= line) { best = found[mid]![1]; lo = mid + 1 } else hi = mid - 1
    }

    return best
  }
}

const sourceGroup = (file: string) => {
  if (/(^|\/)(apps|packages)\/(?!.*node_modules)/.test(file) || /^\.\.\/\.\.\/(apps|packages)\//.test(file)) return "our code"

  if (/effect\/dist\/(Schema|internal\/schema)/.test(file)) return "schema"

  if (/\/effect\/|@effect\//.test(file)) return "effect internals"

  if (/better-auth|better-call|@better-fetch|kysely|@noble|jose|nanostores|rou3/.test(file)) return "better-auth"

  return "other"
}

const TICK_US = 600

interface Sample { total: number; byFn: Map<string, number>; byGroup: Map<string, number> }

const analyse = (profile: { nodes: Array<Node>; samples: Array<number>; timeDeltas: Array<number> }, whereIs: (line: number) => string): Sample => {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]))
  const byFn = new Map<string, number>()
  const byGroup = new Map<string, number>()
  let total = 0
  profile.samples.forEach((id, i) => {
    const cf = nodes.get(id)!.callFrame

    if (cf.functionName === "(idle)" || cf.functionName === "(root)") return
    // The sampler stops while the isolate waits, so the sample after a wait carries the whole wait.
    // A sample counts for at most one tick: the sampler fires about every 0.55 ms on Windows.
    const ms = Math.min(profile.timeDeltas[i] ?? 0, TICK_US) / 1000
    let file = "", group: string

    if (cf.url === "" || cf.functionName === "(program)" || cf.functionName === "(garbage collector)") group = cf.functionName === "(program)" || cf.functionName === "(garbage collector)" ? "runtime (program, gc)" : "Web APIs and native"
    else if (/^(cloudflare-internal|cloudflare|workerd):/.test(cf.url)) group = "Web APIs and native"
    else if (cf.url.endsWith("index.js")) { file = whereIs(cf.lineNumber); group = sourceGroup(file) }
    else group = "other"
    const short = file.replace(/^.*node_modules\/(?:\.bun\/[^/]+\/node_modules\/)?/, "")
    const key = `${cf.functionName || "(anonymous)"}  ${short || cf.url || "native"}`
    byFn.set(key, (byFn.get(key) ?? 0) + ms)
    byGroup.set(group, (byGroup.get(group) ?? 0) + ms)
    total += ms
  })

  return { total, byFn, byGroup }
}

const median = (xs: Array<number>) => {
  const s = [...xs].sort((a, b) => a - b)

  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2
}

const f = (x: number) => x.toFixed(2)

const report = (label: string) => {
  const dir = join(state, "results", label)
  const whereIs = regions(join(dir, "bundle.js"))
  const files = readdirSync(dir).filter((x) => x.endsWith(".cpuprofile"))
  const lines: Array<string> = []

  for (const scenario of ["A", "B", "C", "D", "E", "F", "G", "H"]) for (const phase of ["cold", "warm"]) {
    const samples = files.filter((x) => x.startsWith(`${scenario}-${phase}-`)).map((x) => analyse(JSON.parse(readFileSync(join(dir, x), "utf8")), whereIs))

    if (samples.length === 0) continue
    const totals = samples.map((s) => s.total)
    lines.push(`### ${scenario} ${phase}: n=${samples.length}, median ${f(median(totals))} ms, range ${f(Math.min(...totals))}-${f(Math.max(...totals))} ms`, "")

    const mean = (pick: (s: Sample) => Map<string, number>) => {
      const sum = new Map<string, number>()

      for (const s of samples) for (const [k, v] of pick(s)) sum.set(k, (sum.get(k) ?? 0) + v / samples.length)

      return [...sum].sort((a, b) => b[1] - a[1])
    }

    lines.push("| Source | mean ms |", "| --- | ---: |", ...mean((s) => s.byGroup).map(([k, v]) => `| ${k} | ${f(v)} |`), "")
    lines.push("| Top self time | mean ms |", "| --- | ---: |", ...mean((s) => s.byFn).slice(0, 15).map(([k, v]) => `| \`${k}\` | ${f(v)} |`), "")
  }

  writeFileSync(join(dir, "report.md"), lines.join("\n"))
  console.log(lines.join("\n"))
}

const [command, ...args] = process.argv.slice(2)

if (command === "prep") await prep(Number(args[0] ?? 24))
else if (command === "run") await run(args[0]!, Schema.decodeUnknownSync(Scenario)(args[1]), Number(args[2] ?? 5), Number(args[3] ?? 3))
else if (command === "startup") await startup(Number(args[0] ?? 5))
else if (command === "report") report(args[0]!)
else console.log("Usage: profile.ts prep [n] | run <label> <A-H> [cold] [warm] | startup [n] | report <label>")

process.exit(0)
