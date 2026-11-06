import type { Network } from "@j-post/domain/networks"
import type { Adapter } from "./adapter.ts"
import { blueskyAdapter } from "./bluesky.ts"
import { fakeAdapter } from "./fake.ts"
import { mastodonAdapter } from "./mastodon.ts"
import { threadsAdapter } from "./threads.ts"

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
}

export const adapters = (config: AdapterConfig): ReadonlyMap<Network, Adapter> => {
  const all: Array<Adapter> = [blueskyAdapter, mastodonAdapter]
  const fake = config.fakeProviderUrl
  if (fake) all.push(fakeAdapter(fake, config.fakeTimeoutMs ?? 3000))
  if (config.threads) {
    all.push(threadsAdapter({
      appId: config.threads.id,
      appSecret: config.threads.secret,
      graphHost: fake ? `${fake}/threads` : "https://graph.threads.net",
      authHost: fake ? `${fake}/threads` : "https://threads.net",
      ...(fake ? { checkMs: 1000, timeoutMs: config.fakeTimeoutMs ?? 3000 } : {}),
    }))
  }
  return new Map(all.map((a) => [a.network, a]))
}
