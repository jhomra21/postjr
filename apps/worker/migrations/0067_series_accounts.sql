-- The accounts a repeating post goes to, as a JSON list of channel ids. The copies its newest occurrence ever had do not say it: they
-- include accounts an edit removed and ones the post went to before it repeated. NULL on a series made by a Worker that does not know this
-- column yet, whose next occurrence goes to every account the newest one had a copy for.
ALTER TABLE series ADD COLUMN channel_ids_json TEXT;
