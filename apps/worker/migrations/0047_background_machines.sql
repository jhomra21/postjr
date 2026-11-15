-- Background machines (docs/state-machines/background.md, batch C).

-- A failed webhook delivery says why. 'endpoint_disabled' is an event that was not sent (or was cancelled in the queue)
-- because its endpoint is off: the endpoint counts them so the owner knows what a re-enable did not bring back.
-- 'unfinished' is a last attempt whose result was never written.
ALTER TABLE webhook_delivery ADD COLUMN fail_reason TEXT CHECK (fail_reason IN ('exhausted', 'rejected', 'endpoint_disabled', 'unfinished'));

UPDATE webhook_delivery SET fail_reason = CASE
  WHEN last_error = 'The endpoint is disabled.' THEN 'endpoint_disabled'
  WHEN attempt_count >= 7 THEN 'exhausted'
  ELSE 'rejected' END
WHERE state = 'failed';

-- Deliveries whose seventh attempt never wrote a result stayed pending for good; the sweep now fails them, and this
-- does the same for the ones already there.
UPDATE webhook_delivery SET state = 'failed', fail_reason = 'unfinished', last_error = 'The last attempt did not finish.'
WHERE state = 'pending' AND attempt_count >= 7;

-- The last time an upload of the same bytes found this asset. The orphan sweep ages an asset from here, so a file the
-- owner just uploaded again is not removed for having been first uploaded long ago. created_at stays the upload quota's clock.
ALTER TABLE media_asset ADD COLUMN last_used_at INTEGER;
