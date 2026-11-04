/**
 * Publishes real posts through a running J-Post instance and records the live
 * URLs. Run against disposable accounts:
 *
 *   JPOST_API_KEY=jp_... bun run live bluesky     # also needs BLUESKY_HANDLE and BLUESKY_APP_PASSWORD
 *   JPOST_API_KEY=jp_... bun run live mastodon    # connect the account in the web app first
 *
 * JPOST_URL defaults to http://localhost:1337. Receipts go to e2e/results/live/.
 * J-Post has no delete yet; remove the test posts by hand.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"

const network = process.argv[2]
if (network !== "bluesky" && network !== "mastodon") throw new Error("Usage: bun live/check.ts bluesky|mastodon")
const base = process.env.JPOST_URL ?? "http://localhost:1337"
const key = process.env.JPOST_API_KEY
if (!key) throw new Error("Set JPOST_API_KEY to a key from Settings.")

const call = async <T>(method: string, path: string, body?: unknown, contentType = "application/json"): Promise<T> => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "content-type": contentType }) },
    body: body === undefined ? undefined : contentType === "application/json" ? JSON.stringify(body) : (body as BodyInit),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(`${method} ${path} failed (${response.status}): ${JSON.stringify(data)}`)
  return data as T
}

interface Channel { id: string; network: string; handle: string; status: string }
interface Publication { id: string; state: string; externalUrl: string | null; errorMessage: string | null; attemptCount: number }

const channel = async (): Promise<Channel> => {
  if (network === "bluesky" && process.env.BLUESKY_HANDLE) {
    return call<Channel>("POST", "/v1/channels/bluesky", {
      identifier: process.env.BLUESKY_HANDLE,
      appPassword: process.env.BLUESKY_APP_PASSWORD,
    })
  }
  const found = (await call<Array<Channel>>("GET", "/v1/channels")).find((c) => c.network === network && c.status === "active")
  if (!found) throw new Error(`No active ${network} channel. Connect one in the web app first.`)
  return found
}

const publish = async (target: Channel, body: string, media: Array<{ assetId: string; alt: string }>) => {
  const post = await call<{ id: string }>("POST", "/v1/posts", { body, media })
  const scheduled = await call<{ publications: Array<{ id: string }> }>("POST", `/v1/posts/${post.id}/schedule`, { channelIds: [target.id] })
  const id = scheduled.publications[0]!.id
  for (let i = 0; i < 60; i++) {
    const p = await call<Publication>("GET", `/v1/publications/${id}`)
    if (!["scheduled", "claimed", "publishing"].includes(p.state)) return p
    await Bun.sleep(1000)
  }
  throw new Error(`Publication ${id} did not finish within a minute.`)
}

const target = await channel()
const stamp = new Date().toISOString()
const image = await call<{ id: string }>("POST", "/v1/media", readFileSync(new URL("../fixtures/landscape.png", import.meta.url)), "image/png")
const results = {
  network,
  handle: target.handle,
  at: stamp,
  text: await publish(target, `J-Post live check ${stamp} https://example.com #jpost`, []),
  image: await publish(target, `J-Post live check with an image ${stamp}`, [{ assetId: image.id, alt: "A colour gradient used by the J-Post live check" }]),
}
mkdirSync(new URL("../results/live/", import.meta.url), { recursive: true })
writeFileSync(new URL(`../results/live/${network}-${stamp.replace(/[:.]/g, "-")}.json`, import.meta.url), JSON.stringify(results, null, 2))
console.log(JSON.stringify(results, null, 2))
if (results.text.state !== "published" || results.image.state !== "published") process.exit(1)
