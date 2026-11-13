-- Outbound webhooks (docs/webhooks.md). An endpoint is an HTTPS URL with its own signing secret; the secret is kept
-- encrypted (the signature needs it) and is answered to the owner once, when the endpoint is created.
CREATE TABLE webhook_endpoint (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  secret_ct BLOB NOT NULL,
  secret_hint TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  -- Deliveries that failed for good in a row (a 4xx answer, or every retry used); 0 after one succeeds.
  failures INTEGER NOT NULL DEFAULT 0,
  disabled_reason TEXT,
  last_attempt_at INTEGER,
  last_status INTEGER,
  last_error TEXT,
  last_success_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (workspace_id, url)
);

-- One event for one endpoint. `pending` rows are retried by the sweep at next_attempt_at; a new row starts one
-- grace period out, so only a lost queue message is ever sent again by the sweep. dedupe_key makes an event that is
-- announced twice (the publisher announces after every message) one delivery.
CREATE TABLE webhook_delivery (
  id TEXT PRIMARY KEY,
  endpoint_id TEXT NOT NULL REFERENCES webhook_endpoint(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  type TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  body TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'delivered', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  last_status INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (endpoint_id, dedupe_key)
);
CREATE INDEX webhook_delivery_due ON webhook_delivery (next_attempt_at) WHERE state = 'pending';
CREATE INDEX webhook_delivery_workspace_due ON webhook_delivery (workspace_id, next_attempt_at) WHERE state = 'pending';
CREATE INDEX webhook_delivery_created ON webhook_delivery (created_at);
CREATE INDEX webhook_endpoint_workspace ON webhook_endpoint (workspace_id);
