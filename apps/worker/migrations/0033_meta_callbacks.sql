-- Meta's deauthorize and data-deletion callbacks name a person by an app-scoped
-- user id. Threads' is the channel's external_id. Instagram connects through
-- Facebook Login, so its id is the Facebook user's, which is not the Instagram
-- account's id: it is kept here, in the clear, so a callback can find the channel
-- without opening every sealed credential.
ALTER TABLE channel ADD COLUMN meta_user_id TEXT;
CREATE INDEX channel_meta_user ON channel (network, meta_user_id) WHERE meta_user_id IS NOT NULL;

-- One row per data-deletion request Meta sent, so the confirmation code it was
-- given opens a status page. Nothing in it names the person.
CREATE TABLE data_deletion_request (
  code TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  channels INTEGER NOT NULL,
  requested_at INTEGER NOT NULL
);
