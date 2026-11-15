/**
 * The weekly sweep's statement, apart from media.ts so the e2e migration check
 * can run it against a database with no Worker around it.
 *
 * ?1: assets last used (uploaded, or uploaded again) before this time are candidates. ?2: most assets removed.
 *
 * `named` is built once, in one pass over the posts and publications: the ids
 * a post's media, canvas and per-account media hold, and the keys a publication's snapshot holds.
 * `threaded` holds the same for thread parts (D1 allows five terms in one
 * compound SELECT, so it is a second set), and the keys of a mixed post's `items` (an Instagram carousel with videos). Each candidate is then a lookup in both. Matching by substring per candidate
 * would read every post and publication again for every asset.
 */
export const ORPHAN_ASSETS_SQL = `WITH named(ref) AS MATERIALIZED (
           SELECT json_extract(m.value, '$.assetId') FROM post p, json_each(p.media_json) m
           UNION SELECT json_extract(c.value, '$.assetId') FROM post p, json_each(p.canvas_json) c
           UNION SELECT json_extract(m.value, '$.assetId') FROM post_variant v, json_each(v.media_json) m
           UNION SELECT json_extract(i.value, '$.key') FROM publication pub, json_each(pub.snapshot_json, '$.images') i
           UNION SELECT json_extract(pub.snapshot_json, '$.video.key') FROM publication pub),
         threaded(ref) AS MATERIALIZED (
           SELECT json_extract(m.value, '$.assetId') FROM post p, json_each(p.thread_json) t, json_each(t.value, '$.media') m
           UNION SELECT json_extract(i.value, '$.key') FROM publication pub, json_each(pub.snapshot_json, '$.thread') t, json_each(t.value, '$.images') i
           UNION SELECT json_extract(t.value, '$.video.key') FROM publication pub, json_each(pub.snapshot_json, '$.thread') t
           UNION SELECT json_extract(i.value, '$.key') FROM publication pub, json_each(pub.snapshot_json, '$.items') i
           UNION SELECT json_extract(i.value, '$.key') FROM publication pub, json_each(pub.snapshot_json, '$.thread') t, json_each(t.value, '$.items') i)
         DELETE FROM media_asset WHERE id IN (
           SELECT a.id FROM media_asset a WHERE COALESCE(a.last_used_at, a.created_at) < ?1
           AND a.id NOT IN (SELECT ref FROM named WHERE ref IS NOT NULL)
           AND a.id NOT IN (SELECT ref FROM threaded WHERE ref IS NOT NULL)
           AND a.r2_key NOT IN (SELECT ref FROM named WHERE ref IS NOT NULL)
           AND a.r2_key NOT IN (SELECT ref FROM threaded WHERE ref IS NOT NULL)
           LIMIT ?2)
         RETURNING r2_key`
