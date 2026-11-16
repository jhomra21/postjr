/**
 * What the fake network's copies of Meta's Graph APIs (Threads, Instagram)
 * share: Graph's error envelope, long-lived tokens, the consent page, and
 * fetching media from PostJr's public links.
 */
import { createHash } from "node:crypto"
import { hasLocation } from "@postjr/image/metadata"

/** A receipt line's fields: JSON the suite reads back through its Receipt schema (e2e/support.ts). */
export type ReceiptValue = string | number | boolean | null | undefined | ReadonlyArray<ReceiptValue> | { readonly [key: string]: ReceiptValue }

export type ReceiptEntry = Readonly<Record<string, ReceiptValue>>

export interface Fetched {
  readonly kind: "image" | "video"
  readonly status: number
  readonly bytes: number
  readonly sha256: string
  readonly mime: string
  readonly hasLocation: boolean
  /** Pixels of a JPEG image; 0 for anything else. */
  readonly width: number
  readonly height: number
  readonly alt: string
}

/**
 * What a network's fake answers for a post's numbers; the test sets them with POST /__metrics. Likes and replies are always
 * answered; the others only once a test gave them, as a network that does not report a number leaves it out.
 */
export interface Counts {
  readonly likes: number
  readonly replies: number
  readonly views?: number
  readonly reposts?: number
  readonly quotes?: number
  readonly saves?: number
}

/** A post as GET /__posts lists it. */
export interface MetaPost {
  readonly id: string
  readonly url: string
  readonly key: null
  readonly handle: string
  readonly text: string
  readonly images: ReadonlyArray<{ alt: string; mime: string; width: number; height: number; bytes: number }>
  readonly media: ReadonlyArray<Fetched>
  readonly createdAt: number
  /** The post this one answers, on the networks that model replies. */
  readonly replyTo?: string | null
}

/** Graph's error envelope. Meta answers most failures with HTTP 400. */
export const graphError = (code: number, message: string, status = 400, subcode?: number) =>
  Response.json({ error: { message, type: code === 190 ? "OAuthException" : "GraphMethodException", code, error_subcode: subcode, fbtrace_id: "fake" } }, { status })

/**
 * Long-lived tokens, `tok-<handle>-<n>`. `tokenTtlS` (per handle) sets how
 * long a new one lasts; an expired one, or any token of a handle in
 * "unauthorized" mode, gets code 190.
 */
export const tokenStore = (behaviorOf: (handle: string) => { readonly publish: string; readonly tokenTtlS: number }) => {
  const tokens = new Map<string, { handle: string; expiresAt: number }>()
  let counter = 0

  return {
    issue: (handle: string) => {
      const token = `tok-${handle}-${++counter}`
      const ttl = behaviorOf(handle).tokenTtlS
      tokens.set(token, { handle, expiresAt: Date.now() + ttl * 1000 })

      return Response.json({ access_token: token, token_type: "bearer", expires_in: ttl })
    },
    /** The handle a token belongs to, or a Graph 190 error. */
    who: (token: string | null): string | Response => {
      const saved = token ? tokens.get(token) : undefined

      if (!saved || saved.expiresAt < Date.now()) return graphError(190, "Error validating access token: Session has expired.")

      if (behaviorOf(saved.handle).publish === "unauthorized") return graphError(190, "Error validating access token: The user has not authorized application.")

      return saved.handle
    },
    clear: () => tokens.clear(),
  }
}

/**
 * The consent page and its one-use codes (TikTok's and X's fakes use it too).
 * `authorize` shows a handle field with Approve and Deny, which submit to the
 * `decide` URL; with `__handle=` it approves at once, for API tests. Each code
 * keeps the authorize request's parameters (X's checks its PKCE challenge).
 * `fragment` is what the network appends to the redirect, `denied` what it
 * adds to `error=access_denied`, and `granted` what it adds to an approval.
 */
