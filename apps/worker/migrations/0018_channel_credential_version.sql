-- Counts every write that changes a channel's credentials or status. A verdict or refresh names the count it
-- read and writes nothing if it moved; millisecond timestamps could not tell two writes in one millisecond apart.
ALTER TABLE channel ADD COLUMN credential_version INTEGER NOT NULL DEFAULT 0;
