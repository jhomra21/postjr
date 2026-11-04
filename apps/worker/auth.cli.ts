// Schema generator config only: `bun run auth:schema`. The Worker uses src/auth.ts.
import { Database } from "bun:sqlite"
import { betterAuth } from "better-auth"
import { authOptions } from "./src/auth.ts"

export const auth = betterAuth({
  ...authOptions({ APP_URL: "http://localhost", BETTER_AUTH_SECRET: "schema-generation-only-secret-000000" }),
  database: new Database(":memory:"),
})
