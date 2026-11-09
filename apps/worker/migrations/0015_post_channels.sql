-- The accounts a draft is addressed to before it is scheduled: a JSON array of channel ids in the order chosen.
-- Replaced whole on every save like media_json; a schedule still names its channels in the request.
ALTER TABLE post ADD COLUMN channel_ids_json TEXT NOT NULL DEFAULT '[]';
