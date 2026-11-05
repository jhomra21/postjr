-- Video, and media processed in the browser.
--
-- media_asset gains a kind and a duration. sha256 becomes optional: images are
-- still deduplicated by hash, but a video streams straight into R2 and the
-- Worker never reads its bytes, so it has no hash. SQLite cannot drop NOT NULL
-- in place, so the table is rebuilt; UNIQUE still allows many NULL hashes.
--
-- media_rendition goes: the Worker no longer resizes images. Scheduled
-- publications keep working, because their snapshots name R2 keys, not rows.
-- An image uploaded before this change is checked as stored when its post is
-- scheduled again, so one over a network's limit (976 KB for Bluesky) has to
-- be attached again through the composer, which compresses it.
PRAGMA defer_foreign_keys = on;

DROP TABLE media_rendition;

CREATE TABLE media_asset_next (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id),
  kind TEXT NOT NULL CHECK (kind IN ('image','video')),
  r2_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  duration_ms INTEGER,
  sha256 TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (workspace_id, sha256)
);

INSERT INTO media_asset_next (id, workspace_id, kind, r2_key, mime, bytes, width, height, duration_ms, sha256, created_at)
SELECT id, workspace_id, 'image', r2_key, mime, bytes, width, height, NULL, sha256, created_at FROM media_asset;

DROP TABLE media_asset;
ALTER TABLE media_asset_next RENAME TO media_asset;
