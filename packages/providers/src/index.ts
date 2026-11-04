import type { Network } from "@j-post/domain/networks"
import type { Adapter } from "./adapter.ts"
import { blueskyAdapter } from "./bluesky.ts"
import { fakeAdapter } from "./fake.ts"
import { mastodonAdapter } from "./mastodon.ts"

export interface AdapterConfig {
  /** Set only for local end-to-end runs. */
  readonly fakeProviderUrl?: string | undefined
  readonly fakeTimeoutMs?: number | undefined
}

export const adapters = (config: AdapterConfig): ReadonlyMap<Network, Adapter> => {
  const all: Array<Adapter> = [blueskyAdapter, mastodonAdapter]
  if (config.fakeProviderUrl) all.push(fakeAdapter(config.fakeProviderUrl, config.fakeTimeoutMs ?? 3000))
  return new Map(all.map((a) => [a.network, a]))
}
