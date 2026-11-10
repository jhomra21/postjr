-- The time a draft was planned for (UTC milliseconds), so a reopened draft keeps its chosen schedule time. Replaced whole on every save; NULL means publish now.
ALTER TABLE post ADD COLUMN planned_at INTEGER;
