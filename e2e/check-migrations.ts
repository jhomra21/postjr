/**
 * Applies every migration in order to an in-memory SQLite with foreign keys
 * on, like D1, after seeding the data an instance that has already published
 * would hold. Catches migrations that only work on an empty database.
 * Run by `bun run check` (the migrations step). Exits non-zero on failure.
 */
import { Database } from "bun:sqlite"
import { readdirSync, readFileSync } from "node:fs"
import { ORPHAN_ASSETS_SQL } from "../apps/worker/src/media-sweep.ts"
import { BY_STATE_SQL, LIVE_SQL, NOT_STARTED_SQL } from "../apps/worker/src/publisher/held.ts"

const dir = `${import.meta.dirname}/../apps/worker/migrations`
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()
const db = new Database(":memory:")

db.exec("PRAGMA foreign_keys = ON")

/** Seeds rows into the tables that exist after each migration, so later ones run against real data. */
const seed = new Map([
  ["0002_core.sql", `
    INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u1', 'Owner', 'o@example.com', 0, 0, 0);
    INSERT INTO workspace (id, name, created_at) VALUES ('w1', 'Personal', 0);
    INSERT INTO workspace_member (workspace_id, user_id, role) VALUES ('w1', 'u1', 'owner');
    INSERT INTO channel (id, workspace_id, network, external_id, handle, credentials_ct, status, created_at, updated_at)
      VALUES ('c1', 'w1', 'fake', 'x1', 'alice', x'01', 'active', 0, 0);
    INSERT INTO post (id, workspace_id, body, created_at, updated_at) VALUES ('p1', 'w1', 'hello', 0, 0);
    INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, attempt_count, created_at, updated_at)
      VALUES ('pub1', 'w1', 'p1', 'c1', 1, '{"text":"hello","images":[]}', 0, 'published', 1, 0, 0);
    INSERT INTO publish_attempt (id, publication_id, idempotency_key, started_at, finished_at, outcome)
      VALUES ('a1', 'pub1', 'k1', 0, 1, 'published');
    INSERT INTO media_asset (id, workspace_id, r2_key, mime, bytes, width, height, sha256, created_at)
      VALUES ('m1', 'w1', 'originals/w1/abc', 'image/png', 10, 2, 2, 'abc', 0);
    INSERT INTO media_rendition (asset_id, profile, r2_key, mime, bytes, width, height)
      VALUES ('m1', 'bsky', 'renditions/m1/bsky', 'image/jpeg', 5, 2, 2);`],
  ["0011_tiktok.sql", `
    INSERT INTO channel (id, workspace_id, network, external_id, handle, credentials_ct, status, created_at, updated_at)
      VALUES ('c2', 'w1', 'tiktok', 'open-1', '@bob', x'01', 'active', 0, 0);`],
  // Group members cascade from channel, so a rebuild of channel (0032) must put them back.
  ["0013_channel_group.sql", `
    INSERT INTO channel_group (id, workspace_id, name, position, write_token, created_at, updated_at) VALUES ('g1', 'w1', 'Everyone', 0, 't', 0, 0);
    INSERT INTO channel_group_member (group_id, channel_id, position) VALUES ('g1', 'c1', 0), ('g1', 'c2', 1);`],
  ["0032_linkedin.sql", `
    INSERT INTO channel (id, workspace_id, network, external_id, handle, credentials_ct, status, created_at, updated_at)
      VALUES ('c3', 'w1', 'linkedin', 'sub-1', 'Carol', x'01', 'active', 0, 0);`],
  ["0046_youtube.sql", `
    INSERT INTO channel (id, workspace_id, network, external_id, handle, credentials_ct, status, created_at, updated_at)
      VALUES ('c4', 'w1', 'youtube', 'UC-1', '@dave', x'01', 'active', 0, 0);`],
  ["0049_more_networks.sql", `
    INSERT INTO channel (id, workspace_id, network, external_id, handle, credentials_ct, status, created_at, updated_at)
      VALUES ('c5', 'w1', 'pinterest', 'pin-1', 'erin', x'01', 'active', 0, 0);`],
])

