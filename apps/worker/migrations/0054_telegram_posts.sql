-- Messages Telegram's webhook delivered from chats PostJr posts to. The Bot API cannot read a message back, so a post whose
-- answer was lost is looked up here (docs/networks/telegram.md). Only a hash of the text is kept, and rows go after a week.
CREATE TABLE telegram_post (
  chat_id TEXT NOT NULL,
  message_id INTEGER NOT NULL,
  -- The album a photo or video belongs to, when it has one.
  group_id TEXT,
  text_key TEXT NOT NULL,
  posted_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, message_id)
);

CREATE INDEX telegram_post_recent ON telegram_post (posted_at);
