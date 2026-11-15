import { betterAuth, type BetterAuthOptions } from "better-auth"
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api"
import { passkey } from "@better-auth/passkey"
import { captcha } from "better-auth/plugins"
import { ABUSE } from "@postjr/domain/api"
import { isPasswordKey } from "@postjr/domain/password"
import { waitUntil } from "cloudflare:workers"
import { Effect, Predicate, Result, Schema } from "effect"
import { ulid } from "ulid"
import { adoptAccount, deleteAccount, revokeOAuthCredentials } from "./accounts.ts"
import type { Env } from "./env.ts"
import { limits } from "./limits.ts"
import { mailEnabled, resetMail, sendMail, verifyMail } from "./mail.ts"
import { invalidPasswordKey, passwordHasher } from "./password.ts"
import { mcpAuthPlugin, safeAgentRedirect } from "./mcp-auth-options.ts"

/**
 * Callback URLs one registration may list. Factory Droid registers 110 (a hundred loopback ports and its hosted pages);
 * the 32 KiB metadata cap below still bounds the row.
 */
const MAX_CALLBACKS = 128

type Secrets = Pick<Env, "APP_URL" | "BETTER_AUTH_SECRET" | "GITHUB_CLIENT_ID" | "GITHUB_CLIENT_SECRET" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET" | "TURNSTILE_SECRET_KEY" | "TURNSTILE_SITE_KEY" | "FAKE_PROVIDER_URL">

/** Per caller address, an hour: sign-ups, and each of the two routes that send mail to an address someone typed. */
interface MailLimits {
  readonly signUpsPerHour: number
  readonly mailsPerHour: number
}

/** Turnstile checks sign-up only when both keys are set. Local runs verify against the fake network instead of Cloudflare. */
const signUpCaptcha = (env: Secrets) =>
  env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY
    ? [captcha({
        provider: "cloudflare-turnstile",
        secretKey: env.TURNSTILE_SECRET_KEY,
        endpoints: ["/sign-up/email"],
        ...(env.FAKE_PROVIDER_URL && { siteVerifyURLOverride: `${env.FAKE_PROVIDER_URL}/turnstile/siteverify` }),
      })]
    : []

/** Configured social providers allow sign-up as well as sign-in. */
const socialProviders = (env: Secrets) => {
  // Better Auth reads every key it finds, so a provider without credentials is left out, not set to undefined.
  const providers: NonNullable<BetterAuthOptions["socialProviders"]> = {}

  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) providers.github = { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET }

  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) providers.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }

  return providers
}

/**
 * Deleting an account without the password, and adding a passkey, need a
 * session this recent: a password, passkey, GitHub or Google sign-in made
 * just before. Better Auth's own freshness is a day, which would let a stolen
 * session register its own passkey and so get a fresh sign-in at will.
 */
const RECENT_SIGN_IN_MS = 10 * 60 * 1000

const PASSKEY_REGISTRATION = new Set(["/passkey/generate-register-options", "/passkey/verify-registration"])

/** Refuses a signed-in request whose session is older than RECENT_SIGN_IN_MS; the session middleware handles signed-out ones. */
const requireRecentSignIn = async (ctx: Parameters<typeof getSessionFromCtx>[0], action: string) => {
  const session = await getSessionFromCtx(ctx)

  if (session && Date.now() - new Date(session.session.createdAt).getTime() > RECENT_SIGN_IN_MS) {
    throw new APIError("FORBIDDEN", { code: "SIGN_IN_AGAIN", message: `Sign in again, then ${action} within 10 minutes.` })
  }
}