for (const file of files) {
  // D1 applies each migration file atomically.
  db.transaction(() => db.exec(readFileSync(`${dir}/${file}`, "utf8")))()

  const rows = seed.get(file)

  if (rows) db.exec(rows)
  console.log(`applied ${file}`)
}

const violations = db.query("PRAGMA foreign_key_check").all()
const attempts = db.query<{ n: number }, []>("SELECT count(*) AS n FROM publish_attempt").get()
const publications = db.query<{ n: number }, []>("SELECT count(*) AS n FROM publication").get()
const images = db.query<{ n: number }, []>("SELECT count(*) AS n FROM media_asset WHERE kind = 'image' AND sha256 = 'abc'").get()
const channels = db.query<{ networks: string }, []>("SELECT group_concat(network, ',') AS networks FROM (SELECT network FROM channel ORDER BY id)").get()
const members = db.query<{ n: number }, []>("SELECT count(*) AS n FROM channel_group_member").get()
const workspaceName = db.query<{ name: string }, []>("SELECT name FROM workspace WHERE id = 'w1'").get()

if (violations.length > 0 || attempts?.n !== 1 || publications?.n !== 1 || images?.n !== 1 || members?.n !== 2 || channels?.networks !== "fake,tiktok,linkedin,youtube,pinterest" || workspaceName?.name !== "Owner's workspace") {
  console.error("migration check failed", { violations, attempts, publications, images, members, channels, workspaceName })
  process.exit(1)
}

console.log("migrations keep existing data intact")

/** What SQLite says it will do for a query, one line per step. */
const planOf = (sql: string) => db.query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail)

// The lists the API serves read a workspace's rows in order, from an index, instead of sorting every row of every workspace.
const lists = {
  "posts by last edit": "SELECT * FROM post WHERE workspace_id = 'w1' ORDER BY updated_at DESC, id DESC LIMIT 51 OFFSET 0",
  "posts after a cursor": "SELECT * FROM post WHERE workspace_id = 'w1' AND (updated_at, id) < (5, 'p1') ORDER BY updated_at DESC, id DESC LIMIT 51",
  "publications by due time, any state": "SELECT * FROM publication WHERE workspace_id = 'w1' ORDER BY due_at DESC, id DESC LIMIT 101 OFFSET 0",
  "publications after a cursor": "SELECT * FROM publication WHERE workspace_id = 'w1' AND (due_at, id) < (5, 'pub1') ORDER BY due_at DESC, id DESC LIMIT 101",
  "a publication's attempts": "SELECT * FROM publish_attempt WHERE publication_id = 'pub1' ORDER BY started_at",
  "a user's workspace": "SELECT workspace_id FROM workspace_member WHERE user_id = 'u1'",
}

const unindexed = Object.entries(lists).filter(([, sql]) => planOf(sql).some((step) => step.includes("TEMP B-TREE") || step.startsWith("SCAN")))

if (unindexed.length > 0) {
  console.error("lists that sort or scan a whole table", Object.fromEntries(unindexed.map(([name, sql]) => [name, planOf(sql)])))
  process.exit(1)
}

console.log("lists read an index in order")

