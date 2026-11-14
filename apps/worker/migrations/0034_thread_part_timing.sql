-- A later part of a post can wait for the first post's likes or replies. The next part stays in the publication's own row, as a
-- delayed part does: `gate_since` is when its wait began, `gate_checks` how many looks at the count it has had (which sets the gap
-- to the next one). `parts_note` is why the rest of the thread was not sent ("Did not reach 50 likes in 7 days"); the copy itself
-- is published, since its first part is out.
ALTER TABLE publication ADD COLUMN gate_checks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE publication ADD COLUMN gate_since INTEGER;
ALTER TABLE publication ADD COLUMN parts_note TEXT;
-- What the last look read of the first post, and the time that look was due. Posts on one account due within a minute of each other
-- share a look (X bills per post read): a post whose look is due within a minute of gate_look_at reads nothing and uses these.
ALTER TABLE publication ADD COLUMN gate_likes INTEGER;
ALTER TABLE publication ADD COLUMN gate_replies INTEGER;
ALTER TABLE publication ADD COLUMN gate_look_at INTEGER;
