/**
 * Reads and adjusts the e2e stack's local D1 and R2 files directly, for checks no endpoint can make. A spec calls
 * `localState(stateDir())` (the stack's state folder, relative to e2e/) and uses the commands it returns; they open the same
 * SQLite files the Worker has open, and a write waits for the Worker's lock instead of failing with SQLITE_BUSY.
 */
import { createHash } from "node:crypto"
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"

/** SQLite returns text, integers and null for these tables, which have no blob columns. */
export type Row = Record<string, string | number | null>

export interface CloneOptions {
  readonly template: string
  readonly count: number
  readonly prefix: string
  readonly from?: number
  readonly state?: string
  readonly due?: { readonly first: number; readonly step: number }
}

const sqliteFiles = (local: string, dir: string) =>
  readdirSync(join(local, dir), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name.endsWith(".sqlite") && f.name !== "metadata.sqlite")
    .map((f) => join(f.parentPath, f.name))

const connect = (file: string, readOnly: boolean) => {
  const db = new DatabaseSync(file, { readOnly })
  db.exec("PRAGMA busy_timeout = 20000")

  return db
}

// SAFETY: a statement's rows hold the columns it selects; each caller names them and checks the values it uses.
const rows = <T>(db: DatabaseSync, sql: string, ...params: Array<SQLInputValue>) => db.prepare(sql).all(...params) as Array<T>

// SAFETY: as for rows.
const first = <T>(db: DatabaseSync, sql: string, ...params: Array<SQLInputValue>) => db.prepare(sql).get(...params) as T | undefined

const run = (db: DatabaseSync, sql: string, ...params: Array<SQLInputValue>) => Number(db.prepare(sql).run(...params).changes)

