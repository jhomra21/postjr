-- The $1 card check is gone, so no new row is flagged `trial_refused = 2`. A row that was had no trial: it was cancelled
-- before one began, and Billing offered the trial again. Reset it, so it keeps that offer now that 2 means nothing.
UPDATE subscription SET trial_used = 0, trial_refused = 0 WHERE trial_refused = 2;
