-- "Delete everywhere": a post whose network copies are still being deleted
-- keeps this time, and the publisher deletes the post once the last copy is
-- gone. Adding a nullable column is safe to run before the new code.
ALTER TABLE post ADD COLUMN delete_requested_at INTEGER;
