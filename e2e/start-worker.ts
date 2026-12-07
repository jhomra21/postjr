import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { SMTP_ACCOUNT } from "./fake/smtp.ts"
import { fakeSettings } from "./fake-settings.ts"
import { smtpPort } from "./ports.ts"
import { stopProcessTree } from "./process-tree.ts"

const here = import.meta.dirname
const root = resolve(here, "..")
const [stateArg, port, mode] = Bun.argv.slice(2)

if (!stateArg || !port) throw new Error("Usage: bun start-worker.ts <state-dir> <port> [keep]")

const state = resolve(here, stateArg)

if (mode !== "keep") rmSync(state, { recursive: true, force: true })

mkdirSync(state, { recursive: true })

const masterKey = resolve(state, ".master-key")

if (!existsSync(masterKey)) writeFileSync(masterKey, randomBytes(32).toString("base64"))

// Set only by a test of master key rotation.
const previousKey = resolve(state, ".previous-master-key")

const emptyEnv = resolve(state, ".empty-env")

writeFileSync(emptyEnv, "")

const OUT_OF_REACH = 1_000_000

const unreachableLimits = {
  ...Object.fromEntries(
    ["requestsPerMinute", "writesPerMinute", "postsPerDay", "postsPerDayNoPlan", "postsWaiting", "uploadsPerDay", "apiKeys", "signUpsPerHour", "mailsPerHour", "xPerDay", "xPerDayTrial", "youtubePerDay", "youtubePerDayTrial", "pinterestPerDay", "pinterestPerDayTrial",
      "fake", "bluesky", "mastodon", "threads", "instagram", "tiktok", "x", "linkedin", "youtube", "discord", "telegram", "pinterest", "slack"].map((name) => [name, OUT_OF_REACH]),
  ),
  uploadBytesPerDay: 1e13,
  uploadBytesPerDayNoPlan: 1e13,
}

const cli = resolve(root, "infra/alchemy/node_modules/alchemy/bin/cli.js")

const log = createWriteStream(resolve(state, "dev.log"), { flags: "a" })

const forward = (chunk: Buffer) => {
  process.stdout.write(chunk)
  log.write(chunk)
}

