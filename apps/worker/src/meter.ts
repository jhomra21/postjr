/**
 * Local cost meter (docs/research/cost-model.md). With FAKE_METER=1, which only `alchemy dev` on a non-prod stage
 * accepts (infra/alchemy/alchemy.run.ts), the bindings, the Worker's entry points and the Durable Object's handlers
 * write one `[meter] {json}` line per billable unit to stdout, and e2e/cost reads the dev log afterwards. With it
 * unset, every function here returns what it was given and nothing is logged.
 *
 * Nothing is shared between isolates and nothing is written to D1, so the meter adds no units of its own.
 */
import { env as bindings } from "cloudflare:workers"
import type { Env } from "./env.ts"
import type { Message } from "./publisher/messages.ts"

export const metering = bindings.FAKE_METER === "1"

type Fields = Readonly<Record<string, string | number | boolean | ReadonlyArray<number> | undefined>>

/** What the running code is inside: a Worker invocation (its number), or a Durable Object handler. */
interface Scope {
  readonly rid?: string
  readonly handler?: true
}

/** `nodejs_als` is switched on for the metered Worker only, so this import is not made without the meter. */
const scopes = metering ? new (await import("node:async_hooks")).AsyncLocalStorage<Scope>() : undefined

/** Request numbers are unique across isolates: each isolate prefixes its own, drawn on first use because random values are not allowed in global scope. */
let isolate: string | undefined
let requests = 0

const emit = (fields: Fields) => console.log(`[meter] ${JSON.stringify({ t: Date.now(), r: scopes?.getStore()?.rid, ...fields })}`)

/** Calls through to `target`, except for the members in `overrides`. */
const intercept = <T extends object>(target: T, overrides: Partial<T>): T =>
  new Proxy(target, {
    get: (self, key) => {
      // SAFETY: a binding's members are read by name; the type only says which exist.
      const name = key as keyof T

      if (Object.hasOwn(overrides, name)) return overrides[name]
      const member: unknown = self[name]

      return typeof member === "function" ? member.bind(self) : member
    },
  })

const timed = async <R>(fn: () => Promise<R>): Promise<readonly [R, number]> => {
  const t0 = Date.now()
  const result = await fn()

  return [result, Date.now() - t0]
}

// D1. `first()` has no `meta`, so it runs as `all()` and the first row is taken: the rows it reads are the same.

const statements = new WeakMap<D1PreparedStatement, { readonly raw: D1PreparedStatement; readonly sql: string }>()

const noteQuery = (sql: string, meta: D1Meta & Record<string, unknown>, batch: boolean) =>
  emit({ u: "d1", sql: sql.replace(/\s+/g, " ").slice(0, 110), rr: meta.rows_read, rw: meta.rows_written, ms: meta.duration, size: meta.size_after, batch })

const statement = (raw: D1PreparedStatement, sql: string): D1PreparedStatement => {
  const wrapped: D1PreparedStatement = intercept(raw, {
    bind: (...values: Array<unknown>) => statement(raw.bind(...values), sql),
    all: async <T>() => {
      const result = await raw.all<T>()
      noteQuery(sql, result.meta, false)

      return result
    },
    run: async <T>() => {
      const result = await raw.run<T>()
      noteQuery(sql, result.meta, false)

      return result
    },
    // SAFETY: D1's `first` is overloaded (a row, or one column of it); this answers both.
    first: (async (column?: string) => {
      const { results, meta } = await raw.all<Record<string, unknown>>()
      noteQuery(sql, meta, false)
      const row = results[0] ?? null

      return column === undefined ? row : (row?.[column] ?? null)
    }) as D1PreparedStatement["first"],
  })

  statements.set(wrapped, { raw, sql })

  return wrapped
}

const d1 = (db: D1Database): D1Database =>
  intercept(db, {
    prepare: (sql: string) => statement(db.prepare(sql), sql),
    batch: async <T>(batch: Array<D1PreparedStatement>) => {
      const results = await db.batch<T>(batch.map((item) => statements.get(item)?.raw ?? item))
      results.forEach((result, index) => noteQuery(statements.get(batch[index]!)?.sql ?? "?", result.meta, true))

      return results
    },
    exec: async (sql: string) => {
      emit({ u: "d1.unmetered", sql: sql.slice(0, 110) })

      return db.exec(sql)
    },
  })

// R2: Class A is a write or a list, Class B a read; deletes are free.

const r2 = (bucket: R2Bucket): R2Bucket =>
  intercept(bucket, {
    get: async (key: string, options?: R2GetOptions) => {
      const object = await bucket.get(key, options)
      emit({ u: "r2", op: "get", cls: "B", bytes: object?.size })

      return object
    },
    head: async (key: string) => {
      const object = await bucket.head(key)
      emit({ u: "r2", op: "head", cls: "B", bytes: object?.size })

      return object
    },
    put: async (key: string, value: Parameters<R2Bucket["put"]>[1], options?: R2PutOptions) => {
      const object = await bucket.put(key, value, options)
      emit({ u: "r2", op: "put", cls: "A", bytes: object?.size })

      return object
    },
    list: async (options?: R2ListOptions) => {
      const page = await bucket.list(options)
      emit({ u: "r2", op: "list", cls: "A" })

      return page
    },
    // SAFETY: `delete` takes one key or many; both are passed on whole.
    delete: (async (keys: string | Array<string>) => {
      await bucket.delete(keys)
      emit({ u: "r2", op: "delete", cls: "free", n: Array.isArray(keys) ? keys.length : 1 })
    }) as R2Bucket["delete"],
  })