/** The address a verification token is for, read without checking it; Better Auth checks it next. */
const tokenEmail = (token: string | undefined) => {
  if (token === undefined) return null

  try {
    const payload: unknown = JSON.parse(atob(token.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/")))

    return Predicate.hasProperty(payload, "email") && Predicate.isString(payload.email) ? payload.email.toLowerCase() : null
  } catch {
    return null
  }
}

/** Options shared by the Worker and the schema generator (auth.cli.ts). */
export const authOptions = (env: Secrets & Partial<Pick<Env, "DB">>, mail: MailLimits = ABUSE) =>
  ({
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    emailAndPassword: { enabled: true, minPasswordLength: 43, maxPasswordLength: 43, password: passwordHasher(env.BETTER_AUTH_SECRET) },
    plugins: [passkey({ rpID: new URL(env.APP_URL).hostname, rpName: "PostJr", origin: env.APP_URL }), mcpAuthPlugin(env.APP_URL, env.DB), ...signUpCaptcha(env)],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/revoke-sessions") {
          const session = await getSessionFromCtx(ctx)

          if (session) await Effect.runPromise(revokeOAuthCredentials(session.user.id))
        }

        if (ctx.path === "/oauth2/register") {
          // Together with the 1,000-client ceiling this bounds registration
          // metadata to about 32 MiB, not 1,000 arbitrarily large D1 rows.
          if (new TextEncoder().encode(JSON.stringify(ctx.body)).byteLength > 32 * 1024) {
            throw new APIError("BAD_REQUEST", { error: "invalid_client_metadata", error_description: "Client metadata must fit in 32 KiB." })
          }

          const redirects: unknown = ctx.body?.redirect_uris

          if (!Schema.is(Schema.Array(Schema.String))(redirects) || redirects.length === 0 || redirects.length > MAX_CALLBACKS ||
            redirects.some((uri) => uri.length > 2048 || !safeAgentRedirect(uri))) {
            throw new APIError("BAD_REQUEST", { error: "invalid_redirect_uri", error_description: "Register exact HTTPS or loopback HTTP callback URLs." })
          }

          // Ten registrations/hour/IP accommodates reconnects. The atomic D1
          // trigger also caps the instance at 1,000 clients, even across IPs.
          // Unused registrations expire after a day, leaving no permanent spam.
          await env.DB?.prepare(`DELETE FROM oauthClient WHERE "createdAt" < ?1
            AND NOT EXISTS (SELECT 1 FROM oauthConsent WHERE "clientId" = oauthClient."clientId")
            AND NOT EXISTS (SELECT 1 FROM oauthAccessToken WHERE "clientId" = oauthClient."clientId")
            AND NOT EXISTS (SELECT 1 FROM oauthRefreshToken WHERE "clientId" = oauthClient."clientId")`).bind(new Date(Date.now() - 86_400_000).toISOString()).run()
          const count = await env.DB?.prepare("SELECT count(*) AS n FROM oauthClient").first<{ n: number }>()

          if (count && count.n >= 1000) throw new APIError("TOO_MANY_REQUESTS", { error: "temporarily_unavailable", error_description: "Client registration capacity reached." })
        }

        if (ctx.path === "/oauth2/authorize" || ctx.path === "/oauth2/token") {
          const canonical = `${env.APP_URL}/mcp`
          const authorize = ctx.path === "/oauth2/authorize"
          const resource: unknown = authorize ? ctx.query?.resource : ctx.body?.resource

          // Some clients (Codex CLI 0.114) send no resource indicator. /mcp is the only resource this server
          // issues tokens for, so an absent one means it (RFC 8707 lets the server pick a default); any other is refused.
          if (resource === undefined) return { context: authorize ? { query: { ...ctx.query, resource: canonical } } : { body: { ...ctx.body, resource: canonical } } }

          if (resource !== canonical) throw new APIError("BAD_REQUEST", { error: "invalid_target", error_description: "The resource must be this server's /mcp URL." })
        }

        // Anyone can sign up with someone else's address. A verification link
        // therefore only verifies for whoever is signed in to its account: a
        // mail scanner, or the address's owner clicking a link for an account
        // someone else made, must not verify it and open it to GitHub or
        // Google sign-ins with that address.
        if (ctx.path === "/verify-email") {
          const email = tokenEmail(ctx.query?.token)

          if (email === null) return
          const session = await getSessionFromCtx(ctx)

          if (session?.user.email.toLowerCase() !== email) throw ctx.redirect("/settings?error=SIGN_IN_TO_VERIFY")

          return
        }

        if (ctx.path === "/delete-user") {
          if (Predicate.isString(ctx.body?.password)) {
            if (!isPasswordKey(ctx.body.password)) throw invalidPasswordKey()

            return
          }

          return requireRecentSignIn(ctx, "delete the account")
        }

        if (PASSKEY_REGISTRATION.has(ctx.path)) return requireRecentSignIn(ctx, "add the passkey")

        if (ctx.path !== "/sign-up/email" && ctx.path !== "/sign-in/email") return

        if (Predicate.isString(ctx.body?.password) && isPasswordKey(ctx.body.password)) return

        // Missing accounts take the hash path too. Reject malformed sign-ins before
        // that branch so the response never reveals whether an account exists.
        if (ctx.path === "/sign-in/email") throw new APIError("UNAUTHORIZED", {
          code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password",
        })
        throw invalidPasswordKey()
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/change-password") {
          const session = await getSessionFromCtx(ctx)

          if (session) await Effect.runPromise(revokeOAuthCredentials(session.user.id))
        }
      }),
    },
    socialProviders: socialProviders(env),
    // Keep Better Auth's local-email verification requirement to prevent
    // pre-hijacking through password sign-up: a password account links to a
    // GitHub or Google sign-in with its email only once it is verified, which
    // needs mail and a signed-in click (above). Without mail it never links.
    account: { accountLinking: { enabled: true, trustedProviders: ["github", "google"] } },
    // /delete-user checks a password, so it gets the sign-in limit, not the default 100 per 10 seconds.
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: {
        "/delete-user": { window: 10, max: 3 },
        "/oauth2/register": { window: 3600, max: 10 },
        "/sign-up/email": { window: 3600, max: mail.signUpsPerHour },
        "/send-verification-email": { window: 3600, max: mail.mailsPerHour },
        "/request-password-reset": { window: 3600, max: mail.mailsPerHour },
      },
    },
    // OAuth callback errors return to the sign-in page, which shows them, instead of Better Auth's error page.
    onAPIError: { errorURL: "/" },
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      database: { validateSchema: false },
    },
  }) satisfies BetterAuthOptions

