import { Invalid } from "@j-post/domain/api"
import { env } from "./env.ts"

/** `what` names the thing fetched in messages: "media", "feed". */
export const refused = (what: string) => new Invalid({ message: `Use an HTTPS ${what} URL on a public host, without credentials or a non-default port.` })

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

/** Throws Invalid for a URL that is not https on a public host (or the fake origin, in local runs). */
export const checkedUrl = (value: string, what: string, base?: URL) => {
  let url: URL

  try {
    url = new URL(value, base)
  } catch {
    throw refused(what)
  }

  // FAKE_PROVIDER_URL is deploy-time guarded by alchemy's localOnly gate (prod-guard.spec.ts).
  // Only that exact fake origin is exempt, not arbitrary local destinations or redirect targets.
  const fake = env.FAKE_PROVIDER_URL && url.origin === new URL(env.FAKE_PROVIDER_URL).origin
  const host = url.hostname.toLowerCase().replace(/\.$/, "")

  // Workers fetch cannot reach the Cloudflare account's private network, but can reach public IPs.
  // Check names as well as normalized literals; DNS rebinding beyond this is out of scope for Workers.
  if (url.username || url.password || (url.protocol !== "https:" && !(fake && url.protocol === "http:"))
    || (!fake && (url.port || privateHost(host)))) throw refused(what)

  return url
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])

/**
 * One budget for DNS, headers, redirects and the entire body prevents slow origins from holding
 * a Worker open indefinitely. AbortSignal.timeout owns its timer; there is no rescheduling loop.
 * The existing fake timeout is guarded by the exact same local-only gate, and cannot deploy.
 */
export const outboundSignal = () => {
  const timeout = env.FAKE_PROVIDER_URL && env.FAKE_PROVIDER_TIMEOUT_MS ? Number(env.FAKE_PROVIDER_TIMEOUT_MS) : 20_000

  return AbortSignal.timeout(Number.isFinite(timeout) && timeout > 0 ? Math.min(timeout, 20_000) : 20_000)
}

/** GET with every redirect target checked like the first URL; answers the first response that is not a redirect, whatever its status. */
export const fetchPublic = async (start: URL, what: string, signal: AbortSignal, headers: Record<string, string>) => {
  let target = start

  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted()
    const response = await fetch(target, { redirect: "manual", signal, headers })

    if (!REDIRECTS.has(response.status)) return { response, url: target }
    await response.body?.cancel()
    const location = response.headers.get("location")

    if (redirects === 3 || !location) throw new Invalid({ message: `The ${what} URL has too many redirects or no redirect destination.` })
    target = checkedUrl(location, what, target)
  }
}
