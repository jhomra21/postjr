/**
 * The real publisher under many orders of sweeps, deliveries, duplicate deliveries, lost answers and clock jumps, while the real
 * edits and reschedules of its posts read, wait and commit between them.
 * The test chooses what happens next, including what the fake network does with each call it holds. Every assertion reads the
 * database or that network.
 *
 *   bunx tear test tear/publisher.tear.ts --runs 1000
 *   bunx tear test tear/publisher.tear.ts --replay TOKEN --twice
 */
import type { PublicationState } from "../../packages/domain/src/publication.ts"
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt"
import { stat } from "node:fs/promises"
import { fakeNetwork, type Outcome } from "./network.ts"
import { type Commit, openPublisher, postOf, POSTS, type Publisher, type Save } from "./worker.ts"

type Act =
  | { readonly op: "sweep" }
  | { readonly op: "deliver"; readonly message: number }
  | { readonly op: "redeliver"; readonly message: number }
  | { readonly op: "network"; readonly call: number; readonly outcome: Outcome }
  | { readonly op: "land"; readonly post: string }
  /** The Worker is evicted with calls still in flight. */
  | { readonly op: "evict" }
  /** A queued message never arrives. */
  | { readonly op: "lose"; readonly message: number }
  /** Someone edits or reschedules a post: it reads the post now, and commits in a later step. */
  | { readonly op: "save"; readonly save: Save }
  | { readonly op: "commit"; readonly save: number; readonly how: Commit }
  | { readonly op: "disconnect" }
  /** Faults stop: from here everything has to finish. */
  | { readonly op: "heal" }
  | { readonly op: "advance"; readonly ms: number }

