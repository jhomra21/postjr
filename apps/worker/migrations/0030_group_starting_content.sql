-- A group can also save starting content: text for a new draft, and an own text per member account ([{channelId, body}]).
-- Picking the group in the composer fills a draft that is still empty with them. Both are empty until set.
ALTER TABLE channel_group ADD COLUMN starting_text TEXT;
ALTER TABLE channel_group ADD COLUMN starting_variants_json TEXT NOT NULL DEFAULT '[]';
