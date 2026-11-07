-- A connect attempt can name the channel it reconnects, so the callback can
-- refuse a different account instead of adding it as a second channel.
ALTER TABLE oauth_state ADD COLUMN channel_id TEXT;

-- Mastodon account ids are unique per server only; a channel's identity now
-- includes the server, so two servers' accounts with the same id stay apart.
UPDATE channel SET external_id = external_id || '@' || instance_domain
WHERE network = 'mastodon' AND instance_domain IS NOT NULL AND instr(external_id, '@') = 0;
