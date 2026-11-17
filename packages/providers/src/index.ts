import type { Network } from "@postjr/domain/networks"
import type { Adapter } from "./adapter.ts"
import { blueskyAdapter } from "./bluesky.ts"
import { discordAdapter } from "./discord.ts"
import { fakeAdapter } from "./fake.ts"
import { instagramAdapter } from "./instagram.ts"
import { linkedinAdapter } from "./linkedin.ts"
import { mastodonAdapter, useFakeMastodon } from "./mastodon.ts"
import { pinterestAdapter } from "./pinterest.ts"
import { slackAdapter } from "./slack.ts"
import { redditAdapter } from "./reddit.ts"
import { threadsAdapter } from "./threads.ts"
import { tiktokAdapter } from "./tiktok.ts"
import { type TelegramConfig, telegramAdapter } from "./telegram.ts"
import { youtubeAdapter } from "./youtube.ts"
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
  /** The Meta app's id and secret, and its Instagram API with Unified Login configuration. */
  readonly instagram?: (AppCredentials & { readonly configId: string }) | undefined
  /** The TikTok app's client key and client secret; `webhooks` once its callback URL is set, which lets status checks wait longer. */
  readonly tiktok?: (AppCredentials & { readonly webhooks: boolean; readonly inbox: boolean; readonly reads: boolean }) | undefined
  /** The X app's OAuth 2.0 client id and client secret. */
  readonly x?: AppCredentials | undefined
  /** The LinkedIn app's client id and primary client secret. */
  readonly linkedin?: AppCredentials | undefined
  /** The Google OAuth client for YouTube Shorts (not the sign-in client). */
  readonly youtube?: AppCredentials | undefined
  /** The Discord app's client id and secret, and its bot's token. */
  readonly discord?: (AppCredentials & { readonly botToken: string }) | undefined
  /** PostJr's Telegram bot: its token, and where the webhook's recent messages are read for reconcile. */
  readonly telegram?: { readonly botToken: string; readonly seen?: TelegramConfig["seen"] } | undefined
  /** The Pinterest app's id and secret; `sandbox` points API calls at api-sandbox.pinterest.com. */
  readonly pinterest?: (AppCredentials & { readonly sandbox: boolean }) | undefined
  /** The Slack app's client id and client secret. */
  readonly slack?: AppCredentials | undefined
  /** The Reddit Data API "web app" (reddit.com/prefs/apps), and the Reddit username that User-Agent names as its owner. */
  readonly reddit?: (AppCredentials & { readonly username: string }) | undefined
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
      configId: config.instagram.configId,
      graphHost: fake ? `${fake}/instagram` : "https://graph.facebook.com",
      authHost: fake ? `${fake}/instagram` : "https://www.facebook.com",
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
      // Slower than the fake's 1-second checks, so an e2e run can tell an event from a poll.
      webhooks: config.tiktok.webhooks,
      inbox: config.tiktok.inbox,
      reads: config.tiktok.reads,
      webhookCheckMs: fake ? 8000 : undefined,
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

  if (config.youtube) {
    all.push(youtubeAdapter({
      clientId: config.youtube.id,
      clientSecret: config.youtube.secret,
      apiHost: fake ? `${fake}/youtube` : "https://www.googleapis.com",
      authHost: fake ? `${fake}/youtube` : "https://accounts.google.com",
      tokenHost: fake ? `${fake}/youtube` : "https://oauth2.googleapis.com",
      // The smallest chunk YouTube takes, so the fake's short clip goes up in two requests.
      ...(fake && { chunkBytes: 256 * 1024 }),
      ...quick,
    }))
  }

  if (config.discord) {
    all.push(discordAdapter({
      clientId: config.discord.id,
      clientSecret: config.discord.secret,
      botToken: config.discord.botToken,
      apiHost: fake ? `${fake}/discord/api/v10` : "https://discord.com/api/v10",
      authHost: fake ? `${fake}/discord` : "https://discord.com",
      ...quick,
    }))
  }

  if (config.telegram) {
    all.push(telegramAdapter({
      botToken: config.telegram.botToken,
      apiHost: fake ? `${fake}/telegram` : "https://api.telegram.org",
      ...(config.telegram.seen && { seen: config.telegram.seen }),
      ...quick,
    }))
  }

  if (config.pinterest) {
    all.push(pinterestAdapter({
      clientId: config.pinterest.id,
      clientSecret: config.pinterest.secret,
      apiHost: fake ? `${fake}/pinterest` : config.pinterest.sandbox ? "https://api-sandbox.pinterest.com" : "https://api.pinterest.com",
      authHost: fake ? `${fake}/pinterest` : "https://www.pinterest.com",
      ...quick,
    }))
  }

  if (config.slack) {
    all.push(slackAdapter({
      clientId: config.slack.id,
      clientSecret: config.slack.secret,
      apiHost: fake ? `${fake}/slack/api` : "https://slack.com/api",
      authHost: fake ? `${fake}/slack` : "https://slack.com",
      ...quick,
    }))
  }

  if (config.reddit) {
    all.push(redditAdapter({
      clientId: config.reddit.id,
      clientSecret: config.reddit.secret,
      apiHost: fake ? `${fake}/reddit` : "https://oauth.reddit.com",
      authHost: fake ? `${fake}/reddit` : "https://www.reddit.com",
      userAgent: `web:com.postjr.app:v1.0 (by /u/${config.reddit.username})`,
      ...quick,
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
