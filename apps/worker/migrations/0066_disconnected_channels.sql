-- Every save that schedules a post asks, as it commits, whether one of its accounts was disconnected meanwhile. Without this the answer
-- reads every account of the workspace.
CREATE INDEX channel_disconnected ON channel (workspace_id) WHERE status = 'disconnected';