export const consent = (o: {
  readonly label: string
  readonly decide: string
  readonly fragment: string
  readonly denied?: Readonly<Record<string, string>>
  readonly granted?: (handle: string) => Readonly<Record<string, string>>
}) => {
  const codes = new Map<string, { readonly handle: string; readonly request: URLSearchParams; readonly issuedAt: number }>()
  let counter = 0

  const approve = (redirect: URL, handle: string, request: URLSearchParams) => {
    const code = `code-${++counter}`
    codes.set(code, { handle, request, issuedAt: Date.now() })
    redirect.searchParams.set("code", code)

    for (const [key, value] of Object.entries(o.granted?.(handle) ?? {})) redirect.searchParams.set(key, value)

    return Response.redirect(`${redirect}${o.fragment}`, 302)
  }

  return {
    authorize: (url: URL) => {
      const redirect = new URL(url.searchParams.get("redirect_uri")!)
      const state = url.searchParams.get("state") ?? ""
      const quick = url.searchParams.get("__handle")

      if (quick) {
        redirect.searchParams.set("state", state)

        return approve(redirect, quick, url.searchParams)
      }

      return new Response(
        `<!doctype html><title>${o.label} (fake)</title><form action="${o.decide}">` +
          `<input type="hidden" name="redirect_uri" value="${redirect}"><input type="hidden" name="state" value="${state}">` +
          `<input type="hidden" name="request" value="${url.search.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}">` +
          `<label>${o.label} handle <input name="handle"></label><button name="decision" value="approve">Approve</button><button name="decision" value="deny">Deny</button></form>`,
        { headers: { "content-type": "text/html" } },
      )
    },
    decide: (url: URL) => {
      const redirect = new URL(url.searchParams.get("redirect_uri")!)
      redirect.searchParams.set("state", url.searchParams.get("state") ?? "")

      if (url.searchParams.get("decision") === "approve") return approve(redirect, url.searchParams.get("handle") ?? "", new URLSearchParams(url.searchParams.get("request") ?? ""))
      redirect.searchParams.set("error", "access_denied")

      for (const [key, value] of Object.entries(o.denied ?? {})) redirect.searchParams.set(key, value)

      return Response.redirect(redirect.toString(), 302)
    },
    /** Who a code was issued to, for which request and when. A code works once. */
    take: (code: string | null) => {
      const issued = code ? codes.get(code) : undefined

      if (issued) codes.delete(code!)

      return issued
    },
    clear: () => codes.clear(),
  }
}

/** A JPEG's pixel size from its start-of-frame marker; zeros for anything else. */
const jpegSize = (bytes: Uint8Array) => {
  let at = 2

  while (bytes[0] === 0xff && bytes[1] === 0xd8 && at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1]!

    // SOF0 to SOF15 except DHT (c4), JPG (c8) and DAC (cc) carry the size.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[at + 5]! << 8) | bytes[at + 6]!, width: (bytes[at + 7]! << 8) | bytes[at + 8]! }
    }

    at += 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!)
  }

  return { width: 0, height: 0 }
}

/** Fetches media from a public link as Meta does, and records what arrived (sha256, bytes, pixel size of a JPEG, whether it carried GPS). */
export const mediaFetcher = (receipt: (entry: ReceiptEntry) => void, path: string) =>
  async (kind: "image" | "video", url: string, alt: string): Promise<Fetched> => {
    const response = await fetch(url)
    const bytes = new Uint8Array(await response.arrayBuffer())
    const mime = response.headers.get("content-type") ?? ""

    const fetched = {
      kind, status: response.status, bytes: bytes.length, mime, alt,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      hasLocation: response.ok && kind === "image" ? hasLocation(bytes, mime) : false,
      ...(kind === "image" ? jpegSize(bytes) : { width: 0, height: 0 }),
    }

    receipt({ method: "GET", path, kind, status: response.status, bytes: bytes.length, sha256: fetched.sha256, hasLocation: fetched.hasLocation })

    return fetched
  }