interface App extends Publisher {
  readonly network: ReturnType<typeof fakeNetwork>
  readonly restore: () => void
  /** Once faults have stopped: when the clock first moved after that, and whether a sweep has run since it last moved. */
  drain: { since: number | undefined; swept: boolean } | undefined
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

/** The most steps of faults. */
const FAULT_STEPS = 36

/** How long the publisher gets once faults stop: every publication has to have ended: two of the six hours between looks at an unconfirmed copy. */
const SETTLES_WITHIN_MS = 12 * HOUR

const TERMINAL: ReadonlySet<PublicationState> = new Set(["published", "failed", "cancelled"])

// tear owns every timer here, so waiting on real work (the credentials' decryption) yields through a real turn of the event loop.
const turn = () => stat(import.meta.path)

const publisherHost = host<App, Act>({
  clock: "virtual",
  async open() {
    const publisher = await openPublisher()
    const network = fakeNetwork(publisher.sending)
    const { fetch } = globalThis
    const { error } = console
    const { random } = Math
    // Effect draws Math.random() once per process to hash long-lived objects, so only the first trial in a process takes that
    // draw, and it shifts every later ulid() of that trial away from its replay. It otherwise only jitters retries: hold it.
    Math.random = () => 0.5
    globalThis.fetch = Object.assign(network.fetch, { preconnect: fetch.preconnect })
    // The publisher logs a message it could not handle and retries it; here that is a defect to see, not to retry past.
    console.error = (...args) => {
      if (!publisher.evicted()) publisher.errors.push(args.map(String).join(" "))
    }

    return {
      ...publisher,
      drain: undefined,
      network,
      restore: () => {
        globalThis.fetch = fetch
        console.error = error
        Math.random = random
      },
    }
  },
  act(app, action, ctx) {
    if (action.op === "heal") app.drain ??= { since: undefined, swept: false }

    if (app.drain && action.op === "sweep") app.drain.swept = true

    if (app.drain && action.op === "advance") {
      app.drain.swept = false

      // A fault's jump can be drawn in the same step as "heal": the publisher's time starts at the drain's own first hour.
      if (action.ms === HOUR) app.drain.since ??= Date.now()
    }

    switch (action.op) {
      case "sweep":
        app.sweep()
        break
      case "deliver":
        app.deliver(action.message)
        break
      case "redeliver":
        app.redeliver(action.message)
        break
      case "network":
        app.network.answer(action.call, action.outcome)
        break
      case "land":
        app.network.land({ id: action.post })
        break
      case "evict":
        app.evict()
        break
      case "lose":
        app.lose(action.message)
        break
      case "save":
        app.save(action.save)
        break
      case "commit":
        app.commit(action.save, action.how)
        break
      case "disconnect":
        app.disconnect()
        break
      case "advance":
        // Time cannot pass the point by which a late post shows. Landing after the move also covers a post taken in during this step.
        return ctx.clock!.advanceMs(action.ms).then(() => app.network.land({ until: Date.now() }))
    }
  },
  /** Quiet once every started piece of work has finished, is waiting for the network, or is a save waiting to commit. */
  async settle(app) {
    for (let turns = 0; app.jobs.size > app.network.open().length + app.held().length; turns++) {
      if (turns > 20_000) throw new Error(`the publisher never went quiet: ${app.jobs.size} jobs, ${app.network.open().length} calls`)
      await turn()
    }
  },
  observe: (app) => ({ publications: app.publications(), queued: app.queued.map((m) => m.body.kind), posts: [...app.network.posts], held: app.held() }),
  close: (app) => app.restore(),
})

export default test<{ readonly publisher: Act }, undefined, { publisher: typeof publisherHost }>({
  id: "publisher",
  description: "scheduled posts survive overlapping sweeps, duplicate messages and lost answers",
  // The faults, then enough one-action steps to move SETTLES_WITHIN_MS an hour at a time.
  maxSteps: FAULT_STEPS + 60,
  concurrency: 2,
  hosts: { publisher: publisherHost },

  choices(w) {
    const app = w.apps.publisher
    const visible = app.queued.filter((message) => message.visibleAt <= Date.now())
    const calls = app.network.open()
    const late = app.network.pending()

    if (!app.drain && w.step >= FAULT_STEPS) return [choice<{ readonly publisher: Act }>({ publisher: { op: "heal" } })]

    if (app.drain) {
      const done = app.publications().every((p) => TERMINAL.has(p.state)) && app.queued.length === 0 && app.jobs.size === 0

      if (done) return []

      // No more faults, one step at a time: answer, show late posts, deliver, sweep, then let time pass.
      const next: Act = app.held()[0] !== undefined
        ? { op: "commit", save: app.held()[0]!, how: "land" }
        : calls[0]
        ? { op: "network", call: calls[0].id, outcome: "answer" }
        : late[0]
          ? { op: "land", post: late[0] }
          : visible[0]
            ? { op: "deliver", message: visible[0].id }
            : !app.drain.swept
              ? { op: "sweep" }
              : { op: "advance", ms: HOUR }

      return [choice({ publisher: next })]
    }

    const out: Array<Choice<{ readonly publisher: Act }>> = []
    const offer = (action: Act, weight: number) => out.push(choice({ publisher: action }, weight))

    for (const call of calls) {
      offer({ op: "network", call: call.id, outcome: "answer" }, 8)
      offer({ op: "network", call: call.id, outcome: "drop" }, 2)

      if (call.method !== "POST") continue
      offer({ op: "network", call: call.id, outcome: "lose" }, 4)
      offer({ op: "network", call: call.id, outcome: "late" }, 2)
    }

    offer({ op: "sweep" }, 6)
    offer({ op: "heal" }, 1)

    if (app.running() > 0) offer({ op: "evict" }, 2)

    for (const message of visible) offer({ op: "deliver", message: message.id }, 8)

    // Before its delay has passed: the publisher promises that a look or check arriving early changes nothing.
    for (const message of app.queued) if (message.visibleAt > Date.now()) offer({ op: "deliver", message: message.id }, 2)

    for (const message of app.queued) offer({ op: "lose", message: message.id }, 1)

    for (const message of app.delivered.slice(-3)) offer({ op: "redeliver", message: message.id }, 2)

    for (const post of late) offer({ op: "land", post }, 4)

    for (const save of app.held()) {
      offer({ op: "commit", save, how: "land" }, 6)
      offer({ op: "commit", save, how: "cut" }, 1)
    }

    if (app.held().length > 0) offer({ op: "disconnect" }, 1)

    // Only while a copy is open: scheduling a post that went out, or failed and may be live, sends it again because the person asked.
    for (const post of POSTS) {
      if (!app.publications().some((p) => p.post_id === post && !TERMINAL.has(p.state))) continue
      offer({ op: "save", save: { post, kind: "edit" } }, 3)

      for (const dueInMs of [0, 3 * MINUTE, 8 * HOUR]) offer({ op: "save", save: { post, kind: "reschedule", dueInMs } }, 1)
    }

    // Past a provider timeout, a channel lease, a publication lease or settle wait, a look's interval, and the patience.
    offer({ op: "advance", ms: 5 * SECOND }, 2)
    offer({ op: "advance", ms: 2 * MINUTE + SECOND }, 2)
    offer({ op: "advance", ms: 6 * MINUTE }, 4)
    offer({ op: "advance", ms: 7 * HOUR }, 2)
    offer({ op: "advance", ms: 49 * HOUR }, 1)

    return out
  },

  check(w) {
    const app = w.apps.publisher
    // A clock jump can pass a message's time budget; the queue retrying it is what production does.
    expect(app.errors.filter((error) => !error.includes("TimeoutError")), "no-defects").toEqual([])

    // A save that wins leaves one waiting copy with its text and time, a save that loses says so, and only what was accepted last is sent.
    expect(app.wrong, "the-last-accepted-save-is-sent").toEqual([])

    const publications = app.publications()

    // One network post for each copy, and none for a copy a save replaced while it waited (cancelled with no error code). A post has a
    // second copy that counts only when the person schedules one that was published, or that failed saying it may be live.
    for (const id of POSTS) {
      const live = app.network.posts.filter((post) => postOf(post.text) === id)
      const copies = publications.filter((p) => p.post_id === id && (p.state !== "cancelled" || p.error_code !== null))
      assert(live.length <= Math.max(1, copies.length), "never-posted-twice", `${id} has ${live.length} live posts on the network for ${copies.length} copies`)
    }

    for (const p of publications.filter((p) => p.state === "published")) {
      const live = app.network.posts.filter((post) => postOf(post.text) === p.post_id)
      assert(
        live.some((post) => post.id === p.external_id),
        "published-is-on-the-network",
        `${p.id} is published as ${p.external_id}; the network has ${live.map((post) => post.id).join(", ") || "nothing"}`,
      )
    }

    // Judged once the publisher has had the time, then a sweep, and has nothing left to do at this moment.
    const idle = app.jobs.size === 0 && app.queued.every((message) => message.visibleAt > Date.now())

    if (app.drain?.since !== undefined && app.drain.swept && idle && Date.now() - app.drain.since >= SETTLES_WITHIN_MS) {
      // Without its account an unconfirmed copy cannot be looked at: it waits for the owner until its patience ends.
      const open = publications.filter((p) => !TERMINAL.has(p.state) && (p.state !== "unconfirmed" || app.connected())).map((p) => `${p.id} is ${p.state}`)
      expect(open, "every-publication-ends").toEqual([])
    }
  },
})
