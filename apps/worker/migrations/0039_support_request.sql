-- A bug report, question or idea sent from inside the app. Kept even when mail is off or fails; `emailed_at` is set only once the
-- server accepted the mail to the support inbox. `context` is JSON: build id, user agent, viewport.
CREATE TABLE support_request (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('bug', 'question', 'idea')),
  message TEXT NOT NULL,
  page TEXT,
  context TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  emailed_at INTEGER
);

-- The hourly limit counts a user's recent requests.
CREATE INDEX support_request_user ON support_request (user_id, created_at);
