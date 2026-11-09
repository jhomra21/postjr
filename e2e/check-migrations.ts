/**
 * Applies every migration in order to an in-memory SQLite with foreign keys
 * on, like D1, after seeding the data an instance that has already published
 * would hold. Catches migrations that only work on an empty database.
 * Run by specs/migrations.spec.ts. Exits non-zero on failure.
 */
import { Database } from "bun:sqlite"
import { readdirSync, readFileSync } from "node:fs"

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

if (violations.length > 0 || attempts?.n !== 1 || publications?.n !== 1 || images?.n !== 1 || channels?.networks !== "fake,tiktok") {
  console.error("migration check failed", { violations, attempts, publications, images, channels })
  process.exit(1)
}

console.log("migrations keep existing data intact")
