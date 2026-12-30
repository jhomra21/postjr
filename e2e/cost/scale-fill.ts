/**
 * The synthetic data of the scale test (scale.ts), written straight into the local D1 file: other workspaces with about
 * 90 days of history, and the two probes' own history. One generator makes both, so a probe's rows look like everyone
 * else's and are identical at every size. Publication snapshots are copied from rows the Worker itself wrote.
 */
import { Database } from "bun:sqlite"
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { fakeCredentials } from "../../packages/providers/src/fake.ts"

const DAY = 86_400_000
const HOUR = 3_600_000
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

/** When each published copy is read again, as the fake network's history uses it (the real networks' first six reads). */
const READS = [HOUR, 6 * HOUR, DAY, 3 * DAY, 7 * DAY, 30 * DAY]

export const SHARED_CLIENTS = 50
export const LARGE_TOKENS_EACH = 20_000

/** Access tokens (and refresh tokens) one agent user renews in 30 days: 8 a day. */
export const AGENT_TOKENS_EACH = 240

export const openD1 = (state: string) => {
  const root = join(state, ".alchemy", "local", "d1")

  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".sqlite") || entry.name === "metadata.sqlite") continue
    const db = new Database(join(entry.parentPath, entry.name))
    db.exec("PRAGMA busy_timeout = 60000")

    if (db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workspace'").get()) return db
    db.close()
  }

  throw new Error(`no local D1 database under ${root}`)
}

/** A 26-character ULID in SQL: ten characters of `ms`, then a hash and `seq`, so ids are unique and sort by time. */
const ulidSql = (ms: string, seq: string) => {
  const char = (value: string, shift: number) => `substr('${CROCKFORD}', ((${value}) >> ${shift} & 31) + 1, 1)`
  const time = Array.from({ length: 10 }, (_, i) => char(ms, 5 * (9 - i)))
  const hash = Array.from({ length: 8 }, (_, i) => char(`(${seq}) * 2654435761`, 3 * (7 - i)))
  const tail = Array.from({ length: 8 }, (_, i) => char(seq, 5 * (7 - i)))

  return `(${[...time, ...hash, ...tail].join(" || ")})`
}

/** 0 to 999, stable for a number and a salt. */
const roll = (seq: string, salt: number) => `((((${seq}) + ${salt * 7919}) * 2654435761 % 4294967296) / 4096 % 1000)`

const iso = (ms: string) => `strftime('%Y-%m-%dT%H:%M:%fZ', (${ms}) / 1000.0, 'unixepoch')`

const series = (name: string, to: string) => `${name}(k) AS (SELECT 0 UNION ALL SELECT k + 1 FROM ${name} WHERE k + 1 < ${to})`

export interface Probe {
  readonly name: "small" | "large"
  readonly workspaceId: string
  readonly userId: string
}

export interface Fill {
  readonly workspaces: number
  readonly now: number
  readonly masterKey: string
  readonly probes: ReadonlyArray<Probe>
  /** The workspace whose Worker-written rows are the templates. */
  readonly template: string
}

const PROBE_DATA = {
  small: { past: 7, scheduled: 3, copies: 2, media: 2, orphans: 0, days: 5 },
  large: { past: 4_800, scheduled: 200, copies: 3, media: 2_000, orphans: 0, days: 365 },
}

const seal = async (key: CryptoKey, keyId: number, plaintext: string, scope: string) => {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(scope) }, key, new TextEncoder().encode(plaintext)))
  const out = new Uint8Array(17 + sealed.length)
  out[0] = 1
  new DataView(out.buffer).setUint32(1, keyId)
  out.set(iv, 5)
  out.set(sealed, 17)

  return out
}

