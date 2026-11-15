-- The billing machine's marks and invariants (docs/state-machines/accounts-billing.md, M1 and M9).
-- `workspace.deleting_since`: set when account deletion begins, so a Checkout that completes meanwhile is cancelled at
-- Stripe instead of leaving a subscription no row points at.
-- `workspace.checkout_session_id`: the Checkout the workspace last opened, so a second click reuses it (or is refused
-- once it is paid) instead of opening a second subscription.
-- `subscription.reconciled_at`: when the daily run last compared the subscription with Stripe.
ALTER TABLE workspace ADD COLUMN deleting_since INTEGER;
ALTER TABLE workspace ADD COLUMN checkout_session_id TEXT;

-- subscription is rebuilt to hold two rules a write can no longer break: the grace clock exists exactly while the
-- subscription is past due, and a refused trial is a cancelled subscription. Rows that already break them are
-- repaired in the copy (a refused trial that a late event brought back is no longer refused; a past due row without
-- its start counts from its last update).
CREATE TABLE subscription_new (
  workspace_id TEXT PRIMARY KEY REFERENCES workspace(id),
  stripe_customer_id TEXT NOT NULL UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('trialing', 'active', 'past_due', 'canceled', 'incomplete')),
  trial_end INTEGER,
  current_period_end INTEGER,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  past_due_since INTEGER,
  trial_used INTEGER NOT NULL DEFAULT 0,
  event_created INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  card_hash TEXT,
  trial_refused INTEGER NOT NULL DEFAULT 0,
  reconciled_at INTEGER,
  CHECK ((status = 'past_due') = (past_due_since IS NOT NULL)),
  CHECK (trial_refused = 0 OR status = 'canceled')
);

INSERT INTO subscription_new (workspace_id, stripe_customer_id, stripe_subscription_id, status, trial_end, current_period_end, cancel_at_period_end, past_due_since, trial_used, event_created, updated_at, card_hash, trial_refused)
SELECT workspace_id, stripe_customer_id, stripe_subscription_id, status, trial_end, current_period_end, cancel_at_period_end,
       CASE WHEN status = 'past_due' THEN coalesce(past_due_since, updated_at) END,
       trial_used, event_created, updated_at, card_hash,
       CASE WHEN status = 'canceled' THEN trial_refused ELSE 0 END
FROM subscription;

DROP TABLE subscription;
ALTER TABLE subscription_new RENAME TO subscription;
CREATE INDEX subscription_card_hash ON subscription (card_hash) WHERE card_hash IS NOT NULL;
