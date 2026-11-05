import { betterAuth, type BetterAuthOptions } from "better-auth"
import { APIError, createAuthMiddleware } from "better-auth/api"
import { passkey } from "@better-auth/passkey"
import { isPasswordKey } from "@j-post/domain/password"
import { ulid } from "ulid"
import type { Env } from "./env.ts"
import { invalidPasswordKey, passwordHasher } from "./password.ts"

type Secrets = Pick<Env, "APP_URL" | "BETTER_AUTH_SECRET" | "GITHUB_CLIENT_ID" | "GITHUB_CLIENT_SECRET" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET">

/** Configured social providers allow sign-up as well as sign-in. */
const socialProviders = (env: Secrets): BetterAuthOptions["socialProviders"] => ({
  ...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? { github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET } } : {}),
  ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } } : {}),
})

/** Options shared by the Worker and the schema generator (auth.cli.ts). */
export const authOptions = (env: Secrets) =>
  ({
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    emailAndPassword: { enabled: true, minPasswordLength: 43, maxPasswordLength: 43, password: passwordHasher(env.BETTER_AUTH_SECRET) },
    plugins: [passkey({ rpID: new URL(env.APP_URL).hostname, rpName: "J-Post", origin: env.APP_URL })],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email" && ctx.path !== "/sign-in/email") return
        if (typeof ctx.body?.password === "string" && isPasswordKey(ctx.body.password)) return
        // Missing accounts take the hash path too. Reject malformed sign-ins before
        // that branch so the response never reveals whether an account exists.
        if (ctx.path === "/sign-in/email") throw new APIError("UNAUTHORIZED", {
          code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password",
        })
        throw invalidPasswordKey()
      }),
    },
    socialProviders: socialProviders(env),
    // Keep Better Auth's local-email verification requirement to prevent
    // pre-hijacking through password sign-up. J-Post sends no mail, so password
    // accounts stay unverified and cannot auto-link; verified social accounts can.
    account: { accountLinking: { enabled: true, trustedProviders: ["github", "google"] } },
    rateLimit: { enabled: true, storage: "database" },
    // OAuth callback errors return to the sign-in page, which shows them, instead of Better Auth's error page.
    onAPIError: { errorURL: "/" },
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      database: { validateSchema: false },
    },
  }) satisfies BetterAuthOptions

/** Every new account gets a private workspace and its owner membership. */
export const makeAuth = (env: Env) =>
  betterAuth({
    ...authOptions(env),
    database: env.DB,
    databaseHooks: {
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

export type Auth = ReturnType<typeof makeAuth>
