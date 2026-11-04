CREATE TABLE workspace (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE workspace_member (
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  user_id TEXT NOT NULL REFERENCES user(id),
  role TEXT NOT NULL CHECK (role IN ('owner')),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE mastodon_instance (
  domain TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  client_secret_ct BLOB NOT NULL,
  redirect_uri TEXT NOT NULL,
  config_json TEXT NOT NULL,
  config_fetched_at INTEGER NOT NULL
);

CREATE TABLE channel (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  network TEXT NOT NULL CHECK (network IN ('fake','bluesky','mastodon','threads','instagram','x')),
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
  UNIQUE (workspace_id, network, external_id)
);

CREATE TABLE oauth_state (
  state TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  network TEXT NOT NULL,
  instance_domain TEXT,
  verifier_ct BLOB NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE media_asset (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  r2_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (workspace_id, sha256)
);

CREATE TABLE media_rendition (
  asset_id TEXT NOT NULL REFERENCES media_asset(id),
  profile TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  PRIMARY KEY (asset_id, profile)
);

CREATE TABLE post (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  body TEXT NOT NULL,
  media_json TEXT NOT NULL DEFAULT '[]',   -- [{assetId, alt}]
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE post_variant (
  post_id TEXT NOT NULL REFERENCES post(id),
  channel_id TEXT NOT NULL REFERENCES channel(id),
  body TEXT,                               -- NULL means use post.body
  media_json TEXT,                         -- NULL means use post.media_json
  settings_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (post_id, channel_id)
);

CREATE TABLE publication (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  post_id TEXT NOT NULL REFERENCES post(id),
  channel_id TEXT NOT NULL REFERENCES channel(id),
  revision INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,             -- final text, rendition keys, alt text, settings
  due_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN
    ('scheduled','claimed','publishing','published','failed','unconfirmed','cancelled')),
  claim_token TEXT,
  lease_until INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  external_id TEXT,
  external_url TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX publication_due ON publication (due_at) WHERE state = 'scheduled';
CREATE INDEX publication_lease ON publication (lease_until) WHERE state IN ('claimed','publishing');
CREATE UNIQUE INDEX publication_live ON publication (post_id, channel_id)
  WHERE state IN ('scheduled','claimed','publishing','unconfirmed');

CREATE TABLE publish_attempt (
  id TEXT PRIMARY KEY,
  publication_id TEXT NOT NULL REFERENCES publication(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  provider_ref TEXT,                       -- e.g. Bluesky rkey, Meta container id
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  outcome TEXT CHECK (outcome IN ('published','rejected','retryable','ambiguous','reconciled')),
  http_status INTEGER,
  provider_code TEXT,
  detail TEXT
);

CREATE TABLE api_key (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,                    -- first 8 characters, shown in the UI
  hash TEXT NOT NULL UNIQUE,               -- SHA-256 of the full key, hex
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
