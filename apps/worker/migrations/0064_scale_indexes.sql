-- A retry looks up a post's copies by account too. With publication_channel_metrics below and no account here, SQLite would read the
-- account's whole history for that.
DROP INDEX publication_post;
CREATE INDEX publication_post ON publication (post_id, channel_id);
-- An account's copies, and those whose numbers are due, without reading every other account's.
DROP INDEX publication_metrics_due;
CREATE INDEX publication_channel_metrics ON publication (channel_id, metrics_due_at);
-- A workspace's copies in the states that hold few of them. Published history is left out (publication_workspace_due_all lists it), and
-- so are the seconds a copy is being sent (publication_lease holds those), which would cost two writes for every copy.
DROP INDEX publication_workspace_due;
CREATE INDEX publication_workspace_state ON publication (workspace_id, state, due_at, id) WHERE state NOT IN ('claimed', 'publishing', 'published');
CREATE INDEX api_key_workspace ON api_key (workspace_id, created_at);
