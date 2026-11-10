import { deflateSync } from "node:zlib"
import { Schema } from "effect"
import { derivePasswordKey } from "../../packages/domain/src/password.ts"

/** Tags the Worker's meter keeps with each request (apps/worker/src/meter.ts), so the harness can tell which activity caused a unit. */
export type Tag = "onboarding" | "ws-connect" | "tab-load" | "tab-action" | "tab-own" | "tab-event" | "action" | "agent" | "verify" | "cron" | `step-${string}`

export type Json = string | number | boolean | null | ReadonlyArray<Json> | { readonly [key: string]: Json | undefined }

/** The parts of the API's answers the harness reads. */
export const Created = Schema.Struct({ id: Schema.String })
export const PostView = Schema.Struct({ id: Schema.String, revision: Schema.Finite, publications: Schema.Array(Schema.Struct({ id: Schema.String })) })
export const PublicationRows = Schema.Array(Schema.Struct({ state: Schema.String }))
export const Waited = Schema.Struct({ done: Schema.Boolean })

export interface Failure {
  readonly user: string
  readonly what: string
}

/** What every user shares: the failures that invalidate a run, and a count of the requests the harness sent, per tag. */
export interface Harness {
  readonly failures: Array<Failure>
  readonly calls: Map<Tag, number>
}

export interface Session {
  readonly email: string
  readonly ip: string
  readonly cookie: string
  readonly call: (method: string, path: string, tag: Tag, body?: Uint8Array<ArrayBuffer> | Json, contentType?: string) => Promise<Response>
  /** The JSON of a successful call decoded with `schema`; a failed call is recorded and answers undefined. */
  readonly json: <S extends Schema.ConstraintDecoder<unknown>>(schema: S, method: string, path: string, tag: Tag, body?: Json) => Promise<S["Type"] | undefined>
}

/**
 * At most this many requests are in flight across all users. The local dev proxy answers 502 when hundreds of sockets
 * open at once, which production does not; the cap changes timing only, never what is requested. Shared module state,
 * because the limit is for the whole harness process.
 */
const IN_FLIGHT = 24
const waiting: Array<() => void> = []
let active = 0

const slot = (): Promise<void> => {
  if (active < IN_FLIGHT) {
    active++

    return Promise.resolve()
  }

  return new Promise((resolve) => waiting.push(resolve))
}

const release = () => {
  const next = waiting.shift()

  if (next) next()
  else active--
}

const cookieHeader = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ")

/** One signed-in user. Every failed request lands in `failures`, which fails the run. */
export const signUp = async (base: string, index: number, runId: string, harness: Harness): Promise<Session | undefined> => {
  const { failures, calls } = harness
  const email = `cost-${runId}-${index}@example.com`
  const origin = base
  // Better Auth rate-limits sign-ups per caller address (3 per 10 s); in production every user arrives from their own, through Cloudflare.
  const ip = `10.${(index >> 8) & 255}.${index & 255}.1`
  const password = await derivePasswordKey("correct horse battery staple", email, origin)

  const response = await fetch(`${base}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, "x-meter-tag": "onboarding", "cf-connecting-ip": ip },
    body: JSON.stringify({ email, password, name: `Cost ${index}` }),
  })

  calls.set("onboarding", (calls.get("onboarding") ?? 0) + 1)

  if (!response.ok) {
    failures.push({ user: email, what: `sign-up ${response.status} ${(await response.text()).slice(0, 200)}` })

    return undefined
  }

  const cookie = cookieHeader(response)

  const call: Session["call"] = async (method, path, tag, body, contentType) => {
    calls.set(tag, (calls.get(tag) ?? 0) + 1)
    const isJson = body !== undefined && !(body instanceof Uint8Array)

    // An agent's wait holds its request open for up to 25 s, so it must not hold one of the shared slots.
    const gated = tag !== "agent"

    if (gated) await slot()

    const requestHeaders = new Headers({ cookie, "x-meter-tag": tag, "cf-connecting-ip": ip })

    if (isJson) requestHeaders.set("content-type", "application/json")

    if (contentType) requestHeaders.set("content-type", contentType)

    const result = await fetch(`${base}${path}`, { method, headers: requestHeaders, body: isJson ? JSON.stringify(body) : body })
      .catch((error: Error) => new Response(`${method} ${path} did not complete: ${String(error)}`, { status: 599 }))
      .finally(() => gated && release())

    if (!result.ok) failures.push({ user: email, what: `${method} ${path} ${result.status} ${(await result.clone().text()).slice(0, 200)}` })

    return result
  }

  return {
    email,
    ip,
    cookie,
    call,
    json: async (schema, method, path, tag, body) => {
      const result = await call(method, path, tag, body)

      return result.ok ? Schema.decodeUnknownSync(schema)(await result.json()) : undefined
    },
  }
}

/** A client-made post id: a canonical uppercase ULID, as the web app sends. */
export const postId = () => `01${crypto.randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n

  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1

  return c >>> 0
})

const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff

  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8)

  return (c ^ 0xffffffff) >>> 0
}

const chunk = (type: string, data: Uint8Array) => {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))

  return out
}

/**
 * A valid 256 x 256 RGB PNG of random pixels, about 190 KB like the fixture photo, different each call so the
 * workspace's SHA-256 de-duplication (media.ts, storeImage) stores a new object for each.
 */
export const randomPng = (): Uint8Array<ArrayBuffer> => {
  const size = 256
  const raw = new Uint8Array(size * (size * 3 + 1))

  for (let row = 0; row < size; row++) crypto.getRandomValues(raw.subarray(row * (size * 3 + 1) + 1, (row + 1) * (size * 3 + 1)))
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, size)
  view.setUint32(4, size)
  header.set([8, 2, 0, 0, 0], 8)

  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]
  const png = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0

  for (const part of parts) {
    png.set(part, offset)
    offset += part.length
  }

  return png
}
