-- TikTok joins the networks a channel can be on. SQLite cannot change a CHECK
-- in place, so the channel table is rebuilt with every row and column.
--
-- post_variant and publication reference channel by name. Dropping a parent
-- with child rows counts violations that a deferred check would still see at
-- commit (0003 rebuilt the child for that reason), but inserting the parent
-- rows again under the same name settles each one. So the rows wait in a
-- plain copy while channel is dropped and recreated, and the children never
-- change. The table has no indexes beyond its UNIQUE constraint. This only
-- widens the CHECK, so it is safe to apply before the code that uses it.
PRAGMA defer_foreign_keys = on;

CREATE TABLE channel_copy AS SELECT * FROM channel;
DROP TABLE channel;

CREATE TABLE channel (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  network TEXT NOT NULL CHECK (network IN ('fake','bluesky','mastodon','threads','instagram','tiktok','x')),
  external_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  display_name TEXT,
  avatar_url TEXT,
  instance_domain TEXT REFERENCES mastodon_instance(domain),
  credentials_ct BLOB NOT NULL,
  access_expires_at INTEGER,
  refresh_expires_at INTEGER,
  status TEXT NOT NULL CHECK (status IN ('active','needs_reconnect','disconnected')),
  last_checked_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  lock_token TEXT,
  lock_until INTEGER,
  UNIQUE (workspace_id, network, external_id)
);

INSERT INTO channel (id, workspace_id, network, external_id, handle, display_name, avatar_url, instance_domain, credentials_ct,
  access_expires_at, refresh_expires_at, status, last_checked_at, last_error, created_at, updated_at, lock_token, lock_until)
SELECT id, workspace_id, network, external_id, handle, display_name, avatar_url, instance_domain, credentials_ct,
  access_expires_at, refresh_expires_at, status, last_checked_at, last_error, created_at, updated_at, lock_token, lock_until FROM channel_copy;

DROP TABLE channel_copy;
