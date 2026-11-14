-- Deleting a published post from the networks now keeps the post, marked Deleted, so nothing waits to remove it afterwards.
ALTER TABLE post DROP COLUMN delete_requested_at;