/** The tables of the schema and how many rows each holds. */
export const rowCounts = (db: Database) =>
  Object.fromEntries(
    db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name != 'd1_migrations' ORDER BY name").all()
      .map(({ name }) => [name, db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM "${name}"`).get()!.n]),
  )

export const fill = async (db: Database, { workspaces, now, masterKey, probes, template }: Fill) => {
  db.exec("PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -1000000; PRAGMA foreign_keys = OFF")

  const snapshot = (media: boolean) =>
    db.query<{ s: string }, [string]>(`SELECT snapshot_json AS s FROM publication WHERE workspace_id = ?1 AND state = 'published' AND (json_array_length(snapshot_json, '$.images') > 0) = ${Number(media)}`).get(template)?.s

  const textSnapshot = snapshot(false)
  const imageSnapshot = snapshot(true)

  if (!textSnapshot || !imageSnapshot) throw new Error("the template workspace has no published text and image copies")

  const step = (name: string, work: () => void) => {
    const from = Date.now()
    db.transaction(work)()
    console.log(`  fill ${name}: ${((Date.now() - from) / 1000).toFixed(1)} s`)
  }

  step("workspaces", () => {
    // n 1..workspaces are other people; the probes follow. `past` is posts already due, `copies` 0 means 1 to 3 at random.
    db.exec(`CREATE TEMP TABLE w (n INTEGER PRIMARY KEY, ws TEXT, user TEXT, probe TEXT, past INTEGER, scheduled INTEGER, copies INTEGER, channels INTEGER, media INTEGER, orphans INTEGER, days INTEGER)`)
    db.query(`WITH RECURSIVE ${series("s", "?1")}
      INSERT INTO w SELECT k + 1, ${ulidSql("?2 - 90 * 86400000 + k", "k + 1")}, 'syn-user-' || (k + 1), NULL,
        CASE WHEN ${roll("k", 1)} < 10 THEN 900 WHEN ${roll("k", 1)} < 110 THEN 270 ELSE 60 END, 2 + k % 2, 0, 3, 30, 5, 90 FROM s`).run(workspaces, now)

    probes.forEach((probe, i) => {
      const data = PROBE_DATA[probe.name]
      db.query("INSERT INTO w VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)")
        .run(workspaces + 1 + i, probe.workspaceId, probe.userId, probe.name, data.past, data.scheduled, data.copies, probe.name === "large" ? 6 : 3, data.media, data.orphans, data.days)
    })

    db.query(`INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt)
      SELECT user, 'Person ' || n, 'person' || n || '@synthetic.example', 1, ${iso("?1 - 90 * 86400000")}, ${iso("?1 - 90 * 86400000")} FROM w WHERE probe IS NULL`).run(now)
    db.query(`INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt)
      SELECT 'syn-account-' || n, user, 'credential', user, hex(randomblob(48)), ${iso("?1 - 90 * 86400000")}, ${iso("?1 - 90 * 86400000")} FROM w WHERE probe IS NULL`).run(now)
    db.query(`INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, ipAddress, userAgent, userId)
      SELECT 'syn-session-' || n, ${iso("?1 + 6 * 86400000")}, 'syn-token-' || n || '-' || hex(randomblob(12)), ${iso("?1 - 86400000")}, ${iso("?1 - 86400000")}, '10.0.0.1', 'Mozilla/5.0 (synthetic)', user FROM w WHERE probe IS NULL`).run(now)
    db.query(`INSERT INTO rateLimit (id, key, count, lastRequest) SELECT 'syn-rate-' || n, '10.' || (n / 256) || '.' || (n % 256) || '.1|/sign-in/email', 1, ?1 - n * 1000 FROM w WHERE probe IS NULL`).run(now)
    db.query(`INSERT INTO workspace (id, name, created_at) SELECT ws, 'Person ' || n || '''s workspace', ?1 - 90 * 86400000 + n FROM w WHERE probe IS NULL`).run(now)
    db.exec(`INSERT INTO workspace_member (workspace_id, user_id, role) SELECT ws, user, 'owner' FROM w WHERE probe IS NULL`)
    db.query(`INSERT INTO subscription (workspace_id, stripe_customer_id, stripe_subscription_id, status, current_period_end, trial_used, event_created, updated_at, reconciled_at, price_id)
      SELECT ws, 'cus_syn_' || n, 'sub_syn_' || n, 'active', ?1 + 20 * 86400000, 1, ?1 - 10 * 86400000, ?1 - 10 * 86400000, ?1, 'price_fake_29' FROM w WHERE probe IS NULL`).run(now)
    db.query(`INSERT INTO api_key (id, workspace_id, name, prefix, hash, created_at, last_used_at)
      SELECT ${ulidSql("?1 - 30 * 86400000", "n")}, ws, 'Script', 'jp_' || substr(ws, 19), lower(hex(randomblob(32))), ?1 - 30 * 86400000, ?1 - 86400000 FROM w WHERE probe IS NULL AND ${roll("n", 2)} < 100`).run(now)
  })

  step("channels", () => db.exec("CREATE TEMP TABLE c (n INTEGER, c INTEGER, id TEXT, PRIMARY KEY (n, c))"))

  const key = Uint8Array.from(atob(masterKey), (ch) => ch.charCodeAt(0))
  const keyId = new DataView(await crypto.subtle.digest("SHA-256", key)).getUint32(0)
  const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"])

  db.query(`WITH RECURSIVE ${series("s", "3")} INSERT INTO c SELECT w.n, s.k, ${ulidSql("?1 - 89 * 86400000 + w.n", "w.n * 8 + s.k")} FROM w, s WHERE w.probe IS NULL`).run(now)
  const fresh = db.query<{ n: number; ws: string; id: string; c: number }, []>("SELECT c.n, w.ws, c.id, c.c FROM c JOIN w ON w.n = c.n").all()
  const sealed = await Promise.all(fresh.map((row) => seal(aes, keyId, JSON.stringify(fakeCredentials(`syn-${row.n}-${row.c}`)), `${row.ws}|${row.id}|credentials`)))

  const insertChannel = db.query(`INSERT INTO channel (id, workspace_id, network, external_id, handle, display_name, credentials_ct, status, last_checked_at, created_at, updated_at)
    VALUES (?1, ?2, 'fake', ?3, ?4, ?5, ?6, 'active', ?7, ?8, ?8)`)

  step("channel rows", () => {
    fresh.forEach((row, i) => insertChannel.run(row.id, row.ws, `syn-${row.n}-${row.c}`, `syn${row.n}channel${row.c}`, `Person ${row.n}`, sealed[i]!, now, now - 89 * DAY + row.n))
    // The probes' channels were connected through the API.
    db.exec(`INSERT INTO c SELECT w.n, row_number() OVER (PARTITION BY w.n ORDER BY channel.created_at, channel.id) - 1, channel.id FROM w JOIN channel ON channel.workspace_id = w.ws WHERE w.probe IS NOT NULL`)
    db.query(`WITH RECURSIVE ${series("d", "365")}
      INSERT INTO channel_daily (channel_id, day, followers) SELECT c.id, date(?1 / 1000 - (d.k + 1) * 86400, 'unixepoch'), 100 + c.n % 900 + d.k % 7 FROM c JOIN w ON w.n = c.n JOIN d ON d.k < w.days`).run(now)
    db.query(`INSERT INTO channel_group (id, workspace_id, name, position, write_token, created_at, updated_at)
      SELECT ${ulidSql("?1 - 60 * 86400000", "n")}, ws, 'Launch accounts', 0, 'syn', ?1 - 60 * 86400000, ?1 - 60 * 86400000 FROM w WHERE ${roll("n", 3)} < 200 OR probe IS NOT NULL`).run(now)
    db.exec("INSERT INTO channel_group_member (group_id, channel_id, position) SELECT g.id, c.id, c.c FROM channel_group g JOIN w ON w.ws = g.workspace_id JOIN c ON c.n = w.n AND c.c < 2")
  })

  step("media", () => {
    db.exec("CREATE TEMP TABLE m (n INTEGER, i INTEGER, id TEXT, key TEXT, PRIMARY KEY (n, i))")
    db.query(`WITH RECURSIVE ${series("s", "2000")}
      INSERT INTO m SELECT w.n, s.k, ${ulidSql("?1 - w.days * 86400000 + s.k * 1000", "w.n * 4096 + s.k")}, 'syn/' || w.ws || '/' || s.k || '.jpg' FROM w JOIN s ON s.k < w.media + w.orphans`).run(now)
    db.query(`INSERT INTO media_asset (id, workspace_id, kind, r2_key, mime, bytes, width, height, sha256, created_at, description, last_used_at)
      SELECT m.id, w.ws, 'image', m.key, 'image/jpeg', 180000 + m.i % 50000, 1600, 1200, lower(hex(randomblob(32))), ?1 - 30 * 86400000, 'A photo of the sea from the harbour wall, with two boats', ?1 - 30 * 86400000 FROM m JOIN w ON w.n = m.n`).run(now)
  })

  step("posts", () => {
    db.exec(`CREATE TEMP TABLE p (seq INTEGER PRIMARY KEY, n INTEGER, i INTEGER, id TEXT, created INTEGER, due INTEGER, scheduled INTEGER, copies INTEGER, media TEXT, key TEXT, body TEXT)`)
    db.query(`WITH RECURSIVE ${series("s", "5000")},
      base AS (SELECT row_number() OVER () AS seq, w.n, s.k AS i, w.past, w.scheduled, w.copies, w.days, w.media FROM w JOIN s ON s.k < w.past + w.scheduled),
      timed AS (SELECT seq, n, i, i >= past AS future, copies, media,
        CASE WHEN i >= past THEN ?1 - (i - past + 1) * 60000 ELSE ?1 - days * 86400000 + CAST((i + 0.5) * days * 86400000 / past AS INTEGER) - 7200000 END AS created FROM base)
      INSERT INTO p SELECT t.seq, t.n, t.i, ${ulidSql("t.created", "t.seq")}, t.created,
        CASE WHEN t.future THEN ?1 + 86400000 + ${roll("t.seq", 4)} * 1123200 ELSE t.created + 3600000 END,
        t.future, CASE WHEN t.copies > 0 THEN t.copies WHEN t.future THEN 3 ELSE 1 + ${roll("t.seq", 5)} % 3 END,
        m.id, m.key,
        substr(CASE WHEN ${roll("t.seq", 6)} < 10 THEN 'Our launch is this week. ' ELSE '' END || 'Note ' || t.seq || ': we rebuilt the part of the app people use every morning. It loads faster, keeps your place and no longer asks twice. Tell us what still feels slow and we will look at it on Friday. Thanks to everyone who sent screenshots last month, they made this much easier to get right than guessing would have been. The changelog has the details, including the two things we decided to leave out for now and why we think that is the better choice today.', 1, 80 + ${roll("t.seq", 7)} * 2 / 5)
      FROM timed t LEFT JOIN m ON m.n = t.n AND m.i = t.i % t.media AND ${roll("t.seq", 8)} < 300`).run(now)
    db.exec(`INSERT INTO post (id, workspace_id, body, media_json, revision, created_at, updated_at, canvas_json, channel_ids_json)
      SELECT p.id, w.ws, p.body,
        CASE WHEN p.media IS NULL THEN '[]' ELSE json_array(json_object('assetId', p.media, 'alt', 'A photo of the sea')) END, 1, p.created, p.created,
        CASE WHEN p.media IS NULL THEN '[]' ELSE json_array(json_object('assetId', p.media, 'x', 0, 'y', 0, 'w', 320, 'h', 240, 'z', 0)) END,
        (SELECT json_group_array(id) FROM c WHERE c.n = p.n AND c.c < p.copies)
      FROM p JOIN w ON w.n = p.n`)
    db.exec(`INSERT INTO post_variant (post_id, channel_id, body, settings_json) SELECT p.id, c.id, substr(p.body, 1, 120), '{}' FROM p JOIN c ON c.n = p.n AND c.c = 0 WHERE ${roll("p.seq", 9)} < 200`)
    db.query(`INSERT INTO short_link (code, workspace_id, post_id, url, clicks, created_at)
      SELECT printf('s%07x', p.seq), w.ws, p.id, 'https://example.com/changelog/' || p.seq, p.seq % 40, p.created FROM p JOIN w ON w.n = p.n WHERE ${roll("p.seq", 10)} < 100`).run()
    db.query(`INSERT INTO review_link (id, workspace_id, post_id, token_hash, created_at, expires_at)
      SELECT ${ulidSql("p.created", "p.seq")}, w.ws, p.id, lower(hex(randomblob(32))), p.created, p.created + 14 * 86400000 FROM p JOIN w ON w.n = p.n WHERE ${roll("p.seq", 11)} < 20 OR (w.probe IS NOT NULL AND p.i = 0)`).run()
    db.exec(`INSERT INTO review_comment (id, workspace_id, post_id, link_id, kind, author, body, revision, created_at)
      SELECT l.id, l.workspace_id, l.post_id, l.id, 'comment', 'Sam (client)', 'Can we say Friday instead of this week?', 1, l.created_at + 3600000 FROM review_link l`)
    // One repeating post in 5% of workspaces, waiting on its scheduled occurrence.
    db.query(`INSERT INTO series (id, workspace_id, rule_json, state, created_count, last_at, last_post_id, created_at, updated_at)
      SELECT p.id, w.ws, '{"frequency":"weekly","weekdays":["mon"],"time":"09:00","timeZone":"UTC"}', 'active', 1, p.due, p.id, p.created, p.created
      FROM w JOIN p ON p.n = w.n AND p.i = w.past WHERE ${roll("w.n", 12)} < 50 OR w.probe IS NOT NULL`).run()
    db.exec("UPDATE post SET series_id = id, series_index = 1 WHERE id IN (SELECT id FROM series)")
  })

  step("publications", () => {
    db.exec(`CREATE TEMP TABLE pub (seq INTEGER PRIMARY KEY, id TEXT, n INTEGER, post TEXT, channel TEXT, state TEXT, created INTEGER, due INTEGER, attempt TEXT, snapshot TEXT)`)
    db.query(`WITH base AS (SELECT p.seq * 8 + c.c AS seq, p.seq AS post_seq, p.n, p.id AS post, c.id AS channel, p.created, p.due, p.scheduled, p.body, p.key,
        ${roll("p.seq * 8 + c.c", 13)} AS r FROM p JOIN c ON c.n = p.n AND c.c < p.copies),
      stated AS (SELECT *, CASE WHEN scheduled THEN 'scheduled' WHEN due > ?1 - 86400000 AND r >= 900 THEN 'unconfirmed' WHEN r < 40 THEN 'cancelled' WHEN r < 70 THEN 'failed' ELSE 'published' END AS state FROM base)
      INSERT INTO pub SELECT seq, ${ulidSql("created", "seq")}, n, post, channel, state, created, due,
        CASE WHEN state IN ('published', 'failed', 'unconfirmed') THEN ${ulidSql("due", "seq")} END,
        CASE WHEN key IS NULL THEN json_set(?2, '$.text', body) ELSE json_set(?3, '$.text', body, '$.images[0].key', key) END
      FROM stated`).run(now, textSnapshot, imageSnapshot)
    db.query(`INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, attempt_id, attempt_count, next_check_at, unconfirmed_since,
        external_id, external_url, error_code, error_message, created_at, updated_at, published_at, metrics_due_at, metrics_step)
      SELECT pub.id, w.ws, pub.post, pub.channel, 1, pub.snapshot, pub.due, pub.state, pub.attempt, pub.attempt IS NOT NULL,
        CASE WHEN pub.state = 'unconfirmed' THEN ?1 + 30 * 86400000 END, CASE WHEN pub.state = 'unconfirmed' THEN pub.due END,
        CASE WHEN pub.state = 'published' THEN 'fake-post-' || pub.id END, CASE WHEN pub.state = 'published' THEN 'https://fake.example/posts/' || pub.id END,
        CASE WHEN pub.state = 'failed' THEN 'rejected' END, CASE WHEN pub.state = 'failed' THEN 'The network refused this post: the text is too long.' END,
        pub.created, CASE WHEN pub.state = 'scheduled' THEN pub.created ELSE pub.due + 2000 END,
        CASE WHEN pub.state = 'published' THEN pub.due + 2000 END,
        CASE WHEN pub.state = 'published' THEN CASE ${READS.map((at) => `WHEN pub.due + 2000 + ${at} > ?1 THEN pub.due + 2000 + ${at}`).join(" ")} END END,
        CASE WHEN pub.state = 'published' THEN ${READS.map((at) => `(pub.due + 2000 + ${at} <= ?1)`).join(" + ")} ELSE 0 END
      FROM pub JOIN w ON w.n = pub.n`).run(now)
  })

  step("attempts", () => {
    db.exec(`INSERT INTO publish_attempt (id, publication_id, idempotency_key, started_at, finished_at, outcome, http_status, detail)
      SELECT attempt, id, id, due, due + 1500, CASE state WHEN 'published' THEN 'published' WHEN 'failed' THEN 'rejected' ELSE 'ambiguous' END,
        CASE state WHEN 'published' THEN 200 WHEN 'failed' THEN 400 END, CASE state WHEN 'failed' THEN 'The network refused this post: the text is too long.' END
      FROM pub WHERE attempt IS NOT NULL`)
  })

  step("metrics", () => {
    db.query(`WITH reads(at) AS (VALUES ${READS.map((at) => `(${at})`).join(", ")})
      INSERT INTO publication_metric (publication_id, read_at, likes, replies, reposts)
      SELECT pub.id, pub.due + 2000 + reads.at, pub.seq % 90, pub.seq % 11, pub.seq % 7 FROM pub, reads WHERE pub.state = 'published' AND pub.due + 2000 + reads.at <= ?1`).run(now)
  })

  step("feeds and webhooks", () => {
    db.query(`WITH RECURSIVE ${series("s", "2")}
      INSERT INTO feed (id, workspace_id, url, name, template, first_fetch, status, initialized, next_check_at, last_checked_at, last_success_at, latest_json, created_at, updated_at)
      SELECT ${ulidSql("?1 - 60 * 86400000", "w.n * 2 + s.k")}, w.ws, 'https://blog.example/' || w.n || '/feed' || s.k || '.xml', 'Blog ' || s.k, '{title} {link}', 'none', 'active', 1, ?1 + 30 * 86400000 + w.n, ?1 - 3600000, ?1 - 3600000, '[]', ?1 - 60 * 86400000, ?1 - 60 * 86400000
      FROM w, s WHERE ${roll("w.n", 14)} < 100 OR w.probe IS NOT NULL`).run(now)
    db.query(`WITH RECURSIVE ${series("s", "10")} INSERT INTO feed_item (feed_id, item_key, created_at) SELECT f.id, 'item-' || s.k, ?1 - s.k * 86400000 FROM feed f, s`).run(now)
    db.query(`INSERT INTO webhook_endpoint (id, workspace_id, url, secret_ct, secret_hint, status, created_at)
      SELECT ${ulidSql("?1 - 60 * 86400000", "n")}, ws, 'https://hooks.invalid/' || n, randomblob(80), 'whsec_…abcd', 'active', ?1 - 60 * 86400000 FROM w WHERE probe IS NULL AND ${roll("n", 15)} < 50`).run(now)
    // Deliveries are kept a week; the oldest day is what the next daily run removes.
    db.query(`INSERT INTO webhook_delivery (id, endpoint_id, workspace_id, type, dedupe_key, body, state, attempt_count, next_attempt_at, last_status, created_at)
      SELECT pub.id, e.id, e.workspace_id, 'publication.published', pub.id, json_object('type', 'publication.published', 'publicationId', pub.id, 'postId', pub.post, 'at', pub.due), 'delivered', 1, pub.due + 2000, 200, pub.due + 2000
      FROM pub JOIN w ON w.n = pub.n JOIN webhook_endpoint e ON e.workspace_id = w.ws WHERE pub.state = 'published' AND pub.due > ?1 - 8 * 86400000`).run(now)
  })

  step("agents", () => {
    const at = "?1 - 40 * 86400000"
    db.query(`WITH RECURSIVE ${series("s", String(SHARED_CLIENTS))}
      INSERT INTO oauthClient (id, clientId, name, redirectUris, scopes, createdAt, updatedAt)
      SELECT 'syn-client-' || k, 'https://agent' || k || '.example/client.json', 'Agent ' || k, '["http://127.0.0.1/callback"]', '["mcp"]', ${iso(at)}, ${iso(at)} FROM s`).run(now)
    db.query(`INSERT INTO oauthClient (id, clientId, name, redirectUris, scopes, createdAt, updatedAt)
      VALUES ('syn-client-large', 'large-probe-agent', 'Scheduling agent', '["http://127.0.0.1/callback"]', '["mcp"]', ${iso(at)}, ${iso(at)})`).run(now)
    // 10% of other people use a shared agent (a client-id URL, as Claude and Codex do); the small probe uses one too.
    db.exec(`CREATE TEMP TABLE g (n INTEGER PRIMARY KEY, client TEXT, user TEXT, ws TEXT, tokens INTEGER)`)
    db.exec(`INSERT INTO g SELECT n, CASE WHEN probe = 'large' THEN 'large-probe-agent' ELSE 'https://agent' || (n % ${SHARED_CLIENTS}) || '.example/client.json' END, user, ws,
      CASE probe WHEN 'large' THEN ${LARGE_TOKENS_EACH} WHEN 'small' THEN 10 ELSE ${AGENT_TOKENS_EACH} END FROM w WHERE probe IS NOT NULL OR ${roll("n", 16)} < 100`)
    db.query(`INSERT INTO oauthConsent (id, clientId, userId, referenceId, scopes, createdAt, updatedAt) SELECT 'syn-consent-' || n, client, user, ws, '["mcp"]', ${iso(at)}, ${iso(at)} FROM g`).run(now)
    // Renewals spread over 30 days, each token long expired or already rotated away.
    const issued = "?1 - 7200000 - (s.k * (30 * 86400000 / g.tokens))"
    db.query(`WITH RECURSIVE ${series("s", String(LARGE_TOKENS_EACH))}
      INSERT INTO oauthRefreshToken (id, token, clientId, userId, referenceId, scopes, expiresAt, createdAt, revoked)
      SELECT 'syn-rt-' || g.n || '-' || s.k, lower(hex(randomblob(32))), g.client, g.user, g.ws, '["mcp","offline_access"]', ${iso(`${issued} + 30 * 86400000`)}, ${iso(issued)}, ${iso(`${issued} + 3600000`)}
      FROM g JOIN s ON s.k < g.tokens`).run(now)
    db.query(`WITH RECURSIVE ${series("s", String(LARGE_TOKENS_EACH))}
      INSERT INTO oauthAccessToken (id, token, clientId, userId, referenceId, scopes, resources, expiresAt, createdAt)
      SELECT 'syn-at-' || g.n || '-' || s.k, lower(hex(randomblob(32))), g.client, g.user, g.ws, '["mcp","offline_access"]', '["http://localhost/mcp"]', ${iso(`${issued} + 3600000`)}, ${iso(issued)}
      FROM g JOIN s ON s.k < g.tokens`).run(now)
  })

  db.exec("DROP TABLE w; DROP TABLE c; DROP TABLE m; DROP TABLE p; DROP TABLE pub; DROP TABLE g")
  const broken = db.query("PRAGMA foreign_key_check").all()

  if (broken.length > 0) throw new Error(`the fill broke ${broken.length} foreign keys, first ${JSON.stringify(broken[0])}`)
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
}
