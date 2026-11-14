-- LinkedIn joins the networks a channel can be on. SQLite cannot change a CHECK
-- in place, so the channel table is rebuilt with every row and column, the way
-- 0011 added TikTok.
--
-- post_variant and publication reference channel by name; the rows wait in a
-- plain copy while channel is dropped and recreated, and those children never
-- change (see 0011). channel_group_member also references channel, but with ON
-- DELETE CASCADE: dropping channel deletes its rows, so they wait in a copy too
-- and go back once the channels are. This only widens the CHECK, so it is safe
-- to apply before the code that uses it.
PRAGMA defer_foreign_keys = on;

CREATE TABLE channel_copy AS SELECT * FROM channel;
CREATE TABLE channel_group_member_copy AS SELECT * FROM channel_group_member;
DROP TABLE channel;

CREATE TABLE channel (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  network TEXT NOT NULL CHECK (network IN ('fake','bluesky','mastodon','threads','instagram','tiktok','x','linkedin')),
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
  credential_version INTEGER NOT NULL DEFAULT 0,
  UNIQUE (workspace_id, network, external_id)
);

INSERT INTO channel (id, workspace_id, network, external_id, handle, display_name, avatar_url, instance_domain, credentials_ct,
  access_expires_at, refresh_expires_at, status, last_checked_at, last_error, created_at, updated_at, lock_token, lock_until, credential_version)
SELECT id, workspace_id, network, external_id, handle, display_name, avatar_url, instance_domain, credentials_ct,
  access_expires_at, refresh_expires_at, status, last_checked_at, last_error, created_at, updated_at, lock_token, lock_until, credential_version FROM channel_copy;

INSERT INTO channel_group_member SELECT * FROM channel_group_member_copy;

DROP TABLE channel_group_member_copy;
DROP TABLE channel_copy;
