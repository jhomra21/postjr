-- Client review: share links for a post, the comments and decisions left through them, and the approval gate.
-- needs_approval holds a post's scheduled copies back until review_state is 'approved' (publisher/due.ts, HELD_SQL).
-- review_state is 'none' until the first link, then follows the latest decision; an edit puts a decision back to 'waiting'.
ALTER TABLE post ADD COLUMN needs_approval INTEGER NOT NULL DEFAULT 0;
ALTER TABLE post ADD COLUMN review_state TEXT NOT NULL DEFAULT 'none' CHECK (review_state IN ('none', 'waiting', 'approved', 'changes_requested'));

-- Only the SHA-256 of the token is kept: a leaked database cannot open a link.
CREATE TABLE review_link (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  post_id TEXT NOT NULL REFERENCES post(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE INDEX review_link_post ON review_link (post_id);

-- A comment, or the reviewer's decision (kind approved or changes_requested, empty body). `revision` is the post revision the reviewer saw.
CREATE TABLE review_comment (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  post_id TEXT NOT NULL REFERENCES post(id) ON DELETE CASCADE,
  link_id TEXT NOT NULL REFERENCES review_link(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'approved', 'changes_requested')),
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX review_comment_post ON review_comment (post_id, created_at, id);

-- Fixed-window request counters for the public review API; the maintenance run drops old windows.
CREATE TABLE review_hit (
  bucket TEXT NOT NULL,
  slot INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  PRIMARY KEY (bucket, slot)
) WITHOUT ROWID;
