-- When PostJr wrote an asset's description with the model (each is a billed call), so the free trial's daily number can be counted.
-- Null for a description that came with the file or from the person, and for every one written before this.
ALTER TABLE media_asset ADD COLUMN described_at INTEGER;
CREATE INDEX media_asset_described ON media_asset (workspace_id, described_at) WHERE described_at IS NOT NULL;
