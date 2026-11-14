-- "Delete everywhere": the post leaves PostJr once no copy of it is still on a network. Network deletion runs in the background, so the wish is kept on the post.
ALTER TABLE post ADD COLUMN remove_when_deleted INTEGER;
