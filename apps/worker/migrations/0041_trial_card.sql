-- One free trial per card (docs/research/abuse-limits-plan.md, item 9). `card_hash` is the SHA-256 of the card's Stripe
-- fingerprint, kept only for a checkout that began with a trial; another workspace that checks out with the same card
-- is cancelled at once and flagged `trial_refused` until its plan starts again, so Billing can say why.
ALTER TABLE subscription ADD COLUMN card_hash TEXT;
ALTER TABLE subscription ADD COLUMN trial_refused INTEGER NOT NULL DEFAULT 0;
CREATE INDEX subscription_card_hash ON subscription (card_hash) WHERE card_hash IS NOT NULL;
