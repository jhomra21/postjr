-- A workspace's Stripe subscription. Written only from verified Stripe webhooks (billing.ts); no row means no plan yet.
-- `event_created` is the newest webhook (UTC ms) that moved the status, so a late older event cannot undo a newer one.
-- `trial_used` stays 1 for good: a workspace has one free trial, however many times it subscribes.
CREATE TABLE subscription (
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
  updated_at INTEGER NOT NULL
);

-- Webhook event ids already handled; Stripe delivers an event more than once.
CREATE TABLE stripe_event (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
