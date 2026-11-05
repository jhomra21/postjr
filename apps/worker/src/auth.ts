import { betterAuth, type BetterAuthOptions } from "better-auth"
import { APIError } from "better-auth/api"
import { ulid } from "ulid"
import type { Env } from "./env.ts"

type Secrets = Pick<Env, "APP_URL" | "BETTER_AUTH_SECRET" | "GITHUB_CLIENT_ID" | "GITHUB_CLIENT_SECRET" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET">

/**
 * GitHub and Google may create the owner account (the user-create hook in
 * makeAuth refuses everyone after the first), so no per-provider sign-up
 * switch is needed.
 */
const socialProviders = (env: Secrets): BetterAuthOptions["socialProviders"] => ({
  ...(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET ? { github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET } } : {}),
  ...(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } } : {}),
})

/** Options shared by the Worker and the schema generator (auth.cli.ts). */
export const authOptions = (env: Secrets) =>
  ({
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET,
    emailAndPassword: { enabled: true },
    socialProviders: socialProviders(env),
    // An owner who signed up with email and password can later sign in with
    // GitHub or Google under the same email. Both providers verify emails;
    // the owner's local email is never verified because J-Post sends no mail,
    // and sign-up is closed after the owner, so nobody else can pre-register it.
    account: { accountLinking: { enabled: true, trustedProviders: ["github", "google"], requireLocalEmailVerified: false } },
    rateLimit: { enabled: true, storage: "database" },
    // OAuth callback errors return to the sign-in page, which shows them, instead of Better Auth's error page.
    onAPIError: { errorURL: "/" },
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      database: { validateSchema: false },
    },
  }) satisfies BetterAuthOptions

/**
 * J-Post has exactly one owner. The first user creates the workspace;
 * every later sign-up, by form or OAuth, is refused.
 */
export const makeAuth = (env: Env) =>
  betterAuth({
    ...authOptions(env),
    database: env.DB,
    databaseHooks: {
      user: {
        create: {
          before: async () => {
            const row = await env.DB.prepare("SELECT count(*) AS n FROM user").first<{ n: number }>()
            // Without a code, the OAuth callback answers with raw JSON instead of redirecting to errorURL.
            if ((row?.n ?? 0) > 0) throw new APIError("FORBIDDEN", { code: "OWNER_EXISTS", message: "This J-Post instance already has an owner." })
          },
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
