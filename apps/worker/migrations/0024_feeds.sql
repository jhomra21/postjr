-- RSS and Atom feeds that turn new items into drafts. A feed names the accounts (or a group) its drafts are
-- addressed to and a text template; nothing here publishes.
CREATE TABLE feed (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  name TEXT NOT NULL,
  template TEXT NOT NULL,
  channel_ids_json TEXT NOT NULL DEFAULT '[]',
  group_id TEXT REFERENCES channel_group(id) ON DELETE SET NULL,
  -- What the first fetch imports: the newest item only, or nothing (later items still become drafts).
  first_fetch TEXT NOT NULL CHECK (first_fetch IN ('latest', 'none')),
  status TEXT NOT NULL CHECK (status IN ('active', 'paused')),
  etag TEXT,
  last_modified TEXT,
  -- 0 until a fetch has succeeded once: that one marks the backlog as seen instead of importing it.
  initialized INTEGER NOT NULL DEFAULT 0,
  -- A check claims the feed by moving this forward, so two runs at once cannot both fetch it.
  next_check_at INTEGER NOT NULL,
  last_checked_at INTEGER,
  last_success_at INTEGER,
  failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  -- The newest few items of the last good fetch, as the Feeds page previews them.
  latest_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (workspace_id, url)
);
CREATE INDEX feed_due ON feed (next_check_at) WHERE status = 'active';

-- Every item a feed has shown, whether or not it became a draft: the primary key is what keeps an item from becoming one twice.
CREATE TABLE feed_item (
  feed_id TEXT NOT NULL REFERENCES feed(id) ON DELETE CASCADE,
  item_key TEXT NOT NULL,
  post_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (feed_id, item_key)
);
