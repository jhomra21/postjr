-- Whether an account's credentials may read the network's numbers. TikTok asks for video.list and user.info.stats only once the owner
-- switches TIKTOK_READS on, so every TikTok account connected before has to reconnect; its reads wait until then.
-- 1 for every other network, which asks for nothing extra to read.
ALTER TABLE channel ADD COLUMN reads_numbers INTEGER NOT NULL DEFAULT 1;

UPDATE channel SET reads_numbers = 0 WHERE network = 'tiktok';
