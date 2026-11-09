-- GET /v1/posts reads a workspace's posts newest edit first, and GET /v1/publications its publications by due time
-- in any state. publication_workspace_due holds only the scheduled ones, so without these two each list sorted a whole table.
CREATE INDEX post_workspace_updated ON post (workspace_id, updated_at);
CREATE INDEX publication_workspace_due_all ON publication (workspace_id, due_at);
