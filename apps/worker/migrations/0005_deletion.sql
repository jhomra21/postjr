-- Deleting a published post from its network. The publication stays
-- `published`, since it was; `deletion` tracks the removal. A failed deletion
-- keeps the network's reason in error_code and error_message.
ALTER TABLE publication ADD COLUMN deletion TEXT CHECK (deletion IN ('pending','deleted','failed'));
ALTER TABLE publication ADD COLUMN deletion_requested_at INTEGER;
CREATE INDEX publication_deletion ON publication (deletion_requested_at) WHERE deletion = 'pending';
