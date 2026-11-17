import { env as bindings } from "cloudflare:workers"
import type { WorkspaceEvents } from "./events.ts"
import { meterBindings } from "./meter.ts"
import type { Message } from "./publisher/messages.ts"

export interface Env {
  readonly DB: D1Database
  readonly MEDIA: R2Bucket
  readonly PUBLISH_QUEUE: Queue<Message>
  readonly IMAGES: ImagesBinding
  readonly AI: Ai
  readonly EVENTS: DurableObjectNamespace<WorkspaceEvents>
  /** The built web app. The Worker runs first for the legal paths (alchemy.run.ts) and serves the deletion status page from here. */
  readonly ASSETS: Fetcher
  /** Public origin of this instance, e.g. http://localhost:1337. Better Auth and OAuth callbacks use it. */
  readonly APP_URL: string
  /** Origin of the public site that holds the privacy, terms and data-deletion pages; https://postjr.com when empty. A self-hosted instance sets its own. */
  readonly SITE_URL?: string
  readonly BETTER_AUTH_SECRET: string
  /** 32 random bytes, base64. Encrypts provider credentials. */
  readonly J_POST_MASTER_KEY: string
  /** The master key being replaced, set only during a rotation (docs/self-hosting.md). */
  readonly J_POST_MASTER_KEY_PREVIOUS?: string
  readonly GITHUB_CLIENT_ID?: string
  readonly GITHUB_CLIENT_SECRET?: string
  readonly GOOGLE_CLIENT_ID?: string
  readonly GOOGLE_CLIENT_SECRET?: string
  /** "true" once Meta has approved the app: Threads and Instagram then connect (if their keys below are set). Local end-to-end runs set it too (e2e/start-worker.ts). */
  readonly META_APPS_LIVE?: string
  /** Network ids, comma-separated (`tiktok,youtube`), whose app the network has not approved yet: shown as "Coming soon" and refused for a new connect, except in REVIEW_WORKSPACES. Connected channels keep working. */
  readonly NETWORKS_IN_REVIEW?: string
  /** Workspace ids, comma-separated, that may still connect the networks in NETWORKS_IN_REVIEW: the operator's own, to record the network's review demo. */
  readonly REVIEW_WORKSPACES?: string
  /** The Threads app of the owner's Meta developer app (Threads use case). Threads is offered only when both are set. */
  readonly THREADS_APP_ID?: string
  readonly THREADS_APP_SECRET?: string
  /**
   * Instagram, through Unified Login: the Meta app's own id and secret (App settings > Basic, not an
   * "Instagram app ID"), and the login configuration's id, which is not secret. Instagram is offered only when all three are set.
   */
  readonly INSTAGRAM_APP_ID?: string
  readonly INSTAGRAM_APP_SECRET?: string
  readonly INSTAGRAM_CONFIG_ID?: string
  /** The TikTok developer app's client key and secret (Login Kit and Content Posting API). TikTok is offered only when both are set. */
  readonly TIKTOK_CLIENT_KEY?: string
  readonly TIKTOK_CLIENT_SECRET?: string
  /** "true" once the owner has set <APP_URL>/v1/tiktok/webhook as the app's callback URL in the TikTok developer portal: status checks then wait 60 s instead of a few seconds, because TikTok's events carry the fast path. */
  readonly TIKTOK_WEBHOOKS?: string
  /** "true" once the TikTok app's portal settings carry video.upload: PostJr then asks for it, and posts can go to the creator's inbox. */
  readonly TIKTOK_INBOX?: string
  /** "true" once the TikTok app's portal settings carry video.list and user.info.stats: PostJr then asks for them and reads each public video's numbers and the account's followers. */
  readonly TIKTOK_READS?: string
  /** The token OpenAI's apps portal shows for domain verification; served as text/plain at /.well-known/openai-apps-challenge. 404 when empty. */
  readonly OPENAI_APPS_CHALLENGE?: string
  /**
   * The OAuth 2.0 Client ID and Client Secret of the owner's X app (console.x.com, user authentication as a Web App, a
   * confidential client), not its OAuth 1.0a API key and secret. X is offered only when both are set.
   */
  readonly X_CLIENT_ID?: string
  readonly X_CLIENT_SECRET?: string
  /**
   * The Client ID and Primary Client Secret of the owner's LinkedIn developer app, which carries the products "Sign In with
   * LinkedIn using OpenID Connect" and "Share on LinkedIn" and no other (personal profiles only). LinkedIn is offered only when both are set.
   */
  readonly LINKEDIN_CLIENT_ID?: string
  readonly LINKEDIN_CLIENT_SECRET?: string
  /**
   * The OAuth client of the Google Cloud project that has the YouTube Data API v3 enabled (not the Google sign-in client in GOOGLE_CLIENT_ID).
   * YouTube Shorts is offered only when both are set. See docs/networks/youtube.md.
   */
  readonly YOUTUBE_CLIENT_ID?: string
  readonly YOUTUBE_CLIENT_SECRET?: string
  /**
   * The Discord app's client id and secret, and its bot's token (Bot page of the app in the developer portal). The bot token
   * posts, reads back and deletes for every account; Discord is offered only when all three are set. See docs/networks/discord.md.
   */
  readonly DISCORD_CLIENT_ID?: string
  readonly DISCORD_CLIENT_SECRET?: string
  readonly DISCORD_BOT_TOKEN?: string
  /**
   * PostJr's Telegram bot (from @BotFather): its token, and the secret_token Telegram sends back in the
   * X-Telegram-Bot-Api-Secret-Token header of every webhook call. Telegram is offered only when both are set. See docs/networks/telegram.md.
   */
  readonly TELEGRAM_BOT_TOKEN?: string
  readonly TELEGRAM_WEBHOOK_SECRET?: string
  /** The Pinterest app's id and secret (developers.pinterest.com/apps). Pinterest is offered only when both are set. See docs/networks/pinterest.md. */
  readonly PINTEREST_CLIENT_ID?: string
  readonly PINTEREST_CLIENT_SECRET?: string
  /** "1" sends Pinterest calls, the token exchange included, to api-sandbox.pinterest.com, which a Trial app needs to create Pins. Leave it unset in normal use. */
  readonly PINTEREST_SANDBOX?: string
  /** The Slack app's Client ID and Client Secret (api.slack.com/apps > Basic Information). Slack is offered only when both are set. See docs/networks/slack.md. */
  readonly SLACK_CLIENT_ID?: string
  readonly SLACK_CLIENT_SECRET?: string
  /**
  /**
   * The client id and secret of the Reddit Data API "web app" made at https://www.reddit.com/prefs/apps (not a Devvit app).
   * Reddit is offered only when both are set. REDDIT_USERNAME is the Reddit account that owns the app, named in the User-Agent
   * Reddit requires ("by /u/<username>"). See docs/networks/reddit.md.
   */
  readonly REDDIT_CLIENT_ID?: string
  readonly REDDIT_CLIENT_SECRET?: string
  readonly REDDIT_USERNAME?: string
  /** Sender of password reset and verification mail, ASCII only, e.g. "PostJr <auth@postjr.com>". Gmail keeps it only when it is a verified send-as alias of SMTP_USER. Mail is off without it. */
  readonly MAIL_FROM?: string
  /** Where "Help and feedback" requests are emailed; support@postjr.com when empty. Needs mail (above); without it requests are only stored. */
  readonly SUPPORT_EMAIL?: string
  /** Stripe secret key. Billing is off without it: every workspace may connect and schedule, as before (docs/billing.md). */
  readonly STRIPE_SECRET_KEY?: string
  /** The signing secret (whsec_...) of the webhook endpoint at <APP_URL>/v1/billing/webhook. */
  readonly STRIPE_WEBHOOK_SECRET?: string
  /** The recurring Starter monthly Price (price_..., $29) that Checkout sells. Subscriptions made before plans are on it. */
  readonly STRIPE_PRICE_ID?: string
  /** The other five recurring Prices. A plan whose Prices are all unset is not offered; an interval whose Price is unset is not offered. */
  readonly STRIPE_PRICE_STARTER_YEARLY?: string
  readonly STRIPE_PRICE_PRO_MONTHLY?: string
  readonly STRIPE_PRICE_PRO_YEARLY?: string
  readonly STRIPE_PRICE_AGENCY_MONTHLY?: string
  readonly STRIPE_PRICE_AGENCY_YEARLY?: string
  /** Workspace ids, comma-separated, that are always entitled and never see billing: the operator's own. */
  readonly BILLING_EXEMPT_WORKSPACES?: string
  /** SMTP server with implicit TLS; smtp.gmail.com when empty. */
  readonly SMTP_HOST?: string
  /** 465 when empty. */
  readonly SMTP_PORT?: string
  /** The account that signs in to the SMTP server, e.g. the Gmail address. */
  readonly SMTP_USER?: string
  /** That account's app password. */
  readonly SMTP_PASSWORD?: string
  /** The web bundle's build id (apps/web/vite.config.ts); empty before a build. Sent to tabs so they can notice a newer deploy. */
  readonly BUILD_ID?: string
  /** Local end-to-end runs only. Enables the fake network. */
  readonly FAKE_PROVIDER_URL?: string
  readonly FAKE_PROVIDER_TIMEOUT_MS?: string
  /** Local end-to-end runs only, and only with FAKE_PROVIDER_URL: a shorter channel lease, in milliseconds. */
  readonly FAKE_CHANNEL_LEASE_MS?: string
  /** Local end-to-end runs only, and only with FAKE_PROVIDER_URL: how long an unconfirmed copy waits before its first look and between looks, in milliseconds (RECONCILE_SETTLE_MS, RECONCILE_EVERY_MS). */
  readonly FAKE_RECONCILE_MS?: string
  /** Local end-to-end runs only, and only with FAKE_PROVIDER_URL: how long an unconfirmed copy is looked at before it ends as failed, in milliseconds (UNCONFIRMED_PATIENCE_MS). */
  readonly FAKE_UNCONFIRMED_PATIENCE_MS?: string
  /** Local end-to-end runs only, and only with FAKE_PROVIDER_URL: how long a failed workspace alarm waits before its first retry, in milliseconds (ALARM_RETRY_MS); each next retry waits twice as long. */
  readonly FAKE_ALARM_RETRY_MS?: string
  /** Local end-to-end runs only, and only with FAKE_PROVIDER_URL: a JSON object that lowers the numbers in ABUSE, and a network's daily cap by its name (apps/worker/src/limits.ts). */
  readonly FAKE_LIMITS?: string
  /** Rate limits per workspace, per minute: every request, and the ones that are not GET or HEAD. Their limits are set where the stack declares them. */
  readonly REQUESTS: RateLimit
  readonly WRITES: RateLimit
  /** Cloudflare Turnstile keys. Sign-up asks for a check only when both are set. */
  readonly TURNSTILE_SECRET_KEY?: string
  readonly TURNSTILE_SITE_KEY?: string
  /** Local cost runs only ("1"): logs a `[meter]` line for every unit Cloudflare would bill (meter.ts). */
  readonly FAKE_METER?: string
}

type Bindings = Env

declare global {
  namespace Cloudflare {
    /** What this Worker is deployed with; workers-types merges the project's declaration into the type of `env`. */
    interface Env extends Bindings {}
  }
}

/** Worker bindings, available at module scope through `cloudflare:workers`. */
export const env: Env = meterBindings(bindings)