// Queues: one operation per 64 KB of each message for the write, the read and the delete (the harness counts them from `sizes`).

const sizeOf = (message: unknown) => JSON.stringify(message).length

const queue = (target: Queue<Message>): Queue<Message> =>
  intercept(target, {
    send: async (message: Message, options?: QueueSendOptions) => {
      emit({ u: "queue.send", sizes: [sizeOf(message)] })

      return target.send(message, options)
    },
    sendBatch: async (messages: Iterable<MessageSendRequest<Message>>, options?: QueueSendBatchOptions) => {
      const list = [...messages]
      emit({ u: "queue.send", sizes: list.map((item) => sizeOf(item.body)) })

      return target.sendBatch(list, options)
    },
  })

// Images: `info` is free, each `output` is one transformation (an upper bound: a repeat of the same one in a month is billed once).

const imageChain = <T extends object>(target: T): T =>
  new Proxy(target, {
    get: (self, key) => {
      // SAFETY: the transformer's methods are read by name.
      const member: unknown = self[key as keyof T]

      if (typeof member !== "function") return member

      return (...args: Array<unknown>) => {
        if (key === "output") emit({ u: "images", op: "transform" })
        const result: unknown = member.apply(self, args)

        return key !== "output" && typeof result === "object" && result !== null ? imageChain(result) : result
      }
    },
  })

const images = (binding: ImagesBinding): ImagesBinding =>
  intercept(binding, {
    info: async (stream: ReadableStream<Uint8Array>) => {
      emit({ u: "images", op: "info" })

      return binding.info(stream)
    },
    input: (stream: ReadableStream<Uint8Array>) => imageChain(binding.input(stream)),
  })

// Workers AI: the local fake network answers descriptions, so a run records none; the line is here for a deployment-like run.

interface Usage {
  readonly usage?: { readonly prompt_tokens?: number; readonly completion_tokens?: number }
}

const ai = (binding: Ai): Ai =>
  intercept(binding, {
    // SAFETY: `run` has one overload per model; this passes every call and its answer through unchanged.
    run: (async (model: string, inputs: object, options?: object) => {
      // SAFETY: `run` is called as a binding method with the caller's own arguments; only its overload list is lost.
      const [result, ms] = await timed(() => (binding.run as (...args: Array<unknown>) => Promise<unknown>)(model, inputs, options))
      // SAFETY: text models answer in the OpenAI chat shape (describe.ts); a model without `usage` leaves the token counts out.
      const { usage } = result as Usage
      emit({ u: "ai", model, ms, tokensIn: usage?.prompt_tokens, tokensOut: usage?.completion_tokens })

      return result
    }) as Ai["run"],
  })

// Durable Object stubs: the Worker's side of each call. The object's own handlers are counted below; the two must agree.

type Remote = Readonly<Record<string, (...args: Array<unknown>) => Promise<unknown>>>

const stub = <T extends object>(target: T, workspace: string): T =>
  new Proxy(target, {
    get: (self, key) => {
      // SAFETY: the stub answers any member name; only functions are called.
      const member: unknown = self[key as keyof T]

      if (typeof key === "symbol" || key === "then" || typeof member !== "function") return member

      return async (...args: Array<unknown>) => {
        // SAFETY: the stub answers a call for any member name; `key` is a string here and `member` is a function.
        const [result, ms] = await timed(() => (self as unknown as Remote)[key]!(...args))
        emit({ u: "do.stub", op: key, ws: workspace, ms })

        return result
      }
    },
  })

const events = <T extends Rpc.DurableObjectBranded | undefined>(ns: DurableObjectNamespace<T>): DurableObjectNamespace<T> =>
  intercept(ns, {
    getByName: (name: string, options?: DurableObjectNamespaceGetDurableObjectOptions) => stub(ns.getByName(name, options), name),
    get: (id: DurableObjectId, options?: DurableObjectNamespaceGetDurableObjectOptions) => stub(ns.get(id, options), id.name ?? id.toString()),
  })

/** The bindings, metered; the raw ones when the meter is off. */
export const meterBindings = (raw: Env): Env => {
  if (!metering) return raw
  const cache = new Map<PropertyKey, unknown>()

  const wrappers: Readonly<Record<string, (binding: never) => unknown>> = { DB: d1, MEDIA: r2, PUBLISH_QUEUE: queue, IMAGES: images, AI: ai, EVENTS: events }

  return new Proxy(raw, {
    get: (self, key) => {
      const wrap = typeof key === "string" ? wrappers[key] : undefined
      // SAFETY: bindings are read by name.
      const binding = self[key as keyof Env]

      if (!wrap) return binding

      // SAFETY: `wrappers` pairs each binding name with the wrapper made for that binding's type.
      const made = cache.get(key) ?? wrap(binding as never)
      cache.set(key, made)

      return made
    },
  })
}

