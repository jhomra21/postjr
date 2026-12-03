-- An image PostJr made: the model's id and the prompt, kept with the file. Null for an upload.
ALTER TABLE media_asset ADD COLUMN generated_model TEXT;
ALTER TABLE media_asset ADD COLUMN generated_prompt TEXT;

-- One row per image generation a workspace was let make (cost is the model's weight), written before the model is called and removed when it fails,
-- so the day's count cannot be passed by calls made at once. Rows older than a day no longer count.
CREATE TABLE image_generation (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  cost INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX image_generation_workspace ON image_generation (workspace_id, created_at);
