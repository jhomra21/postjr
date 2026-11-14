-- A later part of a post can wait for the first post's likes or replies. The next part stays in the publication's own row, as a
-- delayed part does: `gate_since` is when its wait began, `gate_checks` how many looks at the count it has had (which sets the gap
-- to the next one). `parts_note` is why the rest of the thread was not sent ("Did not reach 50 likes in 7 days"); the copy itself
-- is published, since its first part is out.
ALTER TABLE publication ADD COLUMN gate_checks INTEGER NOT NULL DEFAULT 0;
ALTER TABLE publication ADD COLUMN gate_since INTEGER;
ALTER TABLE publication ADD COLUMN parts_note TEXT;
