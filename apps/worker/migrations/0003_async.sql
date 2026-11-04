-- Async publishing: a `processing` state for providers that finish later,
-- and a per-channel lease so channels publish concurrently but each channel's
-- provider calls and token refreshes never overlap.
--
-- SQLite cannot change a CHECK constraint in place, so publication is rebuilt.
PRAGMA defer_foreign_keys = on;

CREATE TABLE publication_next (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  post_id TEXT NOT NULL REFERENCES post(id),
  channel_id TEXT NOT NULL REFERENCES channel(id),
  revision INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN
    ('scheduled','claimed','publishing','processing','published','failed','unconfirmed','cancelled')),
  claim_token TEXT,
  lease_until INTEGER,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  -- While processing: when to ask the provider again, how many checks so far
  -- (fences duplicate check messages), and when to give up.
  next_check_at INTEGER,
  check_count INTEGER NOT NULL DEFAULT 0,
  give_up_at INTEGER,
  -- 'media': nothing is public yet, giving up is a clean failure.
  -- 'post': the provider committed the post, giving up means unconfirmed.
  processing_phase TEXT CHECK (processing_phase IN ('media','post')),
  external_id TEXT,
  external_url TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO publication_next (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, claim_token,
  lease_until, attempt_count, external_id, external_url, error_code, error_message, created_at, updated_at)
SELECT id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, claim_token,
  lease_until, attempt_count, external_id, external_url, error_code, error_message, created_at, updated_at
FROM publication;

DROP TABLE publication;
ALTER TABLE publication_next RENAME TO publication;

CREATE INDEX publication_due ON publication (due_at) WHERE state = 'scheduled';
CREATE INDEX publication_lease ON publication (lease_until) WHERE state IN ('claimed','publishing');
CREATE INDEX publication_check ON publication (next_check_at) WHERE state = 'processing';
CREATE INDEX publication_post ON publication (post_id);
CREATE UNIQUE INDEX publication_live ON publication (post_id, channel_id)
  WHERE state IN ('scheduled','claimed','publishing','processing','unconfirmed');

ALTER TABLE channel ADD COLUMN lock_token TEXT;
ALTER TABLE channel ADD COLUMN lock_until INTEGER;
