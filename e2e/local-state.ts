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
 *   bun local-state.ts fail-workspace-create <on|off>   makes creating a workspace membership fail, as a D1 error during sign-up would
 *   bun local-state.ts workspace-rows <email>             how many workspace memberships the account has
 *   bun local-state.ts review-audit <token>               whether a review link's token is stored only as its SHA-256, and appears in no review column
 *   bun local-state.ts review-expire <token>              moves the link's expiry into the past
 *   bun local-state.ts review-fill <postId> <kind> <n>    inserts n comments (kind "comment") or decisions (kind "approved" or "changes_requested") on the post
 *   bun local-state.ts clone-posts <json>                 copies a post, with its variants and publications, many times: {template, count, prefix, from?, state?, due?: {first, step}}
 *   bun local-state.ts sql <statement>                    runs one statement on the local D1 and prints the rows it answers
 *   bun local-state.ts hill-climb-freeze <epochMs> <json> fixes the server's stamped times and the channels' networks for e2e/specs/hill-climb.spec.ts
 *   bun local-state.ts support-rows <workspaceId>         prints the workspace's stored support requests
 *   bun local-state.ts channel-network <handle> <network> sets the network a channel draws as, for e2e/specs/demo-video.spec.ts
 *   bun local-state.ts link-provider <email> <providerId> gives the account a GitHub or Google sign-in, as a finished OAuth link would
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

/** The Worker has the same files open and writes to them, so a write here waits for its lock instead of failing with SQLITE_BUSY. */
const connect = (file: string, readonly: boolean) => {
  const db = new Database(file, { readonly })
  db.run("PRAGMA busy_timeout = 20000")

  return db
}

/** The database that holds a given table. */
const open = (dir: string, table: string, readonly = true) => {
  for (const file of sqliteFiles(dir)) {
    const db = connect(file, readonly)

    if (db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) return db
    db.close()
  }

  throw new Error(`No local ${dir} database has a ${table} table`)
}

