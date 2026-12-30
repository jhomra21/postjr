/**
 * The weekly sweep's statement, apart from media.ts so the e2e migration check
 * can run it against a database with no Worker around it.
 *
 * ?1: assets last used (uploaded, or uploaded again) before this time are candidates. ?2: most assets removed. ?3: the workspace swept.
 * Its own rows are all that can name its assets: posts.ts (checkMedia) finds a post's media by workspace, and a series copies its own posts.
 *
 * `named` is built once, in one pass over the workspace's posts and publications: the ids
 * a post's media, canvas and per-account media hold, and the keys a publication's snapshot holds.
 * `threaded` holds the same for thread parts (D1 allows five terms in one
 * compound SELECT, so it is a second set), and the keys of a mixed post's `items` (an Instagram carousel with videos). Each candidate is then a lookup in both. Matching by substring per candidate
 * would read every post and publication again for every asset.
 */
export const ORPHAN_ASSETS_SQL = `WITH named(ref) AS MATERIALIZED (
           SELECT json_extract(m.value, '$.assetId') FROM post p, json_each(p.media_json) m WHERE p.workspace_id = ?3
           UNION SELECT json_extract(c.value, '$.assetId') FROM post p, json_each(p.canvas_json) c WHERE p.workspace_id = ?3
           UNION SELECT json_extract(m.value, '$.assetId') FROM post p JOIN post_variant v ON v.post_id = p.id, json_each(v.media_json) m WHERE p.workspace_id = ?3
           UNION SELECT json_extract(i.value, '$.key') FROM publication pub, json_each(pub.snapshot_json, '$.images') i WHERE pub.workspace_id = ?3
           UNION SELECT json_extract(pub.snapshot_json, '$.video.key') FROM publication pub WHERE pub.workspace_id = ?3),
         threaded(ref) AS MATERIALIZED (
           SELECT json_extract(m.value, '$.assetId') FROM post p, json_each(p.thread_json) t, json_each(t.value, '$.media') m WHERE p.workspace_id = ?3
           UNION SELECT json_extract(i.value, '$.key') FROM publication pub, json_each(pub.snapshot_json, '$.thread') t, json_each(t.value, '$.images') i WHERE pub.workspace_id = ?3
           UNION SELECT json_extract(t.value, '$.video.key') FROM publication pub, json_each(pub.snapshot_json, '$.thread') t WHERE pub.workspace_id = ?3
           UNION SELECT json_extract(i.value, '$.key') FROM publication pub, json_each(pub.snapshot_json, '$.items') i WHERE pub.workspace_id = ?3
           UNION SELECT json_extract(i.value, '$.key') FROM publication pub, json_each(pub.snapshot_json, '$.thread') t, json_each(t.value, '$.items') i WHERE pub.workspace_id = ?3)
         DELETE FROM media_asset WHERE id IN (
           SELECT a.id FROM media_asset a WHERE a.workspace_id = ?3 AND COALESCE(a.last_used_at, a.created_at) < ?1
           AND a.id NOT IN (SELECT ref FROM named WHERE ref IS NOT NULL)
           AND a.id NOT IN (SELECT ref FROM threaded WHERE ref IS NOT NULL)
           AND a.r2_key NOT IN (SELECT ref FROM named WHERE ref IS NOT NULL)
           AND a.r2_key NOT IN (SELECT ref FROM threaded WHERE ref IS NOT NULL)
           LIMIT ?2)
         RETURNING r2_key`
