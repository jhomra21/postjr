-- Numbers PostJr keeps for published posts (docs/analytics.md). A copy that becomes published gets its first read time in the
-- same statement; the hourly sweep reads the due ones, and a read moves the copy to its next step or ends them (null).
ALTER TABLE publication ADD COLUMN published_at INTEGER;
ALTER TABLE publication ADD COLUMN metrics_due_at INTEGER;
ALTER TABLE publication ADD COLUMN metrics_step INTEGER NOT NULL DEFAULT 0;

-- Copies published before this migration keep no schedule: they were never read, and reading them now would only be late.
UPDATE publication SET published_at = updated_at WHERE state = 'published';

CREATE INDEX publication_metrics_due ON publication (metrics_due_at) WHERE metrics_due_at IS NOT NULL;

-- One row per read. A number the network does not report is null, never 0.
CREATE TABLE publication_metric (
  publication_id TEXT NOT NULL REFERENCES publication(id) ON DELETE CASCADE,
  read_at INTEGER NOT NULL,
  views INTEGER,
  likes INTEGER,
  replies INTEGER,
  reposts INTEGER,
  quotes INTEGER,
  saves INTEGER,
  PRIMARY KEY (publication_id, read_at)
) WITHOUT ROWID;

-- One row per account per UTC day: the follower count its daily health check read.
CREATE TABLE channel_daily (
  channel_id TEXT NOT NULL REFERENCES channel(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  followers INTEGER NOT NULL,
  PRIMARY KEY (channel_id, day)
) WITHOUT ROWID;
