-- A TikTok copy sent to the creator's inbox as a draft (Content Posting API, upload): TikTok has it, but nothing is
-- posted until the creator finishes it in the TikTok app. It ends `published` like any copy TikTok accepted and says so here.
ALTER TABLE publication ADD COLUMN inbox INTEGER NOT NULL DEFAULT 0 CHECK (inbox IN (0, 1));
