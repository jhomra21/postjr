-- Whether a newer copy replaced this one is asked of every cancelled copy. Without the time in the index each answer walked the post's
-- copies on that account from the oldest, so a post rescheduled n times cost n squared rows.
DROP INDEX publication_post;
CREATE INDEX publication_post ON publication (post_id, channel_id, created_at, id);
