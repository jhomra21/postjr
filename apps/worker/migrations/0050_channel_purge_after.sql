-- When a YouTube account that needs reconnecting loses what PostJr stored about its channel (name, handle, picture, credentials).
-- Google's developer policies (III.E.4) give 30 days from the day Google refuses the grant; the daily maintenance run does the erasing.
-- Null for every other network and for an account that is not waiting to be reconnected.
ALTER TABLE channel ADD COLUMN purge_after INTEGER;

-- YouTube accounts already waiting: their 30 days start with this migration.
UPDATE channel SET purge_after = CAST(strftime('%s', 'now') AS INTEGER) * 1000 + 2592000000 WHERE network = 'youtube' AND status = 'needs_reconnect';
