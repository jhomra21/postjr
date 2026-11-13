-- Short links: with a post's `shorten_links` on, each URL in a copy's text is sent as <APP_URL>/l/<code> (short-links.ts).
ALTER TABLE post ADD COLUMN shorten_links INTEGER NOT NULL DEFAULT 0;

-- One row per distinct URL per post. `clicks` is the only thing a visit writes: no address, agent or cookie is kept.
-- No foreign key to post: deleting a post leaves its links answering, because its copies on the networks still carry them.
CREATE TABLE short_link (
  code TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  post_id TEXT NOT NULL,
  url TEXT NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- Two copies of one post that publish together agree on a code through this index: the second insert is ignored.
CREATE UNIQUE INDEX short_link_post_url ON short_link (post_id, url);
CREATE INDEX short_link_workspace ON short_link (workspace_id);
