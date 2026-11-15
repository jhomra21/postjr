-- The abuse limits count a workspace's posts and uploads over the last 24 hours (docs/research/abuse-limits-plan.md).
-- Each count reads one workspace's rows newer than a time, so each gets an index that ends on the time.
CREATE INDEX post_workspace_created ON post (workspace_id, created_at);
CREATE INDEX media_asset_workspace_created ON media_asset (workspace_id, created_at);
