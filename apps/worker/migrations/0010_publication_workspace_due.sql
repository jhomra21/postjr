-- The workspace alarm claims and finds its next due post per workspace.
CREATE INDEX publication_workspace_due ON publication (workspace_id, due_at) WHERE state = 'scheduled';