/**
 * Password reset and verification mail, when the instance can send it. A
 * reset signs out every session, and the reset page derives the new key in
 * the browser like every other password. Resetting an unverified account
 * proves the inbox and takes the account over from whoever signed it up.
 */
const mailOptions = (options: ReturnType<typeof authOptions>) =>
  mailEnabled()
    ? {
        emailAndPassword: {
          ...options.emailAndPassword,
          revokeSessionsOnPasswordReset: true,
          // Better Auth passes the user as it was before the reset.
          onPasswordReset: async ({ user }: { user: { id: string; emailVerified: boolean } }) => {
            if (user.emailVerified) await Effect.runPromise(revokeOAuthCredentials(user.id))
            else await Effect.runPromise(adoptAccount(user.id))
          },
          sendResetPassword: ({ user, token }: { user: { email: string }; token: string }) => Effect.runPromise(Effect.asVoid(sendMail(resetMail(user.email, token)))),
        },
        emailVerification: {
          sendOnSignUp: true,
          sendVerificationEmail: ({ user, url }: { user: { email: string }; url: string }) => Effect.runPromise(Effect.asVoid(sendMail(verifyMail(user.email, url)))),
        },
      }
    : {}

const SOCIAL = new Set(["github", "google"])

/** Every new account gets a private workspace and its owner membership. */
export const betterAuthFor = (env: Env) => {
  const options = authOptions(env, limits)

  return betterAuth({
    ...options,
    ...mailOptions(options),
    // Mail and other after-response work runs past the response without
    // holding it, so a reset answers alike for known and unknown addresses.
    advanced: { ...options.advanced, backgroundTasks: { handler: waitUntil } },
    database: env.DB,
    user: {
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          const result = await Effect.runPromise(Effect.result(deleteAccount(user.id)))

          if (Result.isFailure(result)) {
            const { failure } = result

            if (Predicate.isTagged(failure, "BadGateway")) throw new APIError("BAD_GATEWAY", { code: "BILLING_NOT_CANCELED", message: failure.message })
            throw new APIError("CONFLICT", { code: "DELETIONS_PENDING", message: failure.message })
          }
        },
      },
    },
    databaseHooks: {
      // One GitHub or Google sign-in per account: linking a second (from Settings, or by signing in with the other one under the same
      // email) is refused, and Better Auth answers it as unable_to_link_account.
      account: {
        create: {
          before: async (account) => {
            if (!SOCIAL.has(account.providerId)) return

            const other = await env.DB.prepare("SELECT 1 FROM account WHERE userId = ?1 AND providerId IN ('github', 'google') AND providerId <> ?2 LIMIT 1")
              .bind(account.userId, account.providerId)
              .first()

            return other === null
          },
        },
      },
      user: {
        create: {
          after: async (user) => {
            const workspaceId = ulid()
            await env.DB.batch([
              env.DB.prepare("INSERT INTO workspace (id, name, created_at) VALUES (?1, ?2, ?3)").bind(workspaceId, "Personal", Date.now()),
              env.DB.prepare("INSERT INTO workspace_member (workspace_id, user_id, role) VALUES (?1, ?2, 'owner')").bind(workspaceId, user.id),
            ])
          },
        },
      },
    },
  })
}

export type Auth = ReturnType<typeof betterAuthFor>