const openIfPresent = (dir: string, table: string) => {
  for (const file of sqliteFiles(dir)) {
    const db = connect(file, true)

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
    series: count("SELECT count(*) n FROM series WHERE workspace_id = ?1", b),
    group: count("SELECT count(*) n FROM channel_group WHERE workspace_id = ?1", b),
    groupMember: count("SELECT count(*) n FROM channel_group_member WHERE group_id IN (SELECT id FROM channel_group WHERE workspace_id = ?1)", b),
    feed: count("SELECT count(*) n FROM feed WHERE workspace_id = ?1", b),
    feedItem: count("SELECT count(*) n FROM feed_item WHERE feed_id IN (SELECT id FROM feed WHERE workspace_id = ?1)", b),
    webhook: count("SELECT count(*) n FROM webhook_endpoint WHERE workspace_id = ?1", b),
    webhookDelivery: count("SELECT count(*) n FROM webhook_delivery WHERE workspace_id = ?1", b),
    subscription: count("SELECT count(*) n FROM subscription WHERE workspace_id = ?1", b),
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
} else if (command === "fail-workspace-create" && (a === "on" || a === "off")) {
  const d1 = open("d1", "workspace_member", false)
  d1.run("DROP TRIGGER IF EXISTS e2e_fail_workspace_member")

  if (a === "on") d1.run("CREATE TRIGGER e2e_fail_workspace_member BEFORE INSERT ON workspace_member BEGIN SELECT RAISE(ABORT, 'e2e: storage failure'); END")
  console.log(JSON.stringify({ failing: a === "on" }))
} else if (command === "workspace-rows" && a) {
  // How many workspace memberships the account with this email has.
  console.log(JSON.stringify({ members: open("d1", "workspace_member").query<{ n: number }, [string]>(`SELECT count(*) n FROM workspace_member WHERE user_id = (SELECT id FROM "user" WHERE email = ?1)`).get(a)!.n }))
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
} else if (command === "clone-posts" && a) {
  // Copies one post, with its variants and publications, `count` times in one transaction: the way to put hundreds of rows in a list
  // when the test is about reading them, not about creating them. Each copy takes the template's times (so it sorts beside it, after
  // anything saved before the template and before anything saved after), a body of `<prefix> <from + n>`, and an id that rises with n.
  // SAFETY: the argument is written by clonePosts in e2e/support.ts, the only caller, in this shape.
  const { template, count, prefix, from = 0, state, due } = JSON.parse(a) as { template: string; count: number; prefix: string; from?: number; state?: string; due?: { first: number; step: number } }
  const d1 = open("d1", "post", false)

  // SQLite returns text, integers and null for these tables, which have no blob columns.
  type Row = Record<string, string | number | null>

  const rowsOf = (table: string, column: string) => d1.query<Row, [string]>(`SELECT * FROM ${table} WHERE ${column} = ?1`).all(template)
  const post = rowsOf("post", "id")[0]!
  const variants = rowsOf("post_variant", "post_id")
  const copies = rowsOf("publication", "post_id")

  const insert = (table: string, row: Row) =>
    d1.query(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row))

  const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
  const encode = (n: number, length: number) => Array.from({ length }, (_, i) => CROCKFORD[Math.floor(n / 32 ** (length - 1 - i)) % 32]).join("")
  const stamp = encode(Date.now(), 10)
  // A rising counter after random digits: the ids sort in the order they were made, as ULIDs of one run do.
  const newId = (n: number, salt: string) => `${stamp}${salt}${encode(n, 6)}`
  const posts: Array<string> = []
  const publications: Array<string> = []

  d1.transaction(() => {
    for (let n = 0; n < count; n++) {
      const id = newId(n, "P000000000")
      const body = `${prefix} ${from + n}`
      posts.push(id)
      insert("post", { ...post, id, body, mutation_key: null, mutation_token: null })

      for (const variant of variants) insert("post_variant", { ...variant, post_id: id })

      for (const copy of copies) {
        const publication = newId(n, "C000000000")
        publications.push(publication)
        insert("publication", {
          ...copy,
          id: publication,
          post_id: id,
          state: state ?? copy.state ?? null,
          due_at: due ? due.first + n * due.step : copy.due_at ?? null,
          snapshot_json: String(copy.snapshot_json).replaceAll(JSON.stringify(post.body).slice(1, -1), JSON.stringify(body).slice(1, -1)),
        })
      }
    }
  })()
  console.log(JSON.stringify({ posts, publications }))
} else if (command === "sql" && a) {
  // Runs one statement against the local D1 and prints the rows it answers: for setting up or reading a state no endpoint can reach.
  console.log(JSON.stringify(open("d1", "workspace", false).query(a).all()))
} else if (command === "hill-climb-freeze" && a && b) {
  // Makes what a screenshot shows repeatable: every time the server stamped with the real clock moves to a fixed offset from `now`
  // (rows in id order, so ids chosen by the caller give a fixed order), and each channel takes the network its handle maps to.
  const now = Number(a)
  // SAFETY: the argument is written by e2e/specs/hill-climb.spec.ts, the only caller, in this shape.
  const { networks, publishing } = JSON.parse(b) as { networks: Record<string, string>; publishing: Array<string> }
  const d1 = open("d1", "post", false)
  const minute = 60_000
  const day = 24 * 60 * minute

  d1.transaction(() => {
    const ids = (table: string) => d1.query<{ id: string }, []>(`SELECT id FROM ${table} ORDER BY id`).all().map((r) => r.id)

    // Channel and publication ids are random, so every order the app takes from them is replaced by one taken from the handles and post ids.
    Object.entries(networks).forEach(([handle, network], i) =>
      d1.query("UPDATE channel SET network = ?1, created_at = ?3, updated_at = ?3, last_checked_at = CASE WHEN last_checked_at IS NULL THEN NULL ELSE ?4 END WHERE handle = ?2").run(network, handle, now - (20 - i) * day, now - 5 * minute))
    ids("post").forEach((id, i) => d1.query("UPDATE post SET updated_at = ?2, created_at = ?2 - 60 * 60000 WHERE id = ?1").run(id, now - (i + 1) * 47 * minute))
    d1.query("UPDATE publication SET updated_at = (SELECT updated_at FROM post WHERE post.id = publication.post_id), created_at = (SELECT created_at FROM post WHERE post.id = publication.post_id)").run()
    d1.run("PRAGMA defer_foreign_keys = on")
    d1.query<{ id: string }, []>("SELECT p.id FROM publication p JOIN channel c ON c.id = p.channel_id ORDER BY p.post_id, c.created_at").all().forEach(({ id }, i) => {
      const next = `01HP${String(i).padStart(22, "0")}`
      d1.query("UPDATE publish_attempt SET publication_id = ?2 WHERE publication_id = ?1").run(id, next)
      d1.query("UPDATE publication SET id = ?2 WHERE id = ?1").run(id, next)
    })
    d1.query("UPDATE publication SET state = 'publishing', attempt_id = 'hill-climb', lease_until = ?1 WHERE post_id IN (SELECT value FROM json_each(?2))").run(now + 3650 * day, JSON.stringify(publishing))
    d1.query("UPDATE publish_attempt SET started_at = (SELECT updated_at FROM publication WHERE publication.id = publication_id), finished_at = CASE WHEN finished_at IS NULL THEN NULL ELSE (SELECT updated_at FROM publication WHERE publication.id = publication_id) END").run()
    d1.query("UPDATE series SET created_at = ?1, updated_at = ?1").run(now - 3 * day)
    d1.query("UPDATE review_link SET created_at = ?1, expires_at = ?2").run(now - 30 * minute, now + 14 * day)
    ids("review_comment").forEach((id, i) => d1.query("UPDATE review_comment SET created_at = ?2 WHERE id = ?1").run(id, now - (20 - i) * minute))
    d1.query("UPDATE api_key SET created_at = ?1").run(now - 2 * day)
  })()
  console.log(JSON.stringify({ frozen: now }))
} else if (command === "support-rows" && a) {
  // The stored support requests of one workspace, oldest first.
  console.log(JSON.stringify(open("d1", "support_request").query("SELECT id, user_id AS userId, email, kind, message, page, context, created_at AS createdAt, emailed_at AS emailedAt FROM support_request WHERE workspace_id = ?1 ORDER BY created_at, id").all(a)))
} else if (command === "channel-network" && a && b) {
  // Fake channels draw as a real network (the demo video's footage) and go back to "fake" while the fake network publishes for them.
  open("d1", "post", false).query("UPDATE channel SET network = ?2 WHERE handle = ?1").run(a, b)
  console.log(JSON.stringify({ handle: a, network: b }))
} else if (command === "link-provider" && a && b) {
  const d1 = open("d1", "account", false)
  const now = new Date().toISOString()
  d1.query(`INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) SELECT ?1, ?2, ?3, id, ?4, ?4 FROM "user" WHERE email = ?5`).run(crypto.randomUUID(), crypto.randomUUID(), b, now, a)
  console.log(JSON.stringify({ linked: b }))
} else {
  throw new Error("Usage: bun local-state.ts footprint <userId> <workspaceId> | asset-key <mediaId> | age-sessions <email> <minutes> | feed-due <epochMs> <feedId...> | sweep-record <show|none|epochMs> | fail-variant-deletes <on|off> | fail-workspace-create <on|off> | workspace-rows <email> | review-audit <token> | review-expire <token> | review-fill <postId> <kind> <n> | clone-posts <json> | sql <statement> | hill-climb-freeze <epochMs> <json> | support-rows <workspaceId> | channel-network <handle> <network> | link-provider <email> <providerId>")
}
