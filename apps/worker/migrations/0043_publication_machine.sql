-- The publication state machine's shape moves into the table (docs/state-machines/publishing.md).
--
-- - attempt_id names the attempt that holds the row. Every write after the claim is fenced on it, so a message that was
--   cut off, or delivered twice, cannot finish the row of the attempt that replaced it. It stays after the attempt ends, so
--   an unconfirmed copy can be looked at against the attempt that left it unconfirmed.
-- - next_check_at now also says when an unconfirmed copy is looked at next (it already did for a processing one), and
--   unconfirmed_since when the copy became unconfirmed, which bounds how long it is looked at.
-- - CHECKs say what each state holds: a claimed row has its claim token and only it, a claimed or publishing row has a
--   lease, a publishing or processing one has an attempt, a processing or unconfirmed one has its next look, and a
--   deletion that is pending has the time it was asked for.
--
-- SQLite cannot add a CHECK in place, so publication is rebuilt with every row, the way 0003 built it. publish_attempt and
-- publication_part reference it by name and wait in place while it is dropped and recreated; the deferred foreign keys are
-- checked when the migration commits. Rows are repaired as they are copied: the claim token is kept only on a claimed
-- row (a publishing row used to keep it), and an unconfirmed row looks again from when it last changed.
PRAGMA defer_foreign_keys = on;

CREATE TABLE publication_copy AS SELECT * FROM publication;
DROP TABLE publication;

CREATE TABLE publication (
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
  attempt_id TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  -- While processing: when to ask the provider again, how many checks so far
  -- (fences duplicate check messages), and when to give up.
  -- While unconfirmed: when to look for the post again.
  next_check_at INTEGER,
  check_count INTEGER NOT NULL DEFAULT 0,
  give_up_at INTEGER,
  -- 'media': nothing is public yet, giving up is a clean failure.
  -- 'post': the provider committed the post, giving up means unconfirmed.
  processing_phase TEXT CHECK (processing_phase IN ('media','post')),
  unconfirmed_since INTEGER,
  external_id TEXT,
  external_url TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deletion TEXT CHECK (deletion IN ('pending','deleted','failed')),
  deletion_requested_at INTEGER,
  content_rejected INTEGER NOT NULL DEFAULT 0,
  gate_checks INTEGER NOT NULL DEFAULT 0,
  gate_since INTEGER,
  parts_note TEXT,
  gate_likes INTEGER,
  gate_replies INTEGER,
  gate_look_at INTEGER,
  rate_limit_attempts INTEGER NOT NULL DEFAULT 0,
  rate_limit_wait_ms INTEGER NOT NULL DEFAULT 0,
  inbox INTEGER NOT NULL DEFAULT 0 CHECK (inbox IN (0, 1)),
  CHECK ((state = 'claimed') = (claim_token IS NOT NULL)),
  CHECK (state NOT IN ('claimed','publishing') OR lease_until IS NOT NULL),
  CHECK (state NOT IN ('publishing','processing') OR attempt_id IS NOT NULL),
  CHECK (state NOT IN ('processing','unconfirmed') OR next_check_at IS NOT NULL),
  CHECK (state != 'unconfirmed' OR unconfirmed_since IS NOT NULL),
  CHECK (deletion IS NOT 'pending' OR deletion_requested_at IS NOT NULL)
);

INSERT INTO publication (id, workspace_id, post_id, channel_id, revision, snapshot_json, due_at, state, claim_token, lease_until, attempt_id,
  attempt_count, next_check_at, check_count, give_up_at, processing_phase, unconfirmed_since, external_id, external_url, error_code, error_message,
  created_at, updated_at, deletion, deletion_requested_at, content_rejected, gate_checks, gate_since, parts_note, gate_likes, gate_replies,
  gate_look_at, rate_limit_attempts, rate_limit_wait_ms, inbox)
SELECT c.id, c.workspace_id, c.post_id, c.channel_id, c.revision, c.snapshot_json, c.due_at, c.state,
  CASE WHEN c.state = 'claimed' THEN c.claim_token END, c.lease_until,
  (SELECT a.id FROM publish_attempt a WHERE a.publication_id = c.id ORDER BY a.started_at DESC, a.id DESC LIMIT 1),
  c.attempt_count, CASE WHEN c.state = 'unconfirmed' THEN COALESCE(c.next_check_at, c.updated_at) ELSE c.next_check_at END, c.check_count, c.give_up_at,
  c.processing_phase, CASE WHEN c.state = 'unconfirmed' THEN c.updated_at END, c.external_id, c.external_url, c.error_code, c.error_message,
  c.created_at, c.updated_at, c.deletion, c.deletion_requested_at, c.content_rejected, c.gate_checks, c.gate_since, c.parts_note, c.gate_likes, c.gate_replies,
  c.gate_look_at, c.rate_limit_attempts, c.rate_limit_wait_ms, c.inbox
FROM publication_copy c;

DROP TABLE publication_copy;

CREATE INDEX publication_due ON publication (due_at) WHERE state = 'scheduled';
CREATE INDEX publication_lease ON publication (lease_until) WHERE state IN ('claimed','publishing');
CREATE INDEX publication_check ON publication (next_check_at) WHERE state IN ('processing','unconfirmed');
CREATE INDEX publication_post ON publication (post_id);
CREATE UNIQUE INDEX publication_live ON publication (post_id, channel_id)
  WHERE state IN ('scheduled','claimed','publishing','processing','unconfirmed');
CREATE INDEX publication_deletion ON publication (deletion_requested_at) WHERE deletion = 'pending';
CREATE INDEX publication_workspace_due ON publication (workspace_id, due_at) WHERE state = 'scheduled';
CREATE INDEX publication_workspace_due_all ON publication (workspace_id, due_at, id);

CREATE TRIGGER publication_claim_fences_post
AFTER UPDATE OF state ON publication
WHEN OLD.state = 'scheduled' AND NEW.state = 'claimed'
BEGIN
  UPDATE post SET mutation_token = lower(hex(randomblob(16))) WHERE id = NEW.post_id;
END;
