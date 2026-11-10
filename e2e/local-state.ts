/**
 * Reads and adjusts the e2e stack's local D1 and R2 files directly, for checks
 * no endpoint can make:
 *
 *   bun local-state.ts footprint <userId> <workspaceId>   prints every row and R2 object the account still has
 *   bun local-state.ts asset-key <mediaId>                prints the R2 key an uploaded file is stored under
 *   bun local-state.ts age-sessions <email> <minutes>     backdates the account's sessions
 *   bun local-state.ts feed-due <epochMs> <feedId...>     sets the feeds' next check, with no alarm armed for it, as if the alarm were lost
 *   bun local-state.ts sweep-record <show|none|epochMs> shows, forgets, or sets when the weekly media sweep last ran
 *   bun local-state.ts fail-variant-deletes <on|off>      makes deleting a post's variants fail with a storage error, as a D1 outage would
 *   bun local-state.ts review-audit <token>               whether a review link's token is stored only as its SHA-256, and appears in no review column
 *   bun local-state.ts review-expire <token>              moves the link's expiry into the past
 *   bun local-state.ts review-fill <postId> <kind> <n>    inserts n comments (kind "comment") or decisions (kind "approved" or "changes_requested") on the post
 */
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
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
    reviewLink: count("SELECT count(*) n FROM review_link WHERE workspace_id = ?1", b),
    reviewEntry: count("SELECT count(*) n FROM review_comment WHERE workspace_id = ?1", b),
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
} else if (command === "feed-due" && a) {
  // Sets the next check of the named feeds, and the last one a check's interval before it, so a manual check is allowed too.
  const d1 = open("d1", "feed", false)
  const ids = Bun.argv.slice(4)
  const changed = d1.query(`UPDATE feed SET next_check_at = ?1, last_checked_at = ?1 - 1800000 WHERE id IN (SELECT value FROM json_each(?2))`).run(Number(a), JSON.stringify(ids)).changes
  console.log(JSON.stringify({ changed }))
} else if (command === "sweep-record" && a) {
  // "show" prints when the last media sweep ran; "none" forgets it (the next maintenance run sweeps); a time records it as having run then.
  const d1 = open("d1", "maintenance_task", false)

  if (a === "show") {
    console.log(JSON.stringify({ lastRunAt: d1.query<{ last_run_at: number }, []>("SELECT last_run_at FROM maintenance_task WHERE name = 'media_sweep'").get()?.last_run_at ?? null }))

    process.exit(0)
  }

  if (a === "none") d1.query("DELETE FROM maintenance_task WHERE name = 'media_sweep'").run()
  else d1.query("INSERT INTO maintenance_task (name, last_run_at) VALUES ('media_sweep', ?1) ON CONFLICT (name) DO UPDATE SET last_run_at = ?1").run(Number(a))
  console.log(JSON.stringify({ sweepRecord: a }))
} else if (command === "fail-variant-deletes" && (a === "on" || a === "off")) {
  const d1 = open("d1", "post_variant", false)
  d1.run("DROP TRIGGER IF EXISTS e2e_fail_variant_delete")

  if (a === "on") d1.run("CREATE TRIGGER e2e_fail_variant_delete BEFORE DELETE ON post_variant BEGIN SELECT RAISE(ABORT, 'e2e: storage failure'); END")
  console.log(JSON.stringify({ failing: a === "on" }))
} else if (command === "review-audit" && a) {
  const d1 = open("d1", "review_link")
  const hash = createHash("sha256").update(a).digest("hex")
  const stored = d1.query<{ n: number }, [string]>("SELECT count(*) n FROM review_link WHERE token_hash = ?1").get(hash)!.n
  const everyRow = JSON.stringify(["review_link", "review_comment", "review_hit"].map((table) => d1.query(`SELECT * FROM ${table}`).all()))
  console.log(JSON.stringify({ hashed: stored === 1, plaintext: everyRow.includes(a) }))
} else if (command === "review-expire" && a) {
  const d1 = open("d1", "review_link", false)
  const changed = d1.query("UPDATE review_link SET expires_at = ?1 WHERE token_hash = ?2").run(Date.now() - 1, createHash("sha256").update(a).digest("hex")).changes
  console.log(JSON.stringify({ changed }))
} else if (command === "review-fill" && a && b && Bun.argv[5]) {
  const d1 = open("d1", "review_comment", false)
  const link = d1.query<{ id: string; workspace_id: string }, [string]>("SELECT id, workspace_id FROM review_link WHERE post_id = ?1 LIMIT 1").get(a)!
  const insert = d1.query("INSERT INTO review_comment (id, workspace_id, post_id, link_id, kind, author, body, revision, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'Filler', '', 1, ?6)")

  d1.transaction(() => {
    for (let i = 0; i < Number(Bun.argv[5]); i++) insert.run(crypto.randomUUID().replaceAll("-", "").slice(0, 26).toUpperCase(), link.workspace_id, a, link.id, b, Date.now())
  })()
  console.log(JSON.stringify({ filled: Number(Bun.argv[5]) }))
} else {
  throw new Error("Usage: bun local-state.ts footprint <userId> <workspaceId> | asset-key <mediaId> | age-sessions <email> <minutes> | feed-due <epochMs> <feedId...> | sweep-record <show|none|epochMs> | fail-variant-deletes <on|off> | review-audit <token> | review-expire <token> | review-fill <postId> <kind> <n>")
}
