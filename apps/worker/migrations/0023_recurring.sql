-- A repeating post. Each occurrence is an ordinary post (publication_live allows one live copy per post and account),
-- and the series ties them together: the newest one is the template for the next.
CREATE TABLE series (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  rule_json TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active','ended','cancelled','stopped')),
  -- Occurrences created so far; the next one gets this as its series_index.
  created_count INTEGER NOT NULL,
  -- The newest occurrence's nominal time, which moving one copy does not change; the next occurrence is computed after it.
  last_at INTEGER NOT NULL,
  -- No foreign key: the post and the series are created in one batch, and deleting a post stops its series instead of failing.
  last_post_id TEXT NOT NULL,
  stop_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX series_workspace ON series (workspace_id, state, created_at);

ALTER TABLE post ADD COLUMN series_id TEXT;
ALTER TABLE post ADD COLUMN series_index INTEGER;

-- Two advances that race create one occurrence: the second one's post insert conflicts here.
CREATE UNIQUE INDEX post_series_index ON post (series_id, series_index) WHERE series_id IS NOT NULL;
