-- When each task that runs less often than the daily maintenance last ran (UTC milliseconds), so the run knows whether it is due.
-- A run claims the task by moving this forward in one statement, so a repeated or concurrent run does not do it twice.
CREATE TABLE maintenance_task (
  name TEXT PRIMARY KEY,
  last_run_at INTEGER NOT NULL
);
