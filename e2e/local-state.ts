/**
 * Reads and adjusts the e2e stack's local D1 and R2 files directly, for checks
 * no endpoint can make:
 *
 *   bun local-state.ts footprint <userId> <workspaceId>   prints every row and R2 object the account still has
 *   bun local-state.ts asset-key <mediaId>                prints the R2 key an uploaded file is stored under
 *   bun local-state.ts age-sessions <email> <minutes>     backdates the account's sessions
 *   bun local-state.ts fail-variant-deletes <on|off>      makes deleting a post's variants fail with a storage error, as a D1 outage would
 */
import { Database } from "bun:sqlite"
import { readdirSync } from "node:fs"
import { join } from "node:path"

const local = join(import.meta.dirname, process.env.E2E_STATE_DIR ?? ".state", ".alchemy", "local")

const sqliteFiles = (dir: string) =>
  readdirSync(join(local, dir), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith(".sqlite") && f.name !== "metadata.sqlite")
    .map((f) => join(f.parentPath, f.name))

/** The database that holds a given table. */
const open = (dir: string, table: string, readonly = true) => {
  for (const file of sqliteFiles(dir)) {
    const db = new Database(file, { readonly })

    if (db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) return db
    db.close()
  }

  throw new Error(`No local ${dir} database has a ${table} table`)
}

const openIfPresent = (dir: string, table: string) => {
  for (const file of sqliteFiles(dir)) {
    const db = new Database(file, { readonly: true })

    if (db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) return db
    db.close()
  }

  return undefined
}

const [command, a, b] = Bun.argv.slice(2)

if (command === "footprint" && a && b) {
  const d1 = open("d1", "workspace")
  const count = (sql: string, ...params: Array<string>) => d1.query<{ n: number }, Array<string>>(sql).get(...params)?.n ?? 0
  const inPosts = "SELECT id FROM post WHERE workspace_id = ?1"
  const inPublications = "SELECT id FROM publication WHERE workspace_id = ?1"
  const r2 = openIfPresent("r2", "_mf_objects")
  let fileCount = 0

  if (r2) {
    fileCount = r2.query<{ n: number }, [string]>("SELECT count(*) n FROM _mf_objects WHERE key LIKE ?1").get(`originals/${b}/%`)?.n ?? 0
    r2.close()
  }

  console.log(JSON.stringify({
    user: count(`SELECT count(*) n FROM "user" WHERE id = ?1`, a),
    session: count(`SELECT count(*) n FROM session WHERE userId = ?1`, a),
    account: count(`SELECT count(*) n FROM account WHERE userId = ?1`, a),
    passkey: count(`SELECT count(*) n FROM passkey WHERE userId = ?1`, a),
    member: count("SELECT count(*) n FROM workspace_member WHERE user_id = ?1 OR workspace_id = ?2", a, b),
    workspace: count("SELECT count(*) n FROM workspace WHERE id = ?1", b),
    channel: count("SELECT count(*) n FROM channel WHERE workspace_id = ?1", b),
    post: count("SELECT count(*) n FROM post WHERE workspace_id = ?1", b),
    variant: count(`SELECT count(*) n FROM post_variant WHERE post_id IN (${inPosts})`, b),
    publication: count("SELECT count(*) n FROM publication WHERE workspace_id = ?1", b),
    attempt: count(`SELECT count(*) n FROM publish_attempt WHERE publication_id IN (${inPublications})`, b),
    media: count("SELECT count(*) n FROM media_asset WHERE workspace_id = ?1", b),
    apiKey: count("SELECT count(*) n FROM api_key WHERE workspace_id = ?1", b),
    oauthState: count("SELECT count(*) n FROM oauth_state WHERE workspace_id = ?1", b),
    files: fileCount,
  }))
} else if (command === "asset-key" && a) {
  const row = open("d1", "media_asset").query<{ r2_key: string }, [string]>("SELECT r2_key FROM media_asset WHERE id = ?1").get(a)
  console.log(JSON.stringify({ key: row?.r2_key ?? null }))
} else if (command === "age-sessions" && a && b) {
  const d1 = open("d1", "session", false)
  const createdAt = new Date(Date.now() - Number(b) * 60_000).toISOString()
  const changed = d1.query(`UPDATE session SET createdAt = ?1 WHERE userId = (SELECT id FROM "user" WHERE email = ?2)`).run(createdAt, a).changes
  console.log(JSON.stringify({ changed }))
} else if (command === "fail-variant-deletes" && (a === "on" || a === "off")) {
  const d1 = open("d1", "post_variant", false)
  d1.run("DROP TRIGGER IF EXISTS e2e_fail_variant_delete")

  if (a === "on") d1.run("CREATE TRIGGER e2e_fail_variant_delete BEFORE DELETE ON post_variant BEGIN SELECT RAISE(ABORT, 'e2e: storage failure'); END")
  console.log(JSON.stringify({ failing: a === "on" }))
} else {
  throw new Error("Usage: bun local-state.ts footprint <userId> <workspaceId> | asset-key <mediaId> | age-sessions <email> <minutes> | fail-variant-deletes <on|off>")
}
