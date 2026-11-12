-- Whether a failed publication was the network refusing the post's content (its media or text): editing the post can fix it, sending it
-- again unchanged cannot. Set only when the failure is recorded; rows that failed before this stay 0, which keeps Retry as their main action.
ALTER TABLE publication ADD COLUMN content_rejected INTEGER NOT NULL DEFAULT 0;
