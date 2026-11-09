-- A claim changes what a save or schedule planned from: it reads a post's copies, validates for seconds,
-- then commits fenced on post.mutation_token. Replacing the token in the claim's own statement fails
-- every change that read the post before the claim, whichever path claims (alarm, cron, "post now").
CREATE TRIGGER publication_claim_fences_post
AFTER UPDATE OF state ON publication
WHEN OLD.state = 'scheduled' AND NEW.state = 'claimed'
BEGIN
  UPDATE post SET mutation_token = lower(hex(randomblob(16))) WHERE id = NEW.post_id;
END;
