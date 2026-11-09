-- The lists page by (updated_at, id) and (due_at, id), so equal times keep one order and a cursor can resume after a row.
-- With id in the index SQLite reads each page in order; with only the time it sorted the ties of every page.
DROP INDEX post_workspace_updated;
DROP INDEX publication_workspace_due_all;
CREATE INDEX post_workspace_updated ON post (workspace_id, updated_at, id);
CREATE INDEX publication_workspace_due_all ON publication (workspace_id, due_at, id);
