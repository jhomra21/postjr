/**
 * Local-only persistence checks for mcp-oauth.spec.ts. Failure modes are listed
 * there before implementation. Never prints credentials. Secrets enter on stdin,
 * not the process command line. This has no production route or configuration.
 */
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { Schema } from "effect"

const directory = join(import.meta.dirname, process.env.E2E_STATE_DIR!, ".alchemy/local/d1")
const files = readdirSync(directory, { recursive: true, withFileTypes: true }).filter((file) => file.isFile() && file.name.endsWith(".sqlite") && file.name !== "metadata.sqlite")

const file = files.find((entry) => {
  const db = new Database(join(entry.parentPath, entry.name), { readonly: true })
  const found = db.query("SELECT 1 FROM sqlite_master WHERE name = 'oauthClient'").get()
  db.close()

  return Boolean(found)
})

if (!file) throw new Error("Local OAuth database not found")

const db = new Database(join(file.parentPath, file.name))

db.exec("PRAGMA foreign_keys = ON")

const action = Bun.argv[2]

if (action === "cap-fill") {
  const existing = db.query<{ n: number }, []>("SELECT count(*) AS n FROM oauthClient").get()!.n
  db.transaction(() => {
    for (let index = existing; index < 1000; index++) {
      db.query(`INSERT INTO oauthClient (id, clientId, redirectUris, createdAt) VALUES (?1, ?1, '["https://cap.example/callback"]', ?2)`).run(`e2e-cap-${index}`, new Date().toISOString())
    }
  })()
  let capped = false

  try {
    db.query(`INSERT INTO oauthClient (id, clientId, redirectUris, createdAt) VALUES ('e2e-cap-overflow', 'e2e-cap-overflow', '["https://cap.example/callback"]', ?1)`).run(new Date().toISOString())
  } catch {
    capped = true
  }

  console.log(JSON.stringify({ capped, count: db.query<{ count: number }, []>("SELECT count(*) AS count FROM oauthClient").get()!.count }))
} else if (action === "cap-age") {
  db.query("UPDATE oauthClient SET createdAt = ?1 WHERE id LIKE 'e2e-cap-%'").run(new Date(Date.now() - 86_400_001).toISOString())
  console.log(JSON.stringify({ aged: true }))
} else if (action === "age-unused-consents") {
  db.query(`UPDATE oauthConsent SET createdAt = ?1
    WHERE NOT EXISTS (SELECT 1 FROM oauthAccessToken t WHERE t.clientId = oauthConsent.clientId AND t.userId = oauthConsent.userId AND t.referenceId = oauthConsent.referenceId)
      AND NOT EXISTS (SELECT 1 FROM oauthRefreshToken t WHERE t.clientId = oauthConsent.clientId AND t.userId = oauthConsent.userId AND t.referenceId = oauthConsent.referenceId)`)
    .run(new Date(Date.now() - 86_400_001).toISOString())
  console.log(JSON.stringify({ aged: true }))
} else if (action === "age-consent-tokens") {
  const name = Bun.argv[3]

  if (!name) throw new Error("OAuth client name is required")

  const at = new Date(Date.now() - 31 * 86_400_000).toISOString()
  db.query(`UPDATE oauthAccessToken SET createdAt = ?1 WHERE clientId IN (SELECT clientId FROM oauthClient WHERE name = ?2)`).run(at, name)
  db.query(`UPDATE oauthRefreshToken SET createdAt = ?1 WHERE clientId IN (SELECT clientId FROM oauthClient WHERE name = ?2)`).run(at, name)
  console.log(JSON.stringify({ aged: true }))
} else if (action === "explain-connected-agents") {
  const plan = db.query(`EXPLAIN QUERY PLAN SELECT a.id, c.name, a.createdAt,
    (SELECT MAX(at) FROM (
      SELECT MAX(t.createdAt) AS at FROM oauthAccessToken t INDEXED BY oauthAccessToken_clientId_idx
      WHERE t.clientId = a.clientId AND t.userId = a.userId AND t.referenceId = a.referenceId
      UNION ALL
      SELECT MAX(t.createdAt) FROM oauthRefreshToken t INDEXED BY oauthRefreshToken_clientId_idx
      WHERE t.clientId = a.clientId AND t.userId = a.userId AND t.referenceId = a.referenceId
    )) AS last_used_at
    FROM oauthConsent a JOIN oauthClient c ON c.clientId = a.clientId
    WHERE a.userId = ?1 AND a.referenceId = ?2
    ORDER BY julianday(last_used_at) DESC, a.createdAt DESC, a.id`)
    .all("e2e-user", "e2e-workspace")

  console.log(JSON.stringify(plan))
} else if (action === "count-dead") {
  const count = (table: string) => db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table} WHERE id LIKE 'e2e-dead-%'`).get()!.n
  console.log(JSON.stringify({ access: count("oauthAccessToken"), refresh: count("oauthRefreshToken") }))
} else if (action === "cap-clean") {
  db.query("DELETE FROM oauthClient WHERE id LIKE 'e2e-cap-%'").run()
  console.log(JSON.stringify({ cleaned: true }))
} else {
  const input = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ access: Schema.String, refresh: Schema.String })))(await Bun.stdin.text())
  const access = createHash("sha256").update(input.access).digest("hex")
  const refresh = createHash("sha256").update(input.refresh).digest("hex")

  if (action === "audit") {
    const token = db.query<{ referenceId: string; resources: string; scopes: string }, [string]>("SELECT referenceId, resources, scopes FROM oauthAccessToken WHERE token = ?").get(access)
    const hashedRefresh = Boolean(db.query("SELECT 1 FROM oauthRefreshToken WHERE token = ?").get(refresh))
    const plaintext = Boolean(db.query("SELECT 1 FROM oauthAccessToken WHERE token = ?").get(input.access) || db.query("SELECT 1 FROM oauthRefreshToken WHERE token = ?").get(input.refresh))
    console.log(JSON.stringify({ hashedAccess: Boolean(token), hashedRefresh, plaintext, workspace: token?.referenceId, resources: JSON.parse(token?.resources ?? "[]"), scopes: JSON.parse(token?.scopes ?? "[]") }))
  } else if (action === "wrong-resource") {
    db.query(`UPDATE oauthAccessToken SET resources = '["https://other.example/mcp"]' WHERE token = ?`).run(access)
    console.log(JSON.stringify({ changed: true }))
  } else if (action === "expire-access") {
    db.query("UPDATE oauthAccessToken SET expiresAt = ?1 WHERE token = ?2").run(new Date(Date.now() - 1).toISOString(), access)
    console.log(JSON.stringify({ changed: true }))
  } else if (action === "expire-refresh") {
    db.query("UPDATE oauthRefreshToken SET expiresAt = ?1 WHERE token = ?2").run(new Date(Date.now() - 1).toISOString(), refresh)
    console.log(JSON.stringify({ changed: true }))
  } else if (action === "delete-session") {
    const row = db.query<{ sessionId: string | null }, [string]>("SELECT sessionId FROM oauthRefreshToken WHERE token = ?").get(refresh)

    if (!row) throw new Error("OAuth refresh token not found")

    if (row.sessionId) db.query("DELETE FROM session WHERE id = ?").run(row.sessionId)

    console.log(JSON.stringify({ deleted: Boolean(row.sessionId) }))
  } else if (action === "stored") {
    console.log(JSON.stringify({ access: Boolean(db.query("SELECT 1 FROM oauthAccessToken WHERE token = ?").get(access)), refresh: Boolean(db.query("SELECT 1 FROM oauthRefreshToken WHERE token = ?").get(refresh)) }))
  } else if (action === "age-pair") {
    // Hours from now, negative for the past.
    const at = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ created: Schema.Finite, accessExpires: Schema.Finite, refreshExpires: Schema.Finite, revoked: Schema.NullOr(Schema.Finite) })))(Bun.argv[3])
    const date = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()
    const revoked = at.revoked === null ? null : date(at.revoked)
    db.query("UPDATE oauthAccessToken SET createdAt = ?1, expiresAt = ?2 WHERE token = ?3").run(date(at.created), date(at.accessExpires), access)
    db.query("UPDATE oauthRefreshToken SET createdAt = ?1, expiresAt = ?2, revoked = ?3, rotatedAt = ?3 WHERE token = ?4").run(date(at.created), date(at.refreshExpires), revoked, refresh)
    console.log(JSON.stringify({ aged: true }))
  } else if (action === "fill-dead") {
    // Copies of a grant's token pair that died 60 days ago, so the cleanup needs more than one chunk.
    const died = new Date(Date.now() - 60 * 86_400_000).toISOString()
    const copies = "WITH RECURSIVE i(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM i WHERE n < ?1)"
    const count = Number(Bun.argv[3])
    db.transaction(() => {
      db.query(`${copies} INSERT INTO oauthRefreshToken (id, token, clientId, userId, referenceId, scopes, createdAt, expiresAt)
        SELECT 'e2e-dead-' || i.n, 'e2e-dead-' || i.n, t.clientId, t.userId, t.referenceId, t.scopes, ?2, ?2 FROM i JOIN oauthRefreshToken t ON t.token = ?3`).run(count, died, refresh)
      db.query(`${copies} INSERT INTO oauthAccessToken (id, token, clientId, userId, referenceId, scopes, createdAt, expiresAt, refreshId)
        SELECT 'e2e-dead-' || i.n, 'e2e-dead-' || i.n, t.clientId, t.userId, t.referenceId, t.scopes, ?2, ?2, 'e2e-dead-' || i.n FROM i JOIN oauthAccessToken t ON t.token = ?3`).run(count, died, access)
    })()
    console.log(JSON.stringify({ filled: true }))
  } else if (action === "revocation-fence") {
    const row = db.query<{ clientId: string; userId: string; referenceId: string; sessionId: string }, [string]>("SELECT clientId, userId, referenceId, sessionId FROM oauthAccessToken WHERE token = ?").get(access)!
    db.query("DELETE FROM oauthConsent WHERE clientId = ?1 AND userId = ?2 AND referenceId = ?3").run(row.clientId, row.userId, row.referenceId)

    const fenced = ["oauthAccessToken", "oauthRefreshToken"].map((table) => {
      try {
        db.query(`INSERT INTO ${table} (id, token, clientId, userId, referenceId, sessionId, expiresAt, createdAt, scopes) VALUES ('e2e-revoked', 'not-a-real-token', ?1, ?2, ?3, ?4, ?5, ?5, '["mcp"]')`).run(row.clientId, row.userId, row.referenceId, row.sessionId, new Date().toISOString())

        return false
      } catch {
        return true
      }
    })

    console.log(JSON.stringify({ accessFenced: fenced[0], refreshFenced: fenced[1] }))
  } else {
    throw new Error("Unknown local OAuth check")
  }
}

db.close()
