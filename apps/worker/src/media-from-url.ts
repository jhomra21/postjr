import { Invalid } from "@j-post/domain/api"
import { Effect } from "effect"
import { run } from "./db.ts"
import { env } from "./env.ts"
import { storeUpload } from "./media-upload.ts"

const refused = () => new Invalid({ message: "Use an HTTPS media URL on a public host, without credentials or a non-default port." })

const privateV4 = (host: string) => {
  const [a = 0, b = 0] = host.split(".").map(Number)

  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
}

const privateHost = (host: string) => {
  if (host === "localhost" || /\.(localhost|local|internal)$/.test(host) || host === "local" || host === "internal") return true

  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return privateV4(host)

  if (!host.startsWith("[")) return false
  // URL canonicalizes IPv6, including dotted v4-mapped addresses, before these checks.
  const ip = host.slice(1, -1)

  if (ip.startsWith("::ffff:")) {
    const parts = ip.slice(7).split(":")
    const high = Number.parseInt(parts[0]!, 16)
    const low = Number.parseInt(parts[1]!, 16)

    return privateV4(`${high >>> 8}.${high & 255}.${low >>> 8}.${low & 255}`)
  }

  const first = Number.parseInt(ip.split(":")[0] || "0", 16)

  // Unspecified/loopback and IPv4-compatible forms, ULA, link-local, site-local and multicast.
  return ip.startsWith("::") || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80
    || (first & 0xffc0) === 0xfec0 || (first & 0xff00) === 0xff00
}

const checkedUrl = (value: string, base?: URL) => {
  let url: URL

  try {
    url = new URL(value, base)
  } catch {
    throw refused()
  }

  // FAKE_PROVIDER_URL is deploy-time guarded by alchemy's localOnly gate (prod-guard.spec.ts).
  // Only that exact fake origin is exempt, not arbitrary local destinations or redirect targets.
  const fake = env.FAKE_PROVIDER_URL && url.origin === new URL(env.FAKE_PROVIDER_URL).origin
  const host = url.hostname.toLowerCase().replace(/\.$/, "")

  // Workers fetch cannot reach the Cloudflare account's private network, but can reach public IPs.
  // Check names as well as normalized literals; DNS rebinding beyond this is out of scope for Workers.
  if (url.username || url.password || (url.protocol !== "https:" && !(fake && url.protocol === "http:"))
    || (!fake && (url.port || privateHost(host)))) throw refused()

  return url
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])

export const mediaFromUrl = (workspaceId: string, input: { readonly url: string; readonly alt?: string }) =>
  Effect.gen(function* () {
    const url = yield* Effect.try({ try: () => checkedUrl(input.url), catch: () => refused() })
    // One budget for DNS, headers, redirects and the entire body prevents slow origins from holding
    // a Worker open indefinitely. AbortSignal.timeout owns its timer; there is no rescheduling loop.
    // The existing fake timeout is guarded by the exact same local-only gate, and cannot deploy.
    const timeout = env.FAKE_PROVIDER_URL && env.FAKE_PROVIDER_TIMEOUT_MS ? Number(env.FAKE_PROVIDER_TIMEOUT_MS) : 20_000
    const signal = AbortSignal.timeout(Number.isFinite(timeout) && timeout > 0 ? Math.min(timeout, 20_000) : 20_000)

    const downloaded = yield* Effect.tryPromise({
      try: async () => {
        let target = url

        for (let redirects = 0; ; redirects++) {
          signal.throwIfAborted()
          const response = await fetch(target, { redirect: "manual", signal, headers: { accept: "image/*, video/mp4, video/quicktime", "accept-encoding": "identity" } })

          if (REDIRECTS.has(response.status)) {
            await response.body?.cancel()
            const location = response.headers.get("location")

            if (redirects === 3 || !location) throw new Invalid({ message: "The media URL has too many redirects or no redirect destination." })
            target = checkedUrl(location, target)
            continue
          }

          if (!response.ok || (response.headers.get("content-encoding") && response.headers.get("content-encoding") !== "identity")) {
            await response.body?.cancel()
            throw new Invalid({ message: `Could not fetch media from ${target.hostname}.` })
          }

          return { response, url: target.href }
        }
      },
      catch: (cause) => cause instanceof Invalid ? cause : new Invalid({ message: `Could not fetch media from ${url.hostname}.` }),
    })

    const asset = yield* storeUpload(workspaceId, downloaded.response, { url: downloaded.url, signal }).pipe(
      Effect.mapError((error) => error.message === "Could not read the remote video." ? new Invalid({ message: `Could not fetch media from ${url.hostname}.` }) : error),
      Effect.catchDefect(() => Effect.fail(new Invalid({ message: `Could not fetch media from ${url.hostname}.` }))),
    )

    if (input.alt !== undefined) yield* run("UPDATE media_asset SET description = ?1 WHERE id = ?2 AND workspace_id = ?3 AND (description IS NULL OR description = '')", input.alt, asset.id, workspaceId)

    return asset
  })