// Reads that would otherwise grow with other workspaces, or with the workspace's whole history: each names the index that holds only its rows.
const seeks = {
  "due copies, every workspace": ["SELECT id FROM publication WHERE state = 'scheduled' AND due_at <= 5 ORDER BY due_at LIMIT 25", "publication_due"],
  "due copies, one workspace": [`SELECT id FROM publication WHERE state = 'scheduled' AND due_at <= 5 AND ${BY_STATE_SQL} AND workspace_id = 'w1' ORDER BY due_at LIMIT 25`, "publication_workspace_state (workspace_id=? AND state=? AND due_at<?)"],
  "expired copies, every workspace": ["SELECT id FROM publication WHERE state IN ('processing', 'unconfirmed') AND state = 'unconfirmed' AND unconfirmed_since <= 5", "publication_check"],
  "expired copies, one workspace": [`SELECT id FROM publication WHERE state IN ('processing', 'unconfirmed') AND state = 'unconfirmed' AND unconfirmed_since <= 5 AND ${BY_STATE_SQL} AND workspace_id = 'w1'`, "publication_workspace_state (workspace_id=? AND state=?)"],
  "a workspace's leases": ["SELECT id FROM publication WHERE state IN ('claimed', 'publishing') AND lease_until < 5 AND +workspace_id = 'w1'", "publication_lease"],
  "scheduled deadlines": ["SELECT workspace_id, MIN(due_at) FROM publication WHERE state = 'scheduled' GROUP BY +workspace_id", "publication_due"],
  "an account's due numbers": ["SELECT id FROM publication WHERE channel_id = 'c1' AND metrics_due_at <= 5 ORDER BY metrics_due_at LIMIT 100", "publication_channel_metrics (channel_id=? AND metrics_due_at<?)"],
  "a post's copies on one account": ["SELECT id FROM publication WHERE post_id = 'p1' AND channel_id = 'c1' AND state = 'failed'", "publication_post (post_id=? AND channel_id=?)"],
  "every copy of a page's posts": ["SELECT post_id, MIN(due_at) FROM publication WHERE post_id IN (SELECT value FROM json_each('[]')) GROUP BY post_id", "publication_post (post_id=?)"],
  "whether a newer copy replaced one": ["SELECT EXISTS (SELECT 1 FROM publication n WHERE n.post_id = p.post_id AND n.channel_id = p.channel_id AND (n.created_at, n.id) > (p.created_at, p.id)) FROM publication p", "COVERING INDEX publication_post (post_id=? AND channel_id=? AND created_at>?)"],
  "the newer copy that replaced an inbox draft": ["SELECT (SELECT n.id FROM publication n WHERE p.state = 'published' AND p.inbox = 1 AND n.post_id = p.post_id AND n.channel_id = p.channel_id AND (n.created_at, n.id) > (p.created_at, p.id) AND n.state IN ('published', 'scheduled') ORDER BY n.created_at, n.id LIMIT 1) FROM publication p", "publication_post (post_id=? AND channel_id=? AND created_at>?)"],
  "a workspace's copies in a few states": [`SELECT id, +due_at AS due FROM publication WHERE ${BY_STATE_SQL} AND workspace_id = 'w1' AND state IN (SELECT value FROM json_each('["failed"]')) ORDER BY due DESC, id DESC LIMIT 101`, "publication_workspace_state (workspace_id=? AND state=?)"],
  "copies by id": ["SELECT p.id FROM json_each('[]') j CROSS JOIN publication p ON p.id = j.value WHERE p.workspace_id = 'w1'", "sqlite_autoindex_publication_1 (id=?)"],
  "most of a workspace's accounts": ["SELECT c.id FROM channel c LEFT JOIN mastodon_instance m ON m.domain = c.instance_domain WHERE c.workspace_id = 'w1' AND instr('[]', c.id) > 0", "sqlite_autoindex_channel_2 (workspace_id=?)"],
  "accounts by id": ["SELECT c.id FROM json_each('[]') j CROSS JOIN channel c ON c.id = j.value WHERE c.workspace_id = 'w1'", "sqlite_autoindex_channel_1 (id=?)"],
  "accounts' follower days": ["SELECT d.followers FROM json_each('[]') j CROSS JOIN channel_daily d ON d.channel_id = j.value WHERE d.day >= 'a' AND d.day <= 'b'", "(channel_id=? AND day>? AND day<?)"],
  "the copies of a page's posts, each post read once": ["SELECT p.id FROM json_each('[]') j CROSS JOIN post o ON o.id = j.value CROSS JOIN publication p ON p.post_id = o.id WHERE p.revision = o.revision", "publication_post (post_id=?)"],
  "a post's waiting copies": [`UPDATE publication SET state = 'cancelled' WHERE post_id = 'p1' AND ${LIVE_SQL} AND ${NOT_STARTED_SQL}`, "publication_live (post_id=?)"],
  "the copies a save replaces": ["UPDATE publication SET state = 'cancelled' WHERE id IN (SELECT value FROM json_each('[]')) AND state IN ('scheduled', 'failed')", "sqlite_autoindex_publication_1 (id=?)"],
  "most of a post's waiting copies, updated in place": [`UPDATE publication SET revision = 2 WHERE post_id = 'p1' AND ${LIVE_SQL} AND state = 'scheduled' AND instr('[]', id) > 0`, "publication_live (post_id=?)"],
  "a few of a post's waiting copies, updated in place": ["UPDATE publication SET revision = 2 FROM json_each('[]') kept WHERE publication.id = kept.value AND +post_id = 'p1' AND state = 'scheduled'", "sqlite_autoindex_publication_1 (id=?)"],
  "whether an account of a save was disconnected": ["SELECT NOT EXISTS (SELECT 1 FROM channel WHERE workspace_id = 'w1' AND status = 'disconnected' AND id IN (SELECT value FROM json_each('[]')))", "channel_disconnected (workspace_id=?)"],
  "the posts with a copy waiting on an account": ["UPDATE post SET mutation_token = 't' WHERE id IN (SELECT post_id FROM publication WHERE channel_id = 'c1' AND state = 'scheduled')", "publication_channel_metrics (channel_id=?)"],
  "the posts of a series with a waiting copy": [`UPDATE post SET mutation_token = 't' WHERE id IN (SELECT post_id FROM publication WHERE ${NOT_STARTED_SQL} AND post_id IN (SELECT id FROM post WHERE series_id = 's1'))`, "post_series_index (series_id=?)"],
  "a workspace's API keys": ["SELECT id FROM api_key WHERE workspace_id = 'w1' AND revoked_at IS NULL ORDER BY created_at DESC", "api_key_workspace (workspace_id=?)"],
} as const

