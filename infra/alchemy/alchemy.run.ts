import * as Alchemy from "alchemy"
import * as Cloudflare from "@alchemy.run/cloudflare"
import { Config, Effect, Redacted, Schema } from "effect"
import { readFileSync } from "node:fs"
import path from "node:path"
import { ABUSE } from "../../packages/domain/src/abuse.ts"
import { ANALYTICS_CRON, MAINTENANCE_CRON } from "../../packages/domain/src/publication.ts"

const root = path.resolve(import.meta.dirname, "../..")

const webAssetDirectory = process.env.E2E_MAP && process.env.E2E_WEB_ASSET_DIR
  ? process.env.E2E_WEB_ASSET_DIR
  : path.join(root, "apps/web/dist")

const optional = (name: string) => Config.String(name).pipe(Config.withDefault(""))
const optionalSecret = (name: string) => Config.Redacted(name).pipe(Config.withDefault(Redacted.make("")))

/**
 * One Worker serves the SPA, auth, the API and MCP, and consumes the publish
 * queue. A Durable Object per workspace pushes publication changes to open
 * browser tabs and holds the workspace's alarm, which claims each post at its
 * time and checks the workspace's RSS feeds when they are due. Nothing polls:
 * the one cron runs daily for maintenance (including the weekly removal of
 * media nothing names any more) and to re-arm the alarm of every workspace
 * with a due post or feed as a last resort.
 * Values come from .env or the shell; see .env.example.
 */
/**
 * Deploy state lives in .alchemy on this machine, or in the account's
 * Cloudflare state store with ALCHEMY_STATE=cloudflare (copy-state.ts moves a
 * stage there). Local dev and e2e keep the local store, which needs no login.
 */
const state = process.env.ALCHEMY_STATE === "cloudflare" ? Cloudflare.state() : Alchemy.localState()

