/**
 * Publishes real posts through a running PostJr instance and records the live
 * URLs. Run against disposable accounts:
 *
 *   JPOST_API_KEY=jp_... bun run live bluesky     # also needs BLUESKY_HANDLE and BLUESKY_APP_PASSWORD
 *   JPOST_API_KEY=jp_... bun run live mastodon    # connect the account in the web app first
 *   JPOST_API_KEY=jp_... bun run live tiktok      # connect a private TikTok account in the web app first
 *   JPOST_API_KEY=jp_... bun run live x           # connect X in the web app first; spends about $0.30 of credits
 *
 * It publishes a text post, an image post and a video post (fixtures/clip.mp4,
 * 3 s of H.264 and AAC), then deletes all three through PostJr, so the run
 * also checks deletion on the network. Set KEEP_POSTS=1 to keep them and
 * look at them first. JPOST_URL defaults to http://localhost:1337. Receipts go
 * to e2e/results/live/.
 *
 * The TikTok run posts one video (photos need PostJr's public media host verified in TikTok's portal) and its API cannot delete, so the TikTok run posts
 * the video alone, as "Only me" (TIKTOK_PRIVACY=FOLLOWER_OF_CREATOR tries
 * another privacy, to see what an unaudited app gets), and leaves it: delete it
 * in TikTok, then choose "Mark as deleted" in PostJr.
 */
import { Schema } from "effect"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { Channel, type CreatePostInput, Media, Post, PublicationDetail, type ScheduleInput, TikTokPrivacy } from "../../packages/domain/src/api.ts"

const network = process.argv[2]

if (network !== "bluesky" && network !== "mastodon" && network !== "tiktok" && network !== "x") throw new Error("Usage: bun live/check.ts bluesky|mastodon|tiktok|x")

const base = process.env.JPOST_URL ?? "http://localhost:1337"
const key = process.env.JPOST_API_KEY

if (!key) throw new Error("Set JPOST_API_KEY to a key from Settings.")

/** A JSON payload the API takes, or a file with its type and the headers that describe it. */
type JsonBody = typeof CreatePostInput.Encoded | typeof ScheduleInput.Encoded | { readonly identifier: string; readonly appPassword: string }

type Upload = { readonly file: Uint8Array<ArrayBuffer>; readonly contentType: string; readonly headers?: Readonly<Record<string, string>> }

/** Calls the API and reads the answer through its schema. */
const call = async <S extends Schema.ConstraintDecoder<unknown>>(schema: S, method: string, path: string, body?: JsonBody | Upload): Promise<S["Type"]> => {
  const upload = body !== undefined && "file" in body ? body : undefined
  const headers = new Headers({ authorization: `Bearer ${key}`, ...upload?.headers })

  if (body !== undefined) headers.set("content-type", upload ? upload.contentType : "application/json")
  const response = await fetch(`${base}${path}`, { method, headers, body: upload ? upload.file : body === undefined ? undefined : JSON.stringify(body) })
  const data: unknown = await response.json().catch(() => null)

  if (!response.ok) throw new Error(`${method} ${path} failed (${response.status}): ${JSON.stringify(data)}`)

  return Schema.decodeUnknownSync(schema)(data)
}

type Publication = typeof PublicationDetail.Type

/** Polls one publication until `done` holds. Video processing can take minutes. */
const until = async (id: string, done: (p: Publication) => boolean, minutes: number) => {
  for (let i = 0; i < minutes * 30; i++) {
    const p = await call(PublicationDetail, "GET", `/v1/publications/${id}`)

    if (done(p)) return p
    await Bun.sleep(2000)
  }

  throw new Error(`Publication ${id} did not settle within ${minutes} minutes.`)
}

const channel = async (): Promise<Channel> => {
  if (network === "bluesky" && process.env.BLUESKY_HANDLE) {
    if (!process.env.BLUESKY_APP_PASSWORD) throw new Error("Set BLUESKY_APP_PASSWORD with BLUESKY_HANDLE.")

    return call(Channel, "POST", "/v1/channels/bluesky", { identifier: process.env.BLUESKY_HANDLE, appPassword: process.env.BLUESKY_APP_PASSWORD })
  }

  const found = (await call(Schema.Array(Channel), "GET", "/v1/channels")).find((c) => c.network === network && c.status === "active")

  if (!found) throw new Error(`No active ${network} channel. Connect one in the web app first.`)

  return found
}

const publish = async (target: Channel, body: string, media: Array<{ assetId: string; alt: string }>) => {
  const privacy = Schema.decodeUnknownSync(TikTokPrivacy)(process.env.TIKTOK_PRIVACY ?? "SELF_ONLY")
  const tiktok = network === "tiktok" ? [{ channelId: target.id, body: null, tiktok: { privacy } }] : []
  const post = await call(Post, "POST", "/v1/posts", { body, media, variants: tiktok })
  const scheduled = await call(Post, "POST", `/v1/posts/${post.id}/schedule`, { channelIds: [target.id] })

  return until(scheduled.publications[0]!.id, (p) => !["scheduled", "claimed", "publishing", "processing"].includes(p.state), 15)
}

const remove = async (p: Publication) => {
  if (p.state !== "published") return p
  await call(PublicationDetail, "POST", `/v1/publications/${p.id}/delete`)

  return until(p.id, (q) => q.deletion !== "pending", 2)
}

const target = await channel()
const stamp = new Date().toISOString()
const image = await call(Media, "POST", "/v1/media", { file: readFileSync(new URL("../fixtures/landscape.png", import.meta.url)), contentType: "image/png" })

const video = await call(Media, "POST", "/v1/media", {
  file: readFileSync(new URL("../fixtures/clip.mp4", import.meta.url)),
  contentType: "video/mp4",
  headers: { "x-media-width": "640", "x-media-height": "360", "x-media-duration-ms": "3000" },
})

const videoPost = () => publish(target, `PostJr live check with a video ${stamp}`, [{ assetId: video.id, alt: "A test pattern with a tone, used by the PostJr live check" }])

const published = network === "tiktok"
  ? { video: await videoPost() }
  : {
      text: await publish(target, `PostJr live check ${stamp} https://example.com #postjr`, []),
      image: await publish(target, `PostJr live check with an image ${stamp}`, [{ assetId: image.id, alt: "A colour gradient used by the PostJr live check" }]),
      video: await videoPost(),
    }

const keep = process.env.KEEP_POSTS === "1" || network === "tiktok"
const deleted = keep ? null : Object.fromEntries(await Promise.all(Object.entries(published).map(async ([k, p]) => [k, await remove(p)] as const)))
const results = { network, handle: target.handle, at: stamp, published, deleted }

mkdirSync(new URL("../results/live/", import.meta.url), { recursive: true })

writeFileSync(new URL(`../results/live/${network}-${stamp.replace(/[:.]/g, "-")}.json`, import.meta.url), JSON.stringify(results, null, 2))

console.log(JSON.stringify(results, null, 2))

const ok = Object.values(published).every((p) => p.state === "published") && (keep || Object.values(deleted!).every((p) => p.deletion === "deleted"))

if (!ok) process.exit(1)
