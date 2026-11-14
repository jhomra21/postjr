-- A rate limit is the network asking for time, not a failed try, so it must not spend the part's attempt budget.
-- `rate_limit_attempts` is how many of `attempt_count` ended in a rate limit; `rate_limit_wait_ms` is the total time those waits
-- were set for. The waits together stop at RATE_LIMIT_PATIENCE_MS. Both start over with each part, like `attempt_count`.
ALTER TABLE publication ADD COLUMN rate_limit_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE publication ADD COLUMN rate_limit_wait_ms INTEGER NOT NULL DEFAULT 0;
