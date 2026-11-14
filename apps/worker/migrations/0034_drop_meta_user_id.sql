-- Instagram connects through Instagram Login now, so Meta's callbacks name the
-- channel by its external_id like Threads' do. The column added in 0033 for the
-- Facebook user's id is unused; no Instagram channel existed in production.
DROP INDEX channel_meta_user;
ALTER TABLE channel DROP COLUMN meta_user_id;
