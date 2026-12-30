-- A publication's attempts are read in the order they started; without this each read scanned every attempt of every workspace.
CREATE INDEX publish_attempt_publication ON publish_attempt (publication_id, started_at);
-- Every signed-in request looks up its user's workspace, and the primary key starts with workspace_id.
-- With workspace_id in the index the lookup never reads the table.
CREATE INDEX workspace_member_user ON workspace_member (user_id, workspace_id);