const unsought = Object.entries(seeks).filter(([, [sql, index]]) => !planOf(sql).some((step) => step.includes(index)))

if (unsought.length > 0) {
  console.error("reads that left their index", Object.fromEntries(unsought.map(([name, [sql, index]]) => [name, { expected: index, plan: planOf(sql) }])))
  process.exit(1)
}

console.log("reads of a few rows seek them")

// The weekly sweep builds the set of named assets once; a lookup per candidate asset over every post and publication would not finish on a large instance.
const correlated = planOf(ORPHAN_ASSETS_SQL).filter((step) => step.includes("CORRELATED"))

if (correlated.length > 0) {
  console.error("the orphan sweep rescans posts and publications for each asset", correlated)
  process.exit(1)
}

db.exec(`
  INSERT INTO workspace (id, name, created_at) VALUES ('w2', 'Another', 0);
  INSERT INTO media_asset (id, workspace_id, kind, r2_key, mime, bytes, width, height, sha256, created_at) VALUES
    ('orphan', 'w1', 'image', 'originals/w1/orphan', 'image/png', 1, 1, 1, 's1', 0),
    ('inmedia', 'w1', 'image', 'originals/w1/inmedia', 'image/png', 1, 1, 1, 's2', 0),
    ('oncanvas', 'w1', 'image', 'originals/w1/oncanvas', 'image/png', 1, 1, 1, 's3', 0),
    ('insnapshot', 'w1', 'image', 'originals/w1/insnapshot', 'image/png', 1, 1, 1, 's4', 0),
    ('invideo', 'w1', 'video', 'originals/w1/invideo', 'video/mp4', 1, 1, 1, 's5', 0),
    ('inthread', 'w1', 'image', 'originals/w1/inthread', 'image/png', 1, 1, 1, 's7', 0),
    ('onaccount', 'w1', 'image', 'originals/w1/onaccount', 'image/png', 1, 1, 1, 's8', 0),
    ('initems', 'w1', 'image', 'originals/w1/initems', 'image/png', 1, 1, 1, 's9', 0),
    ('elsewhere', 'w2', 'image', 'originals/w2/elsewhere', 'image/png', 1, 1, 1, 's1', 0),
    ('young', 'w1', 'image', 'originals/w1/young', 'image/png', 1, 1, 1, 's6', 20);
  INSERT INTO post (id, workspace_id, body, media_json, canvas_json, created_at, updated_at) VALUES
    ('p2', 'w1', 'media', '[{"assetId":"inmedia","alt":"x"}]', '[]', 0, 0),
    ('p3', 'w1', 'canvas', '[]', '[{"assetId":"oncanvas","x":0,"y":0,"w":1,"h":1,"z":0}]', 0, 0);
  UPDATE post SET thread_json = '[{"body":"","media":[{"assetId":"inthread","alt":"x"}]}]' WHERE id = 'p3';
  INSERT INTO post_variant (post_id, channel_id, body, media_json, settings_json) VALUES ('p2', 'c1', NULL, '[{"assetId":"onaccount","alt":"x"}]', '{}');
  INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, attempt_count, created_at, updated_at) VALUES
    ('pub2', 'w1', 'p1', 'c1', 1, '{"text":"t","images":[{"key":"originals/w1/insnapshot","alt":"x"}]}', 0, 'published', 1, 0, 0),
    ('pub3', 'w1', 'p1', 'c1', 1, '{"text":"t","images":[],"video":{"key":"originals/w1/invideo"}}', 0, 'published', 1, 0, 0),
    ('pub5', 'w1', 'p1', 'c1', 1, '{"text":"t","images":[],"thread":[{"text":"","images":[],"items":[{"key":"originals/w1/initems"}]}]}', 0, 'published', 1, 0, 0);`)

