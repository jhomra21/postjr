-- Media kept with a draft but not in the post: where each sits on the compose canvas.
-- [{assetId, x, y, w, h, z}] in world pixels; replaced whole on every save like media_json.
ALTER TABLE post ADD COLUMN canvas_json TEXT NOT NULL DEFAULT '[]';