const inTransaction = (db: DatabaseSync, body: () => void) => {
  db.exec("BEGIN")

  try {
    body()
    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
const encode = (n: number, length: number) => Array.from({ length }, (_, i) => CROCKFORD[Math.floor(n / 32 ** (length - 1 - i)) % 32]).join("")
const sha256 = (token: string) => createHash("sha256").update(token).digest("hex")

export const localState = (stateDir: string) => {
  const local = join(import.meta.dirname, stateDir, ".alchemy", "local")

  const opened: Array<DatabaseSync> = []

  /** The database that holds a given table, or undefined. It closes when the command that opened it returns. */
  const find = (dir: string, table: string, readOnly: boolean) => {
    for (const file of sqliteFiles(local, dir)) {
      const db = connect(file, readOnly)
      opened.push(db)

      if (first(db, "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?", table)) return db
    }

    return undefined
  }

  /** Runs `body`, then closes every database it opened. */
  const scoped = <R>(body: () => R): R => {
    try {
      return body()
    } finally {
      for (const db of opened.splice(0)) if (db.isOpen) db.close()
    }
  }

  const command =
    <A extends Array<unknown>, R>(run: (...args: A) => R) =>
    (...args: A): R =>
      scoped(() => run(...args))

  const open = (dir: string, table: string, readOnly = true) => {
    const db = find(dir, table, readOnly)

    if (!db) throw new Error(`No local ${dir} database has a ${table} table`)

    return db
  }

  const commands = {
    /** Every row and R2 object an account still has. */
    footprint: (userId: string, workspaceId: string) => {
      const d1 = open("d1", "workspace")
      const count = (sql: string, ...params: Array<string>) => first<{ n: number }>(d1, sql, ...params)?.n ?? 0
      const inPosts = "SELECT id FROM post WHERE workspace_id = ?1"
      const inPublications = "SELECT id FROM publication WHERE workspace_id = ?1"
      const r2 = find("r2", "_mf_objects", true)
      const files = r2 ? (first<{ n: number }>(r2, "SELECT count(*) n FROM _mf_objects WHERE key LIKE ?1", `originals/${workspaceId}/%`)?.n ?? 0) : 0
      const a = userId
      const b = workspaceId

      return {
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
        files,
      }
    },

    /** The R2 key an uploaded file is stored under. */
    assetKey: (mediaId: string) => first<{ r2_key: string }>(open("d1", "media_asset"), "SELECT r2_key FROM media_asset WHERE id = ?1", mediaId)?.r2_key ?? null,

    /** Backdates the account's sessions; answers how many changed. */
    ageSessions: (email: string, minutes: number) =>
      run(open("d1", "session", false), `UPDATE session SET createdAt = ?1 WHERE userId = (SELECT id FROM "user" WHERE email = ?2)`, new Date(Date.now() - minutes * 60_000).toISOString(), email),

    /** Sets the next check of the feeds, and the last one a check's interval before it so a manual check is allowed too, with no alarm armed for it. */
    feedDue: (epochMs: number, feedIds: ReadonlyArray<string>) =>
      run(open("d1", "feed", false), "UPDATE feed SET next_check_at = ?1, last_checked_at = ?1 - 1800000 WHERE id IN (SELECT value FROM json_each(?2))", epochMs, JSON.stringify(feedIds)),

    /** When the weekly media sweep last ran, or null. */
    lastSweep: () => first<{ last_run_at: number }>(open("d1", "maintenance_task"), "SELECT last_run_at FROM maintenance_task WHERE name = 'media_sweep'")?.last_run_at ?? null,

    /** Forgets the weekly media sweep (null: the next maintenance run sweeps) or records it as having run at a time. */
    setSweep: (at: number | null) => {
      const d1 = open("d1", "maintenance_task", false)

      if (at === null) run(d1, "DELETE FROM maintenance_task WHERE name = 'media_sweep'")
      else run(d1, "INSERT INTO maintenance_task (name, last_run_at) VALUES ('media_sweep', ?1) ON CONFLICT (name) DO UPDATE SET last_run_at = ?1", at)
    },

    /** Makes deleting a post's variants fail with a storage error, as a D1 outage would. */
    failVariantDeletes: (on: boolean) => {
      const d1 = open("d1", "post_variant", false)
      d1.exec("DROP TRIGGER IF EXISTS e2e_fail_variant_delete")

      if (on) d1.exec("CREATE TRIGGER e2e_fail_variant_delete BEFORE DELETE ON post_variant BEGIN SELECT RAISE(ABORT, 'e2e: storage failure'); END")
    },

    /** Makes creating a workspace membership fail, as a D1 error during sign-up would. */
    failWorkspaceCreate: (on: boolean) => {
      const d1 = open("d1", "workspace_member", false)
      d1.exec("DROP TRIGGER IF EXISTS e2e_fail_workspace_member")

      if (on) d1.exec("CREATE TRIGGER e2e_fail_workspace_member BEFORE INSERT ON workspace_member BEGIN SELECT RAISE(ABORT, 'e2e: storage failure'); END")
    },

    /** How many workspace memberships the account with this email has. */
    workspaceRows: (email: string) => first<{ n: number }>(open("d1", "workspace_member"), `SELECT count(*) n FROM workspace_member WHERE user_id = (SELECT id FROM "user" WHERE email = ?1)`, email)!.n,

    /** Whether a review link's token is stored only as its SHA-256, and appears in no review column. */
    reviewAudit: (token: string) => {
      const d1 = open("d1", "review_link")
      const stored = first<{ n: number }>(d1, "SELECT count(*) n FROM review_link WHERE token_hash = ?1", sha256(token))!.n
      const everyRow = JSON.stringify(["review_link", "review_comment", "review_hit"].map((table) => rows(d1, `SELECT * FROM ${table}`)))

      return { hashed: stored === 1, plaintext: everyRow.includes(token) }
    },

    /** Moves a review link's expiry into the past; answers how many links changed. */
    reviewExpire: (token: string) => run(open("d1", "review_link", false), "UPDATE review_link SET expires_at = ?1 WHERE token_hash = ?2", Date.now() - 1, sha256(token)),

    /** Inserts `count` comments (kind "comment") or decisions ("approved" or "changes_requested") on the post. */
    reviewFill: (postId: string, kind: "comment" | "approved" | "changes_requested", count: number) => {
      const d1 = open("d1", "review_comment", false)
      const link = first<{ id: string; workspace_id: string }>(d1, "SELECT id, workspace_id FROM review_link WHERE post_id = ?1 LIMIT 1", postId)!

      inTransaction(d1, () => {
        for (let i = 0; i < count; i++)
          run(
            d1,
            "INSERT INTO review_comment (id, workspace_id, post_id, link_id, kind, author, body, revision, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'Filler', '', 1, ?6)",
            crypto.randomUUID().replaceAll("-", "").slice(0, 26).toUpperCase(),
            link.workspace_id,
            postId,
            link.id,
            kind,
            Date.now(),
          )
      })
    },

    /**
     * Copies one post, with its variants and publications, `count` times in one transaction: the way to put hundreds of rows in a list
     * when the test is about reading them, not about creating them. Each copy takes the template's times (so it sorts beside it, after
     * anything saved before the template and before anything saved after), a body of `<prefix> <from + n>`, and an id that rises with n.
     */
    clonePosts: ({ template, count, prefix, from = 0, state, due }: CloneOptions) => {
      const d1 = open("d1", "post", false)
      const rowsOf = (table: string, column: string) => rows<Row>(d1, `SELECT * FROM ${table} WHERE ${column} = ?1`, template)
      const post = rowsOf("post", "id")[0]!
      const variants = rowsOf("post_variant", "post_id")
      const copies = rowsOf("publication", "post_id")

      const insert = (table: string, row: Row) =>
        run(d1, `INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, ...Object.values(row))

      const stamp = encode(Date.now(), 10)
      // A rising counter after random digits: the ids sort in the order they were made, as ULIDs of one run do.
      const newId = (n: number, salt: string) => `${stamp}${salt}${encode(n, 6)}`
      const posts: Array<string> = []
      const publications: Array<string> = []

      inTransaction(d1, () => {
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
      })

      return { posts, publications }
    },

    /**
     * Makes what a screenshot shows repeatable (e2e/specs/hill-climb.spec.ts): every time the server stamped with the real clock moves to
     * a fixed offset from `now` (rows in id order, so ids chosen by the caller give a fixed order), and each channel takes the network its
     * handle maps to.
     */
    hillClimbFreeze: (now: number, { networks, publishing }: { readonly networks: Record<string, string>; readonly publishing: ReadonlyArray<string> }) => {
      const d1 = open("d1", "post", false)
      const minute = 60_000
      const day = 24 * 60 * minute

      inTransaction(d1, () => {
        const ids = (table: string) => rows<{ id: string }>(d1, `SELECT id FROM ${table} ORDER BY id`).map((r) => r.id)

        // Channel and publication ids are random, so every order the app takes from them is replaced by one taken from the handles and post ids.
        Object.entries(networks).forEach(([handle, network], i) =>
          run(d1, "UPDATE channel SET network = ?1, created_at = ?3, updated_at = ?3, last_checked_at = CASE WHEN last_checked_at IS NULL THEN NULL ELSE ?4 END WHERE handle = ?2", network, handle, now - (20 - i) * day, now - 5 * minute))
        ids("post").forEach((id, i) => run(d1, "UPDATE post SET updated_at = ?2, created_at = ?2 - 60 * 60000 WHERE id = ?1", id, now - (i + 1) * 47 * minute))
        run(d1, "UPDATE publication SET updated_at = (SELECT updated_at FROM post WHERE post.id = publication.post_id), created_at = (SELECT created_at FROM post WHERE post.id = publication.post_id)")
        d1.exec("PRAGMA defer_foreign_keys = on")
        rows<{ id: string }>(d1, "SELECT p.id FROM publication p JOIN channel c ON c.id = p.channel_id ORDER BY p.post_id, c.created_at").forEach(({ id }, i) => {
          const next = `01HP${String(i).padStart(22, "0")}`
          run(d1, "UPDATE publish_attempt SET publication_id = ?2 WHERE publication_id = ?1", id, next)
          run(d1, "UPDATE publication SET id = ?2 WHERE id = ?1", id, next)
        })
        run(d1, "UPDATE publication SET state = 'publishing', attempt_id = 'hill-climb', lease_until = ?1 WHERE post_id IN (SELECT value FROM json_each(?2))", now + 3650 * day, JSON.stringify(publishing))
        run(d1, "UPDATE publish_attempt SET started_at = (SELECT updated_at FROM publication WHERE publication.id = publication_id), finished_at = CASE WHEN finished_at IS NULL THEN NULL ELSE (SELECT updated_at FROM publication WHERE publication.id = publication_id) END")
        run(d1, "UPDATE series SET created_at = ?1, updated_at = ?1", now - 3 * day)
        run(d1, "UPDATE review_link SET created_at = ?1, expires_at = ?2", now - 30 * minute, now + 14 * day)
        ids("review_comment").forEach((id, i) => run(d1, "UPDATE review_comment SET created_at = ?2 WHERE id = ?1", id, now - (20 - i) * minute))
        run(d1, "UPDATE api_key SET created_at = ?1", now - 2 * day)
      })
    },

    /** The stored support requests of one workspace, oldest first. */
    supportRows: (workspaceId: string) =>
      rows(open("d1", "support_request"), "SELECT id, user_id AS userId, email, kind, message, page, context, created_at AS createdAt, emailed_at AS emailedAt FROM support_request WHERE workspace_id = ?1 ORDER BY created_at, id", workspaceId),

    /** Fake channels draw as a real network (the demo video's footage) and go back to "fake" while the fake network publishes for them. */
    channelNetwork: (handle: string, network: string) => run(open("d1", "post", false), "UPDATE channel SET network = ?2 WHERE handle = ?1", handle, network),

    /** Gives the account a GitHub or Google sign-in, as a finished OAuth link would. */
    linkProvider: (email: string, providerId: string) => {
      const now = new Date().toISOString()

      return run(open("d1", "account", false), `INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) SELECT ?1, ?2, ?3, id, ?4, ?4 FROM "user" WHERE email = ?5`, crypto.randomUUID(), crypto.randomUUID(), providerId, now, email)
    },
  }

  return {
    /** Runs one statement against the local D1 and answers the rows: for setting up or reading a state no endpoint can reach. */
    sql: <T = Row>(statement: string): Array<T> => scoped(() => rows<T>(open("d1", "workspace", false), statement)),
    footprint: command(commands.footprint),
    assetKey: command(commands.assetKey),
    ageSessions: command(commands.ageSessions),
    feedDue: command(commands.feedDue),
    lastSweep: command(commands.lastSweep),
    setSweep: command(commands.setSweep),
    failVariantDeletes: command(commands.failVariantDeletes),
    failWorkspaceCreate: command(commands.failWorkspaceCreate),
    workspaceRows: command(commands.workspaceRows),
    reviewAudit: command(commands.reviewAudit),
    reviewExpire: command(commands.reviewExpire),
    reviewFill: command(commands.reviewFill),
    clonePosts: command(commands.clonePosts),
    hillClimbFreeze: command(commands.hillClimbFreeze),
    supportRows: command(commands.supportRows),
    channelNetwork: command(commands.channelNetwork),
    linkProvider: command(commands.linkProvider),
  }
}