const child = spawn("bun", [
  cli,
  "dev",
  "--no-input",
  "--env-file",
  emptyEnv,
  "--stage",
  process.env.STAGE ?? "e2e",
  resolve(root, "infra/alchemy/alchemy.run.ts"),
], {
  cwd: state,
  env: {
    ...process.env,
    NO_COLOR: "1",
    FORCE_COLOR: "0",
    // Always the local state store, even where deploys use Cloudflare's (docs/handoff.md).
    ALCHEMY_STATE: "",
    DEV_PORT: port,
    APP_URL: `http://localhost:${port}`,
    // The legal pages' address; the app's /privacy and /terms answer 301 to it (legal-links.spec.ts).
    SITE_URL: "https://site.postjr.test",
    BETTER_AUTH_SECRET: "e2e-only-secret-not-for-production-use",
    J_POST_MASTER_KEY: readFileSync(masterKey, "utf8").trim(),
    J_POST_MASTER_KEY_PREVIOUS: existsSync(previousKey) ? readFileSync(previousKey, "utf8").trim() : "",
    ...fakeSettings(process.env),
    // The suite shares workspaces and addresses across parallel tests, so every limit is out of reach unless abuse-limits.spec.ts starts an instance with its own E2E_LIMITS.
    // Not with the fake network cleared: a stack without it must start as production does, and alchemy refuses FAKE_LIMITS there.
    FAKE_LIMITS: process.env.FAKE_PROVIDER_URL === "" ? "" : (process.env.E2E_LIMITS ?? JSON.stringify(unreachableLimits)),
    // Sign-up asks for no check unless abuse-limits.spec.ts starts an instance with Turnstile's test keys.
    TURNSTILE_SECRET_KEY: process.env.E2E_TURNSTILE_SECRET_KEY ?? "",
    TURNSTILE_SITE_KEY: process.env.E2E_TURNSTILE_SITE_KEY ?? "",
    // Billing is off unless billing.spec.ts starts an instance with the E2E_ values, so a key in the shell never turns it on for the suite.
    STRIPE_SECRET_KEY: process.env.E2E_STRIPE_SECRET_KEY ?? "",
    STRIPE_WEBHOOK_SECRET: process.env.E2E_STRIPE_WEBHOOK_SECRET ?? "",
    STRIPE_PRICE_ID: process.env.E2E_STRIPE_PRICE_ID ?? "",
    STRIPE_PRICE_STARTER_YEARLY: process.env.E2E_STRIPE_PRICE_STARTER_YEARLY ?? "",
    STRIPE_PRICE_PRO_MONTHLY: process.env.E2E_STRIPE_PRICE_PRO_MONTHLY ?? "",
    STRIPE_PRICE_PRO_YEARLY: process.env.E2E_STRIPE_PRICE_PRO_YEARLY ?? "",
    STRIPE_PRICE_AGENCY_MONTHLY: process.env.E2E_STRIPE_PRICE_AGENCY_MONTHLY ?? "",
    STRIPE_PRICE_AGENCY_YEARLY: process.env.E2E_STRIPE_PRICE_AGENCY_YEARLY ?? "",
    BILLING_EXEMPT_WORKSPACES: process.env.E2E_BILLING_EXEMPT_WORKSPACES ?? "",
    // Meta's networks are live here; networks.spec.ts starts an instance with "false" to see "Awaiting approval".
    META_APPS_LIVE: process.env.META_APPS_LIVE ?? "true",
    // Every network is approved here unless networks-in-review.spec.ts starts an instance with these.
    NETWORKS_IN_REVIEW: process.env.E2E_NETWORKS_IN_REVIEW ?? "",
    REVIEW_WORKSPACES: process.env.E2E_REVIEW_WORKSPACES ?? "",
    // Networks that need the owner's developer app talk to the fake network's copy of their API.
    THREADS_APP_ID: "fake-threads-app",
    THREADS_APP_SECRET: "fake-threads-secret",
    INSTAGRAM_APP_ID: "fake-instagram-app",
    INSTAGRAM_APP_SECRET: "fake-instagram-secret",
    INSTAGRAM_CONFIG_ID: "fake-instagram-config",
    TIKTOK_CLIENT_KEY: "fake-tiktok-key",
    TIKTOK_CLIENT_SECRET: "fake-tiktok-secret",
    // Only tiktok-webhook.spec.ts starts an instance that expects TikTok's events; the others poll fast.
    TIKTOK_WEBHOOKS: process.env.E2E_TIKTOK_WEBHOOKS ?? "",
    TIKTOK_INBOX: "true",
    // Off on the main stack, like the real app before TikTok audits it; tiktok-reads.spec.ts starts an instance with it on.
    TIKTOK_AUDITED: process.env.E2E_TIKTOK_AUDITED ?? "",
    // Off on the main stack, like a deployment that has not added the scopes; tiktok-reads.spec.ts starts an instance with it on.
    TIKTOK_READS: process.env.E2E_TIKTOK_READS ?? "",
    OPENAI_APPS_CHALLENGE: "e2e-openai-challenge-token",
    X_CLIENT_ID: "fake-x-client",
    X_CLIENT_SECRET: "fake-x-secret",
    LINKEDIN_CLIENT_ID: "fake-linkedin-client",
    LINKEDIN_CLIENT_SECRET: "fake-linkedin-secret",
    YOUTUBE_CLIENT_ID: "fake-youtube-client",
    YOUTUBE_CLIENT_SECRET: "fake-youtube-secret",
    DISCORD_CLIENT_ID: "fake-discord-client",
    DISCORD_CLIENT_SECRET: "fake-discord-secret",
    DISCORD_BOT_TOKEN: "fake-discord-bot-token",
    TELEGRAM_BOT_TOKEN: "fake-telegram-token",
    TELEGRAM_WEBHOOK_SECRET: "fake-telegram-secret",
    PINTEREST_CLIENT_ID: "fake-pinterest-app",
    PINTEREST_CLIENT_SECRET: "fake-pinterest-secret",
    SLACK_CLIENT_ID: "fake-slack-client",
    SLACK_CLIENT_SECRET: "fake-slack-secret",
    // The fake network answers image generation for every model; ai-images.spec.ts starts an instance with "" to see the install without the key.
    GEMINI_API_KEY: process.env.E2E_GEMINI_API_KEY ?? "fake-gemini-key",
    // Mail goes to the fake network's SMTP server beside its HTTP port.
    MAIL_FROM: "PostJr <auth@postjr.test>",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtpPort(Number(process.env.FAKE_PROVIDER_URL?.match(/:(\d+)$/)?.[1] ?? 4311))),
    SMTP_USER: SMTP_ACCOUNT.user,
    SMTP_PASSWORD: SMTP_ACCOUNT.password,
  },
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
})

child.stdout?.on("data", forward)

child.stderr?.on("data", forward)

let stopping = false

const stop = async () => {
  if (stopping) return
  stopping = true

  if (child.pid) await stopProcessTree(child.pid)
  log.end()
  process.exitCode = 0
}

process.on("SIGTERM", stop)

process.on("SIGINT", stop)

if (process.platform !== "win32") process.on("SIGHUP", stop)

child.on("exit", (code) => {
  if (!stopping) {
    log.end()
    process.exitCode = code ?? 1
  }
})
