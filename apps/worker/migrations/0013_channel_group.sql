-- Named sets of a workspace's channels: a publish target the composer offers
-- as one choice, and the groups a board lays accounts out in. A publish still
-- schedules to channel ids; a group is a saved set of them.
CREATE TABLE channel_group (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  publish_target INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  write_token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX channel_group_workspace ON channel_group (workspace_id, position);

CREATE TABLE channel_group_member (
  group_id TEXT NOT NULL REFERENCES channel_group(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES channel(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (group_id, channel_id)
);
CREATE INDEX channel_group_member_channel ON channel_group_member (channel_id);