// The stack name "JPost" and every resource id and name below are frozen from before the PostJr rename: new ids would create new resources and leave the database behind.
export default Alchemy.Stack(
  "JPost",
  { providers: Cloudflare.providers(), state },
  Effect.gen(function* () {
    // Settings for the e2e fake network. Read from the shell like the rest, so a leftover export would reach prod.
    const fake = yield* Config.all({
      FAKE_PROVIDER_URL: optional("FAKE_PROVIDER_URL"),
      FAKE_PROVIDER_TIMEOUT_MS: optional("FAKE_PROVIDER_TIMEOUT_MS"),
      FAKE_CHANNEL_LEASE_MS: optional("FAKE_CHANNEL_LEASE_MS"),
      FAKE_RECONCILE_MS: optional("FAKE_RECONCILE_MS"),
      FAKE_UNCONFIRMED_PATIENCE_MS: optional("FAKE_UNCONFIRMED_PATIENCE_MS"),
      FAKE_ALARM_RETRY_MS: optional("FAKE_ALARM_RETRY_MS"),
      FAKE_METER: optional("FAKE_METER"),
      FAKE_LIMITS: optional("FAKE_LIMITS"),
    })

    // A rate-limit binding's number is fixed when the stack is built, so a local run lowers it here (the Worker reads the rest from FAKE_LIMITS, apps/worker/src/limits.ts).
    const lowered = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Finite)))(fake.FAKE_LIMITS || "{}").pipe(Effect.orDie)

    const leaked = Object.entries(fake).filter(([, value]) => value !== "").map(([name]) => name)
    const stage = yield* Alchemy.Stage
    // Only `alchemy dev` sets ALCHEMY_DEV=true (Cli/commands/dev.js:98). deploy and plan leave it unset (Phase.d.ts:30-36).
    const localOnly = (yield* Alchemy.ALCHEMY_DEV) && stage !== "prod"

    if (!localOnly && leaked.length > 0) {
      return yield* Effect.die(new Error(`Refusing stage ${stage} with the fake network's settings: ${leaked.join(", ")}. They are for alchemy dev on a non-prod stage only. Unset them and try again.`))
    }

    // The web build writes its id beside index.html; the Worker reports it so an open tab can tell it is running an older bundle. Empty before a build: no tab reloads.
    const buildId = yield* Effect.sync(() => {
      try {
        return readFileSync(path.join(webAssetDirectory, "build-id.txt"), "utf8").trim()
      } catch {
        return ""
      }
    })

    const db = yield* Cloudflare.D1.Database("Db", { migrations: path.join(root, "apps/worker/migrations") })
    const media = yield* Cloudflare.R2.Bucket("Media")
    const queue = yield* Cloudflare.Queues.Queue("PublishQueue")

    // Optional custom domain (a zone in this Cloudflare account). With one set, the workers.dev URL is switched off
    // and each APP_REDIRECT_DOMAINS host answers a 301 to it. Without one the Worker stays on workers.dev.
    const appDomain = yield* optional("APP_DOMAIN")
    const redirects = (yield* optional("APP_REDIRECT_DOMAINS")).split(",").map((host) => host.trim()).filter(Boolean)

    const worker = yield* Cloudflare.Worker("Worker", {
      main: path.join(root, "apps/worker/src/index.ts"),
      domain: appDomain ? { name: appDomain, redirects } : undefined,
      workersDev: !appDomain,
      // The local cost meter keeps each request's number in an AsyncLocalStorage (apps/worker/src/meter.ts); no other run has the flag.
      compatibility: { date: "2026-10-01", flags: fake.FAKE_METER === "1" ? ["nodejs_als"] : undefined },
      assets: {
        directory: webAssetDirectory,
        notFoundHandling: "single-page-application",
        // /assets/* so a missing build file is a 404 (apps/worker/src/index.ts), not the app's page under that path's year-long cache.
        runWorkerFirst: ["/api/*", "/v1/*", "/mcp", "/.well-known/*", "/l/*", "/privacy", "/terms", "/data-deletion", "/assets/*"],
      },
      crons: [MAINTENANCE_CRON, ANALYTICS_CRON],
      // The e2e suite runs its own instance on another port.
      dev: { port: Number(process.env.DEV_PORT ?? 1337), strictPort: true },
      env: {
        DB: db,
        MEDIA: media,
        PUBLISH_QUEUE: queue,
        IMAGES: Cloudflare.Images.Images("IMAGES"),
        AI: Cloudflare.Workers.AI(),
        EVENTS: Cloudflare.DurableObject("WorkspaceEvents"),
        // Per workspace, a minute at a time; the count is approximate and per Cloudflare location (apps/worker/src/http.ts).
        REQUESTS: Cloudflare.RateLimit("REQUESTS", { namespaceId: 1001, simple: { limit: lowered.requestsPerMinute ?? ABUSE.requestsPerMinute, period: 60 } }),
        WRITES: Cloudflare.RateLimit("WRITES", { namespaceId: 1002, simple: { limit: lowered.writesPerMinute ?? ABUSE.writesPerMinute, period: 60 } }),
        APP_URL: Config.String("APP_URL"),
        SITE_URL: optional("SITE_URL"),
        BUILD_ID: buildId,
        BETTER_AUTH_SECRET: Config.Redacted("BETTER_AUTH_SECRET"),
        J_POST_MASTER_KEY: Config.Redacted("J_POST_MASTER_KEY"),
        J_POST_MASTER_KEY_PREVIOUS: optional("J_POST_MASTER_KEY_PREVIOUS"),
        GITHUB_CLIENT_ID: optional("GITHUB_CLIENT_ID"),
        GITHUB_CLIENT_SECRET: optional("GITHUB_CLIENT_SECRET"),
        GOOGLE_CLIENT_ID: optional("GOOGLE_CLIENT_ID"),
        GOOGLE_CLIENT_SECRET: optional("GOOGLE_CLIENT_SECRET"),
        META_APPS_LIVE: optional("META_APPS_LIVE"),
        THREADS_APP_ID: optional("THREADS_APP_ID"),
        THREADS_APP_SECRET: optional("THREADS_APP_SECRET"),
        INSTAGRAM_APP_ID: optional("INSTAGRAM_APP_ID"),
        INSTAGRAM_APP_SECRET: optional("INSTAGRAM_APP_SECRET"),
        INSTAGRAM_CONFIG_ID: optional("INSTAGRAM_CONFIG_ID"),
        TIKTOK_CLIENT_KEY: optional("TIKTOK_CLIENT_KEY"),
        TIKTOK_CLIENT_SECRET: optional("TIKTOK_CLIENT_SECRET"),
        TIKTOK_WEBHOOKS: optional("TIKTOK_WEBHOOKS"),
        TIKTOK_INBOX: optional("TIKTOK_INBOX"),
        OPENAI_APPS_CHALLENGE: optional("OPENAI_APPS_CHALLENGE"),
        X_CLIENT_ID: optional("X_CLIENT_ID"),
        X_CLIENT_SECRET: optional("X_CLIENT_SECRET"),
        LINKEDIN_CLIENT_ID: optional("LINKEDIN_CLIENT_ID"),
        LINKEDIN_CLIENT_SECRET: optional("LINKEDIN_CLIENT_SECRET"),
        YOUTUBE_CLIENT_ID: optional("YOUTUBE_CLIENT_ID"),
        YOUTUBE_CLIENT_SECRET: optional("YOUTUBE_CLIENT_SECRET"),
        DISCORD_CLIENT_ID: optional("DISCORD_CLIENT_ID"),
        DISCORD_CLIENT_SECRET: optional("DISCORD_CLIENT_SECRET"),
        DISCORD_BOT_TOKEN: optionalSecret("DISCORD_BOT_TOKEN"),
        TELEGRAM_BOT_TOKEN: optionalSecret("TELEGRAM_BOT_TOKEN"),
        TELEGRAM_WEBHOOK_SECRET: optionalSecret("TELEGRAM_WEBHOOK_SECRET"),
        PINTEREST_CLIENT_ID: optional("PINTEREST_CLIENT_ID"),
        PINTEREST_CLIENT_SECRET: optional("PINTEREST_CLIENT_SECRET"),
        SLACK_CLIENT_ID: optional("SLACK_CLIENT_ID"),
        SLACK_CLIENT_SECRET: optional("SLACK_CLIENT_SECRET"),
        REDDIT_CLIENT_ID: optional("REDDIT_CLIENT_ID"),
        REDDIT_CLIENT_SECRET: optional("REDDIT_CLIENT_SECRET"),
        REDDIT_USERNAME: optional("REDDIT_USERNAME"),
        MAIL_FROM: optional("MAIL_FROM"),
        SUPPORT_EMAIL: optional("SUPPORT_EMAIL"),
        // Billing is off while STRIPE_SECRET_KEY is empty (apps/worker/src/billing.ts).
        STRIPE_SECRET_KEY: optionalSecret("STRIPE_SECRET_KEY"),
        STRIPE_WEBHOOK_SECRET: optionalSecret("STRIPE_WEBHOOK_SECRET"),
        STRIPE_PRICE_ID: optional("STRIPE_PRICE_ID"),
        STRIPE_PRICE_STARTER_YEARLY: optional("STRIPE_PRICE_STARTER_YEARLY"),
        STRIPE_PRICE_PRO_MONTHLY: optional("STRIPE_PRICE_PRO_MONTHLY"),
        STRIPE_PRICE_PRO_YEARLY: optional("STRIPE_PRICE_PRO_YEARLY"),
        STRIPE_PRICE_AGENCY_MONTHLY: optional("STRIPE_PRICE_AGENCY_MONTHLY"),
        STRIPE_PRICE_AGENCY_YEARLY: optional("STRIPE_PRICE_AGENCY_YEARLY"),
        BILLING_EXEMPT_WORKSPACES: optional("BILLING_EXEMPT_WORKSPACES"),
        // Sign-up asks for a Turnstile check only when both are set (apps/worker/src/auth.ts).
        TURNSTILE_SECRET_KEY: optionalSecret("TURNSTILE_SECRET_KEY"),
        TURNSTILE_SITE_KEY: optional("TURNSTILE_SITE_KEY"),
        SMTP_HOST: optional("SMTP_HOST"),
        SMTP_PORT: optional("SMTP_PORT"),
        SMTP_USER: optional("SMTP_USER"),
        SMTP_PASSWORD: optionalSecret("SMTP_PASSWORD"),
        // Only the fake network's settings that are set: a deploy has none, and each empty binding counted toward Workers Free's 64 variables.
        ...Object.fromEntries(Object.entries(fake).filter(([, value]) => value !== "")),

      },
    })

    // Batches of 4 keep a batch under the Free plan's 50 external subrequests
    // per invocation. Concurrency is left to Queues autoscaling; the channel
    // lease in D1 keeps one channel's provider calls from overlapping.
    yield* Cloudflare.Queues.Consumer("PublishConsumer", {
      queueId: queue.queueId,
      scriptName: worker.workerName,
      settings: { batchSize: 4, maxWaitTimeMs: 0, maxRetries: 5, retryDelay: 30 },
    })

    // The public site: a second Worker that only serves apps/site/dist, built by `bun run --cwd apps/site build` (no script is uploaded). Without SITE_DOMAIN it does not exist.
    const siteDomain = yield* optional("SITE_DOMAIN")
    const siteRedirects = (yield* optional("SITE_REDIRECT_DOMAINS")).split(",").map((host) => host.trim()).filter(Boolean)

    const site = siteDomain
      ? yield* Cloudflare.Worker("Site", {
        domain: { name: siteDomain, redirects: siteRedirects },
        workersDev: false,
        compatibility: { date: "2026-10-01" },
        assets: { directory: path.join(root, "apps/site/dist"), notFoundHandling: "404-page" },
      })
      : undefined

    return { url: worker.url, siteUrl: site?.url }
  }),
)
