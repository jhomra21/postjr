-- GET /v1/posts reads a workspace's posts newest edit first, and GET /v1/publications its publications by due time
-- in any state. publication_workspace_due holds only the scheduled ones, so without these two each list sorted a whole table.
-- The lists page by (updated_at, id) and (due_at, id), so equal times keep one order and a cursor can resume after a row;
-- with id in the index SQLite reads each page in order instead of sorting the ties.
CREATE INDEX post_workspace_updated ON post (workspace_id, updated_at, id);
CREATE INDEX publication_workspace_due_all ON publication (workspace_id, due_at, id);