// Entry points: one scope per invocation, so every unit it causes carries its request number and the harness's tag.

const IDENTIFIER = /[0-9A-Za-z_-]{20,}/g

interface Handlers {
  fetch(request: Request): Promise<Response> | Response
  scheduled(controller: ScheduledController): Promise<void>
  queue(batch: MessageBatch<Message>): Promise<void>
}

const invoke = async <R>(fields: Fields, fn: () => Promise<R> | R, after: (result: R) => Fields): Promise<R> => {
  const t0 = Date.now()

  isolate ??= crypto.randomUUID().slice(0, 8)

  return scopes!.run({ rid: `${isolate}-${++requests}` }, async () => {
    // An invocation that throws is still billed, so it is recorded from `finally`; the error itself passes through untouched.
    let outcome: Fields = { failed: true }

    try {
      const result = await fn()
      outcome = after(result)

      return result
    } finally {
      emit({ ...fields, ...outcome, t0, ms: Date.now() - t0 })
    }
  })
}

/** Size in bytes of each message delivered again (`attempts` counts every delivery so far, so only those past the first are retries). */
const retriedSizes = (batch: MessageBatch<Message>) => batch.messages.filter((message) => message.attempts > 1).map((message) => new TextEncoder().encode(JSON.stringify(message.body)).length)

/** Wraps the Worker's `fetch`, `scheduled` and `queue`; returns them as they are when the meter is off. */
export const meterHandlers = (handlers: Handlers): Handlers =>
  metering
    ? {
        fetch: (request) =>
          invoke(
            { u: "worker.fetch", method: request.method, route: new URL(request.url).pathname.replace(IDENTIFIER, ":id"), tag: request.headers.get("x-meter-tag") ?? "", upgrade: request.headers.get("upgrade") === "websocket" },
            () => handlers.fetch(request),
            (response) => ({ status: response.status }),
          ),
        scheduled: (controller) => invoke({ u: "worker.scheduled", cron: controller.cron }, () => handlers.scheduled(controller), () => ({})),
        queue: (batch) =>
          invoke(
            { u: "worker.queue", queue: batch.queue, n: batch.messages.length, retried: retriedSizes(batch) },
            () => handlers.queue(batch),
            () => ({}),
          ),
      }
    : handlers

// Durable Object: the object's own handlers and storage.

/**
 * Wraps the named methods of a Durable Object class so each call from outside records its start and wall time, which is
 * what the object is billed for while it runs. A method the object calls on itself is part of the handler that made the
 * call, not another request, so it is passed through; so is anything it runs, which keeps its units out of the Worker
 * request that happened to be on the stack.
 */
export const meterObject = (prototype: object, names: ReadonlyArray<string>) => {
  if (!metering) return

  for (const name of names) {
    // SAFETY: the names are methods of the class the caller passed.
    const original = (prototype as Record<string, (...args: Array<unknown>) => unknown>)[name]!

    Object.defineProperty(prototype, name, {
      value(this: { readonly ctx: DurableObjectState }, ...args: Array<unknown>) {
        if (scopes!.getStore()?.handler) return original.apply(this, args)
        const t0 = Date.now()
        const ws = this.ctx.id.name

        return scopes!.run({ handler: true }, () => {
          const done = () => emit({ u: "do", op: name, ws, t0, ms: Date.now() - t0 })

          try {
            const result = original.apply(this, args)

            if (!(result instanceof Promise)) return (done(), result)

            return result.finally(done)
          } catch (error) {
            done()
            throw error
          }
        })
      },
    })
  }
}

/**
 * The object's storage with each call recorded. Key-value calls are billed as rows on a SQLite-backed object (one per key
 * and one per alarm set), so a row count here is derived from the call, not read from the runtime.
 */
export const meterStorage = (storage: DurableObjectStorage, workspace: string | undefined): DurableObjectStorage => {
  if (!metering) return storage
  const note = (op: string, rows: number, write: boolean) => emit({ u: "do.storage", op, ws: workspace, rr: write ? 0 : rows, rw: write ? rows : 0 })

  return intercept(storage, {
    // SAFETY: the object reads and writes one key per call (`get(key)`, `put(key, value)`); the overloads for many keys are not metered.
    get: (async (key: string, options?: DurableObjectGetOptions) => {
      note("get", 1, false)

      return storage.get(key, options)
    }) as DurableObjectStorage["get"],
    // SAFETY: as for `get`.
    put: (async (key: string, value: unknown, options?: DurableObjectPutOptions) => {
      note("put", 1, true)

      return storage.put(key, value, options)
    }) as DurableObjectStorage["put"],
    setAlarm: async (time: number | Date, options?: DurableObjectSetAlarmOptions) => {
      note("setAlarm", 1, true)

      return storage.setAlarm(time, options)
    },
    getAlarm: async (options?: DurableObjectGetAlarmOptions) => {
      note("getAlarm", 0, false)

      return storage.getAlarm(options)
    },
  })
}
