import type { Network } from "@postjr/domain/networks"
import type { Adapter } from "./adapter.ts"
import { blueskyAdapter } from "./bluesky.ts"
import { fakeAdapter } from "./fake.ts"
import { instagramAdapter } from "./instagram.ts"
import { linkedinAdapter } from "./linkedin.ts"
import { mastodonAdapter, useFakeMastodon } from "./mastodon.ts"
import { threadsAdapter } from "./threads.ts"
import { tiktokAdapter } from "./tiktok.ts"
import { xAdapter } from "./x.ts"

/** A developer app's id and secret, registered by the instance's owner. */
export interface AppCredentials {
  readonly id: string
  readonly secret: string
}

export interface AdapterConfig {
  /** Set only for local end-to-end runs. Networks then talk to the fake network instead of the real one. */
  readonly fakeProviderUrl?: string | undefined
  readonly fakeTimeoutMs?: number | undefined
  /** Networks that need the owner's own developer app are available only when it is configured. */
  readonly threads?: AppCredentials | undefined
  /** The Instagram app's id and secret (the "Instagram API with Instagram login" use case, not the Meta app's own). */
  readonly instagram?: AppCredentials | undefined
  /** The TikTok app's client key and client secret. */
  readonly tiktok?: AppCredentials | undefined
  /** The X app's OAuth 2.0 client id and client secret. */
  readonly x?: AppCredentials | undefined
  /** The LinkedIn app's client id and primary client secret. */
  readonly linkedin?: AppCredentials | undefined
}

export const adapters = (config: AdapterConfig): ReadonlyMap<Network, Adapter> => {
  const all: Array<Adapter> = [blueskyAdapter, mastodonAdapter]
  const fake = config.fakeProviderUrl
  /** Against the fake network, checks come fast and calls time out early. */
  const quick = fake ? { checkMs: 1000, timeoutMs: config.fakeTimeoutMs ?? 3000 } : undefined

  useFakeMastodon(fake ? `${fake}/mastodon` : undefined)

  if (fake) all.push(fakeAdapter(fake, config.fakeTimeoutMs ?? 3000))

  if (config.threads) {
    all.push(threadsAdapter({
      appId: config.threads.id,
      appSecret: config.threads.secret,
      graphHost: fake ? `${fake}/threads` : "https://graph.threads.net",
      authHost: fake ? `${fake}/threads` : "https://threads.net",
      ...quick,
    }))
  }

  if (config.instagram) {
    all.push(instagramAdapter({
      appId: config.instagram.id,
      appSecret: config.instagram.secret,
      graphHost: fake ? `${fake}/instagram` : "https://graph.instagram.com",
      apiHost: fake ? `${fake}/instagram` : "https://api.instagram.com",
      authHost: fake ? `${fake}/instagram` : "https://www.instagram.com",
      ...quick,
    }))
  }

  if (config.tiktok) {
    all.push(tiktokAdapter({
      clientKey: config.tiktok.id,
      clientSecret: config.tiktok.secret,
      apiHost: fake ? `${fake}/tiktok` : "https://open.tiktokapis.com",
      authHost: fake ? `${fake}/tiktok` : "https://www.tiktok.com",
      ...quick,
      // The fake network scales TikTok's MB down to 6,250 bytes (e2e/fake/tiktok.ts), so its 64 MB is 400,000 bytes.
      singleChunkMaxBytes: fake ? 400_000 : undefined,
    }))
  }

  if (config.x) {
    all.push(xAdapter({
      clientId: config.x.id,
      clientSecret: config.x.secret,
      apiHost: fake ? `${fake}/x` : "https://api.x.com",
      authHost: fake ? `${fake}/x` : "https://x.com",
      ...quick,
      // Segments of 100,000 bytes give the e2e clip (338,802 bytes) four.
      segmentBytes: fake ? 100_000 : undefined,
    }))
  }

  if (config.linkedin) {
    all.push(linkedinAdapter({
      clientId: config.linkedin.id,
      clientSecret: config.linkedin.secret,
      apiHost: fake ? `${fake}/linkedin` : "https://api.linkedin.com",
      authHost: fake ? `${fake}/linkedin` : "https://www.linkedin.com",
      ...quick,
    }))
  }

  return new Map(all.map((a) => [a.network, a]))
}