// m1 comes from the seed above: old, and named by nothing.
const removed = db.query<{ r2_key: string }, [number, number, string]>(ORPHAN_ASSETS_SQL).all(10, 100, "w1").map((r) => r.r2_key).sort()

if (removed.join() !== "originals/w1/abc,originals/w1/orphan") {
  console.error("the orphan sweep removed the wrong assets", removed)
  process.exit(1)
}

console.log("the orphan sweep removes only what nothing names, from one workspace")

// A claim must replace its post's mutation token in the same statement. No other transition may: a cancel replaces it itself, in the same batch.
db.exec(`
  UPDATE post SET mutation_token = 'before' WHERE id = 'p1';
  INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, created_at, updated_at)
    VALUES ('pub4', 'w1', 'p1', 'c1', 1, '{"text":"t","images":[]}', 0, 'scheduled', 0, 0);`)

const tokenOf = () => db.query<{ t: string }, []>("SELECT mutation_token AS t FROM post WHERE id = 'p1'").get()?.t

db.exec("UPDATE publication SET state = 'cancelled' WHERE id = 'pub4'")

const afterCancel = tokenOf()

db.exec("UPDATE publication SET state = 'scheduled' WHERE id = 'pub4'; UPDATE publication SET state = 'claimed', claim_token = 'c', lease_until = 1 WHERE id = 'pub4'")

const afterClaim = tokenOf()

if (afterCancel !== "before" || afterClaim === "before") {
  console.error("a claim must replace the post's mutation token, and nothing else may", { afterCancel, afterClaim })
  process.exit(1)
}

console.log("a claim fences its post")

// A row must hold what its state needs: a claimed one its token, a publishing one its attempt, an unconfirmed one its next look.
const refused = (sql: string) => {
  try {
    db.exec(sql)

    return false
  } catch {
    return true
  }
}

const rows = [
  "UPDATE publication SET state = 'claimed', claim_token = NULL, lease_until = 1 WHERE id = 'pub4'",
  "UPDATE publication SET state = 'publishing', claim_token = NULL, lease_until = 1, attempt_id = NULL WHERE id = 'pub4'",
  "UPDATE publication SET state = 'unconfirmed', claim_token = NULL, lease_until = NULL, next_check_at = NULL WHERE id = 'pub4'",
  "UPDATE publication SET deletion = 'pending', deletion_requested_at = NULL WHERE id = 'pub4'",
]

if (!rows.every(refused)) {
  console.error("the publication table accepted a row that does not hold what its state needs")
  process.exit(1)
}

console.log("a publication row holds what its state needs")

// Channels that existed before the credential version start at 0, and a new one cannot omit it.
const versions = db.query<{ v: number }, []>("SELECT credential_version AS v FROM channel ORDER BY id").all().map((r) => r.v)

if (versions.join() !== "0,0,0,0,0") {
  console.error("channels that predate the credential version must start at 0", versions)
  process.exit(1)
}

console.log("existing channels start at credential version 0")
