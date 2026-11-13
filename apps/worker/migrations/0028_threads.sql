-- A thread: the follow-up parts after a post's own text and media, in order. Part 1 stays in body and media_json.
ALTER TABLE post ADD COLUMN thread_json TEXT NOT NULL DEFAULT '[]';

-- The parts of a thread copy that are on the network, in order from 0 (the first part). A copy that sends a thread keeps a row per sent part,
-- so the next part to send is the number of rows, and a retry never sends a part twice. A plain post writes none.
CREATE TABLE publication_part (
  publication_id TEXT NOT NULL REFERENCES publication(id),
  idx INTEGER NOT NULL,
  external_id TEXT NOT NULL,
  external_url TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (publication_id, idx)
);
