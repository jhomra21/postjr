# Scale test, 2026-12-30, commit 288ebd5d+dirty

Sizes 400 and 4000 workspaces. Full data: 2026-12-30-scale-before.json.

## Statements that grow with other workspaces

| # | probe | rows at 400 | rows at 4,000 | growth | returned | calls | max ms | source | endpoints | SQL | plan |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | cron | 900,006 | 7,786,237 | 8.7 | 100 | 1 | 3,839 | apps/worker/src/media-sweep.ts:13 | cron daily | WITH named(ref) AS MATERIALIZED ( SELECT json_extract(m.value, '$.assetId') FROM post p, json_each(p.media_json) m UNION | SEARCH media_asset USING COVERING INDEX sqlite_autoindex_media_asset_1 (id=?) / LIST SUBQUERY 15 / SCAN a / LIST SUBQUERY 11 / MATERIALIZE named / MERGE (UNION) |
| 2 | large | 334,668 | 2,832,200 | 8.5 | 0 | 1 | 229 | apps/worker/src/post-deletion.ts:70 | DELETE /v1/posts/:id | DELETE FROM publication WHERE post_id IN (SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_ | SEARCH publication USING INDEX publication_post (post_id=?) / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_workspace_updated (workspace_id=?) / LIST  |
| 3 | small | 329,675 | 2,827,207 | 8.6 | 0 | 1 | 244 | apps/worker/src/post-deletion.ts:70 | DELETE /v1/posts/:id | DELETE FROM publication WHERE post_id IN (SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_ | SEARCH publication USING INDEX publication_post (post_id=?) / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_workspace_updated (workspace_id=?) / LIST  |
| 4 | cron | 276,381 | 2,370,710 | 8.6 | 500 | 1 | 1,328 | apps/worker/src/publisher/cron.ts:49 | cron daily | SELECT workspace_id, MIN(t) AS at FROM (SELECT workspace_id, MIN(due_at) AS t FROM publication WHERE state = 'scheduled' | CO-ROUTINE (subquery-5) / COMPOUND QUERY / LEFT-MOST SUBQUERY / SCAN publication USING INDEX publication_workspace_due / CORRELATED SCALAR SUBQUERY 1 / SEARCH p |
| 5 | cron | 178,910 | 1,533,836 | 8.6 | 0 | 1 | 437 | apps/worker/src/publisher/cron.ts:122 | cron daily | DELETE FROM publication_metric WHERE read_at < ?1 AND publication_id IN (SELECT p.id FROM publication p JOIN channel c O | SEARCH publication_metric USING PRIMARY KEY (publication_id=? AND read_at<?) / LIST SUBQUERY 1 / SCAN p / SEARCH c USING INDEX sqlite_autoindex_channel_1 (id=?) |
| 6 | cron | 89,979 | 767,442 | 8.5 | 25 | 2 | 381 | apps/worker/src/publisher/held.ts:11 | cron hourly; cron daily | UPDATE publication SET state = 'claimed', claim_token = ?1, lease_until = ?2, updated_at = ?3 WHERE id IN (SELECT id FRO | SEARCH publication USING COVERING INDEX sqlite_autoindex_publication_1 (id=?) / LIST SUBQUERY 2 / SCAN publication / CORRELATED SCALAR SUBQUERY 1 / SEARCH post  |
| 7 | cron | 89,456 | 766,919 | 8.6 | 0 | 2 | 410 | apps/worker/src/publisher/due.ts:128 | cron hourly; cron daily | UPDATE publication SET state = 'failed', claim_token = NULL, lease_until = NULL, updated_at = ?1, error_code = 'unconfir | SCAN publication |
| 8 | large | 87,427 | 711,810 | 8.1 | 0 | 1 | 69 | apps/worker/src/post-deletion.ts:68 | DELETE /v1/posts/:id | DELETE FROM publish_attempt WHERE publication_id IN (SELECT id FROM publication WHERE post_id IN (SELECT id FROM post WH | SCAN publish_attempt / LIST SUBQUERY 4 / SEARCH publication USING INDEX publication_post (post_id=?) / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_w |
| 9 | small | 82,437 | 706,820 | 8.6 | 0 | 1 | 73 | apps/worker/src/post-deletion.ts:68 | DELETE /v1/posts/:id | DELETE FROM publish_attempt WHERE publication_id IN (SELECT id FROM publication WHERE post_id IN (SELECT id FROM post WH | SCAN publish_attempt / LIST SUBQUERY 4 / SEARCH publication USING INDEX publication_post (post_id=?) / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_w |
| 10 | small | 82,411 | 706,794 | 8.6 | 1 | 5 | 81 | apps/worker/src/publications.ts:336 | GET /v1/publications/:id | SELECT * FROM publish_attempt WHERE publication_id = ?1 ORDER BY started_at | SCAN publish_attempt / USE TEMP B-TREE FOR ORDER BY |
| 11 | large | 82,411 | 706,794 | 8.6 | 1 | 5 | 59 | apps/worker/src/publications.ts:336 | GET /v1/publications/:id | SELECT * FROM publish_attempt WHERE publication_id = ?1 ORDER BY started_at | SCAN publish_attempt / USE TEMP B-TREE FOR ORDER BY |
| 12 | cron | 1,214 | 12,014 | 9.9 | 0 | 1 | 2 | apps/worker/src/publisher/cron.ts:127 | cron daily | DELETE FROM channel_daily WHERE day < ?1 AND channel_id IN (SELECT id FROM channel WHERE network = 'youtube') | SEARCH channel_daily USING PRIMARY KEY (channel_id=? AND day<?) / LIST SUBQUERY 1 / SCAN channel |
| 13 | cron | 1,212 | 12,012 | 9.9 | 600 | 1 | 3 | apps/worker/src/publisher/cron.ts:94 | cron daily | SELECT id FROM channel WHERE status = 'active' AND access_expires_at IS NOT NULL AND access_expires_at < ?1 | SCAN channel |
| 14 | cron | 1,212 | 12,012 | 9.9 | 12,012 | 1 | 8 | apps/worker/src/publisher/cron.ts:103 | cron daily | SELECT id FROM channel WHERE status = 'active' AND (last_checked_at IS NULL OR last_checked_at < ?1) | SCAN channel |
| 15 | cron | 1,212 | 12,012 | 9.9 | 0 | 1 | 2 | apps/worker/src/channels.ts:491 | cron daily | SELECT id FROM channel WHERE network = 'youtube' AND status = 'needs_reconnect' AND purge_after IS NOT NULL AND purge_af | SCAN channel |
| 16 | cron | 806 | 8,006 | 9.9 | 50 | 1 | 1 | apps/worker/src/billing-reconcile.ts:55 | cron daily | SELECT workspace_id, stripe_subscription_id, status FROM subscription WHERE status IN ('trialing', 'active', 'past_due', | SCAN subscription / USE TEMP B-TREE FOR ORDER BY |
| 17 | small | 48 | 7,728 | 161 | 1 | 5 | 2 | apps/worker/src/http.ts:152 | GET /v1/connected-agents | SELECT a.id, c.name, a.createdAt AS approved_at, c.softwareVersion AS software_version, c.uri, (SELECT MAX(token_created | SEARCH a USING INDEX oauthConsent_userId_idx (userId=?) / SEARCH c USING INDEX sqlite_autoindex_oauthClient_2 (clientId=?) / CORRELATED SCALAR SUBQUERY 3 / CO-R |
| 18 | small | 403 | 4,003 | 9.9 | 1 | 153 | 1 | apps/worker/src/caller.ts:73 | 39 endpoints | SELECT workspace_id FROM workspace_member WHERE user_id = ?1 | SCAN workspace_member USING COVERING INDEX sqlite_autoindex_workspace_member_1 |
| 19 | large | 403 | 4,003 | 9.9 | 1 | 153 | 1 | apps/worker/src/caller.ts:73 | 39 endpoints | SELECT workspace_id FROM workspace_member WHERE user_id = ?1 | SCAN workspace_member USING COVERING INDEX sqlite_autoindex_workspace_member_1 |
| 20 | cron | 314 | 2,942 | 9.4 | 792 | 1 | 5 | apps/worker/src/metrics.ts:54 | cron hourly | SELECT DISTINCT p.channel_id FROM publication p JOIN channel c ON c.id = p.channel_id WHERE p.metrics_due_at <= ?1 AND c | SEARCH p USING INDEX publication_metrics_due (metrics_due_at<?) / SEARCH c USING INDEX sqlite_autoindex_channel_1 (id=?) / LIST SUBQUERY 1 / SCAN json_each VIRT |
| 21 | cron | 177 | 1,645 | 9.3 | 411 | 1 | 1 | apps/worker/src/publisher/cron.ts:49 | cron daily | SELECT workspace_id, MIN(t) AS at FROM (SELECT workspace_id, MIN(next_check_at) AS t FROM feed WHERE status = 'active' G | CO-ROUTINE (subquery-2) / COMPOUND QUERY / LEFT-MOST SUBQUERY / SCAN feed USING INDEX sqlite_autoindex_feed_2 / UNION ALL / SCAN webhook_delivery USING COVERING |
| 22 | cron | 56 | 492 | 8.8 | 0 | 792 | 4 | apps/worker/src/metrics.ts:85 | cron hourly (queue) | UPDATE publication SET metrics_due_at = NULL WHERE channel_id = ?1 AND metrics_due_at <= ?2 | SEARCH publication USING INDEX publication_metrics_due (metrics_due_at<?) |
| 23 | small | 42 | 398 | 9.5 | 0 | 5 | 0 | apps/worker/src/http.ts:132 | GET /v1/api-keys | SELECT id, name, prefix, created_at, last_used_at FROM api_key WHERE workspace_id = ?1 AND revoked_at IS NULL ORDER BY c | SCAN api_key / USE TEMP B-TREE FOR ORDER BY |
| 24 | large | 42 | 398 | 9.5 | 1 | 5 | 0 | apps/worker/src/http.ts:132 | GET /v1/api-keys | SELECT id, name, prefix, created_at, last_used_at FROM api_key WHERE workspace_id = ?1 AND revoked_at IS NULL ORDER BY c | SCAN api_key / USE TEMP B-TREE FOR ORDER BY |
| 25 | small | 37 | 217 | 5.9 | 0 | 1 | 1 | apps/worker/src/post-deletion.ts:67 | DELETE /v1/posts/:id | UPDATE series SET state = 'stopped', stop_reason = 'The post was deleted.', updated_at = ?3 WHERE state = 'active' AND l | SCAN series / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_workspace_updated (workspace_id=?) / LIST SUBQUERY 1 / SCAN json_each VIRTUAL TABLE INDEX  |
| 26 | cron | 1 | 91 | 91 | 0 | 1 | 0 | apps/worker/src/publisher/cron.ts:135 | cron daily | DELETE FROM webhook_delivery WHERE created_at < ?1 | SEARCH webhook_delivery USING INDEX webhook_delivery_created (created_at<?) |

## Heavy for the large account, not growing

| # | probe | rows at 400 | rows at 4,000 | growth | returned | calls | max ms | source | endpoints | SQL | plan |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | large | 80,004 | 80,004 | 1 | 1 | 5 | 21 | apps/worker/src/http.ts:152 | GET /v1/connected-agents | SELECT a.id, c.name, a.createdAt AS approved_at, c.softwareVersion AS software_version, c.uri, (SELECT MAX(token_created | SEARCH a USING INDEX oauthConsent_userId_idx (userId=?) / SEARCH c USING INDEX sqlite_autoindex_oauthClient_2 (clientId=?) / CORRELATED SCALAR SUBQUERY 3 / CO-R |
| 2 | large | 24,897 | 24,882 | 1 | 3 | 15 | 18 | apps/worker/src/analytics.ts:15 | GET /v1/analytics (30 days); GET /v1/analytics (7 days); GET /v1/analytics (90 days) | SELECT p.channel_id, COUNT(*) AS read, SUM(m.views) AS views, SUM(m.likes) AS likes, SUM(m.replies) AS replies, SUM(m.re | SEARCH p USING INDEX publication_workspace_due_all (workspace_id=?) / LIST SUBQUERY 2 / SCAN json_each VIRTUAL TABLE INDEX 1: / CREATE BLOOM FILTER / SEARCH m U |
| 3 | large | 24,897 | 24,882 | 1 | 10 | 15 | 15 | apps/worker/src/analytics.ts:59 | GET /v1/analytics (30 days); GET /v1/analytics (7 days); GET /v1/analytics (90 days) | SELECT p.id, p.post_id, p.channel_id, p.external_url, p.published_at, p.metrics_due_at, m.read_at, json_extract(p.snapsh | SEARCH p USING INDEX publication_workspace_due_all (workspace_id=?) / LIST SUBQUERY 2 / SCAN json_each VIRTUAL TABLE INDEX 1: / CREATE BLOOM FILTER / SEARCH m U |
| 4 | large | 21,601 | 21,591 | 1 | 0 | 15 | 19 | apps/worker/src/analytics.ts:59 | GET /v1/analytics (30 days); GET /v1/analytics (7 days); GET /v1/analytics (90 days) | SELECT p.id, p.post_id, p.channel_id, p.external_url, p.published_at, p.metrics_due_at, m.read_at, json_extract(p.snapsh | SEARCH p USING INDEX publication_workspace_due_all (workspace_id=?) / LIST SUBQUERY 2 / SCAN json_each VIRTUAL TABLE INDEX 1: / CREATE BLOOM FILTER / SEARCH m U |
| 5 | large | 18,303 | 18,298 | 1 | 3 | 15 | 9 | apps/worker/src/analytics.ts:66 | GET /v1/analytics (30 days); GET /v1/analytics (7 days); GET /v1/analytics (90 days) | SELECT channel_id, COUNT(*) AS posts FROM publication p WHERE p.workspace_id = ?1 AND p.state = 'published' AND p.publis | SEARCH p USING INDEX publication_workspace_due_all (workspace_id=?) / LIST SUBQUERY 1 / SCAN json_each VIRTUAL TABLE INDEX 1: / CREATE BLOOM FILTER / USE TEMP B |
| 6 | large | 16,829 | 16,832 | 1 | 501 | 45 | 11 | apps/worker/src/publications.ts:129 | 9 endpoints | SELECT p.*, c.network, c.handle, o.needs_approval, o.review_state, s.id AS series_id, s.state AS series_state, s.rule_js | SEARCH p USING INDEX publication_workspace_due_all (workspace_id=?) / LIST SUBQUERY 8 / SCAN json_each VIRTUAL TABLE INDEX 1: / CREATE BLOOM FILTER / CORRELATED |
| 7 | large | 15,002 | 15,002 | 1 | 1 | 3 | 11 | apps/worker/src/post-limits.ts:161 | POST /v1/posts/:id/schedule; POST /v1/posts/:id/schedule (reschedule); POST /v1/posts/:id/schedule (publish now) | SELECT COUNT(*) AS n FROM publication WHERE workspace_id = ?1 AND state = 'scheduled' AND post_id <> ?2 | SEARCH publication USING INDEX publication_workspace_due_all (workspace_id=?) |
| 8 | large | 5,977 | 5,985 | 1 | 600 | 38 | 4 | apps/worker/src/publications.ts:129 | 12 endpoints | SELECT p.*, c.network, c.handle, o.needs_approval, o.review_state, s.id AS series_id, s.state AS series_state, s.rule_js | SEARCH o USING INDEX sqlite_autoindex_post_1 (id=?) / LIST SUBQUERY 8 / SCAN json_each VIRTUAL TABLE INDEX 1: / REUSE LIST SUBQUERY 8 / SEARCH post USING INDEX  |
| 9 | large | 5,026 | 5,206 | 1 | 0 | 1 | 0 | apps/worker/src/post-deletion.ts:67 | DELETE /v1/posts/:id | UPDATE series SET state = 'stopped', stop_reason = 'The post was deleted.', updated_at = ?3 WHERE state = 'active' AND l | SCAN series / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_workspace_updated (workspace_id=?) / LIST SUBQUERY 1 / SCAN json_each VIRTUAL TABLE INDEX  |
| 10 | large | 5,020 | 5,020 | 1 | 0 | 1 | 1 | apps/worker/src/post-deletion.ts:69 | DELETE /v1/posts/:id | DELETE FROM publication_part WHERE publication_id IN (SELECT id FROM publication WHERE post_id IN (SELECT id FROM post W | SEARCH publication_part USING COVERING INDEX sqlite_autoindex_publication_part_1 (publication_id=?) / LIST SUBQUERY 4 / SEARCH publication USING INDEX publicati |
| 11 | large | 5,005 | 5,005 | 1 | 0 | 1 | 0 | apps/worker/src/post-deletion.ts:62 | DELETE /v1/posts/:id | DELETE FROM post WHERE id IN (SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2))) | SEARCH post USING COVERING INDEX sqlite_autoindex_post_1 (id=?) / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_workspace_updated (workspace_id=?) / L |
| 12 | large | 5,003 | 5,003 | 1 | 0 | 1 | 0 | apps/worker/src/accounts.ts:68 | DELETE /v1/posts/:id | DELETE FROM post_variant WHERE post_id IN (SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM json | SEARCH post_variant USING COVERING INDEX sqlite_autoindex_post_variant_1 (post_id=?) / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_workspace_updated |
| 13 | large | 5,003 | 5,003 | 1 | 0 | 1 | 1 | apps/worker/src/post-deletion.ts:72 | DELETE /v1/posts/:id | DELETE FROM review_comment WHERE post_id IN (SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM js | SEARCH review_comment USING COVERING INDEX review_comment_post (post_id=?) / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_workspace_updated (workspac |
| 14 | large | 5,003 | 5,003 | 1 | 0 | 1 | 0 | apps/worker/src/post-deletion.ts:73 | DELETE /v1/posts/:id | DELETE FROM review_link WHERE post_id IN (SELECT id FROM post WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_ | SEARCH review_link USING COVERING INDEX review_link_post (post_id=?) / LIST SUBQUERY 2 / SEARCH post USING COVERING INDEX post_workspace_updated (workspace_id=? |
| 15 | large | 5,001 | 5,001 | 1 | 201 | 20 | 6 | apps/worker/src/posts.ts:140 | 4 endpoints | SELECT * FROM post WHERE workspace_id = ?1 AND (?4 IS NULL OR instr(lower(body), lower(?4)) > 0) ORDER BY updated_at DES | SEARCH post USING INDEX post_workspace_updated (workspace_id=?) |
| 16 | large | 2,001 | 2,001 | 1 | 0 | 9 | 1 | apps/worker/src/media.ts:177 | 7 endpoints | SELECT * FROM media_asset WHERE workspace_id = ?1 AND id IN (SELECT value FROM json_each(?2)) | SEARCH media_asset USING INDEX media_asset_workspace_created (workspace_id=?) / LIST SUBQUERY 1 / SCAN json_each VIRTUAL TABLE INDEX 1: / CREATE BLOOM FILTER |
| 17 | large | 490 | 486 | 1 | 43 | 38 | 1 | apps/worker/src/posts.ts:76 | 12 endpoints | SELECT post_id, channel_id, body, media_json, settings_json FROM post_variant WHERE post_id IN (SELECT value FROM json_e | SEARCH post_variant USING INDEX sqlite_autoindex_post_variant_1 (post_id=?) / LIST SUBQUERY 1 / SCAN json_each VIRTUAL TABLE INDEX 1: |
| 18 | large | 463 | 460 | 1 | 20 | 38 | 1 | apps/worker/src/short-links.ts:34 | 12 endpoints | SELECT post_id, code, url, clicks FROM short_link WHERE post_id IN (SELECT value FROM json_each(?1)) ORDER BY created_at | SEARCH short_link USING INDEX short_link_post_url (post_id=?) / LIST SUBQUERY 1 / SCAN json_each VIRTUAL TABLE INDEX 1: / USE TEMP B-TREE FOR ORDER BY |
| 19 | large | 408 | 408 | 1 | 4 | 38 | 1 | apps/worker/src/posts.ts:87 | 12 endpoints | SELECT post_id, COUNT(*) AS n FROM review_comment WHERE kind = 'comment' AND resolved_at IS NULL AND post_id IN (SELECT  | SEARCH review_comment USING INDEX review_comment_post (post_id=?) / LIST SUBQUERY 1 / SCAN json_each VIRTUAL TABLE INDEX 1: |
| 20 | large | 334 | 325 | 1 | 3 | 3 | 1 | apps/worker/src/post-limits.ts:97 | POST /v1/posts/:id/schedule; POST /v1/posts/:id/schedule (reschedule); POST /v1/posts/:id/schedule (publish now) | SELECT p.channel_id, c.network, SUM(1 + coalesce(json_array_length(p.snapshot_json, '$.thread'), 0)) AS units FROM publi | SEARCH p USING INDEX publication_workspace_due_all (workspace_id=? AND due_at>? AND due_at<?) / SEARCH c USING INDEX sqlite_autoindex_channel_1 (id=?) / USE TEM |
| 21 | large | 212 | 212 | 1 | 1 | 3 | 0 | apps/worker/src/post-limits.ts:22 | POST /v1/posts (draft) | SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM post WHERE workspace_id = ?1 AND created_at > ?2 | SEARCH post USING COVERING INDEX post_workspace_created (workspace_id=? AND created_at>?) |
| 22 | large | - | 206 | - | 0 | 1 | 0 | apps/worker/src/series.ts:96 | POST /v1/posts/:id/cancel | SELECT * FROM series s WHERE s.state = 'active' AND (?1 IS NULL OR s.workspace_id = ?1) AND NOT EXISTS ( SELECT 1 FROM p | SCAN s / LIST SUBQUERY 3 / SCAN json_each VIRTUAL TABLE INDEX 1: / CREATE BLOOM FILTER / CORRELATED SCALAR SUBQUERY 2 / SEARCH publication USING INDEX publicati |
| 23 | large | - | 206 | - | 0 | 1 | 1 | apps/worker/src/series.ts:96 | POST /v1/posts/:id/schedule (publish now) | SELECT * FROM series s WHERE s.state = 'active' AND (?1 IS NULL OR s.workspace_id = ?1) AND NOT EXISTS ( SELECT 1 FROM p | SCAN s / LIST SUBQUERY 3 / SCAN json_each VIRTUAL TABLE INDEX 1: / CREATE BLOOM FILTER / CORRELATED SCALAR SUBQUERY 2 / SEARCH publication USING INDEX publicati |
| 24 | large | - | 204 | - | 0 | 1 | 0 | apps/worker/src/series.ts:99 | POST /v1/posts/:id/cancel | SELECT DISTINCT s.workspace_id FROM series s WHERE s.state = 'active' AND (?1 IS NULL OR s.workspace_id = ?1) AND NOT EX | SCAN s USING INDEX series_workspace / CORRELATED SCALAR SUBQUERY 2 / SEARCH publication USING INDEX publication_post (post_id=?) / CORRELATED SCALAR SUBQUERY 1  |
| 25 | large | - | 204 | - | 0 | 1 | 1 | apps/worker/src/series.ts:99 | POST /v1/posts/:id/schedule (publish now) | SELECT DISTINCT s.workspace_id FROM series s WHERE s.state = 'active' AND (?1 IS NULL OR s.workspace_id = ?1) AND NOT EX | SCAN s USING INDEX series_workspace / CORRELATED SCALAR SUBQUERY 2 / SEARCH publication USING INDEX publication_post (post_id=?) / CORRELATED SCALAR SUBQUERY 1  |

## Endpoints, by rows read at 4,000

| probe | endpoint | D1 queries | round trips | rows at 400 | rows at 4,000 | written | ms at 400 | ms at 4,000 |
|---|---|---|---|---|---|---|---|---|
| large | DELETE /v1/posts/:id | 16 | 9 | 452,574 | 3,578,269 | 11 | 50 | 312 |
| small | DELETE /v1/posts/:id | 16 | 9 | 412,658 | 3,538,353 | 11 | 50 | 333 |
| large | GET /v1/publications/:id | 5 | 5 | 82,822 | 710,806 | 0 | 14 | 62 |
| small | GET /v1/publications/:id | 5 | 5 | 82,822 | 710,805 | 0 | 15 | 66 |
| large | GET /v1/analytics (90 days) | 9 | 9 | 90,672 | 94,227 | 0 | 63 | 68 |
| large | GET /v1/connected-agents | 4 | 4 | 80,409 | 84,009 | 0 | 39 | 26 |
| large | GET /v1/analytics (30 days) | 9 | 9 | 70,503 | 74,058 | 0 | 55 | 53 |
| large | GET /v1/analytics (7 days) | 9 | 9 | 62,733 | 66,342 | 0 | 50 | 47 |
| large | POST /v1/posts/:id/schedule (publish now) | 33 | 31 | 17,648 | 21,606 | 18 | 44 | 42 |
| large | POST /v1/posts/:id/schedule (reschedule) | 32 | 28 | 17,888 | 21,479 | 23 | 50 | 49 |
| large | POST /v1/posts/:id/schedule | 32 | 28 | 17,812 | 21,412 | 21 | 55 | 54 |
| large | GET /v1/publications (calendar, week) | 4 | 4 | 17,234 | 20,837 | 0 | 16 | 12 |
| large | GET /v1/publications?state=unconfirmed&limit=200 | 4 | 4 | 15,424 | 19,023 | 0 | 13 | 15 |
| large | GET /v1/publications?state=failed&limit=200 | 4 | 4 | 8,660 | 12,148 | 0 | 16 | 17 |
| small | GET /v1/connected-agents | 4 | 4 | 453 | 11,733 | 0 | 6 | 6 |
| large | GET /v1/posts?limit=200 | 8 | 8 | 7,944 | 11,545 | 0 | 22 | 25 |
| large | GET /v1/publications (calendar, month 3 back) | 4 | 4 | 6,525 | 10,120 | 0 | 17 | 17 |
| large | GET /v1/posts?q=nothingmatchesthis&limit=20 | 8 | 8 | 5,412 | 9,012 | 0 | 13 | 13 |
| large | GET /v1/publications (calendar, 30 days) | 4 | 4 | 4,531 | 8,125 | 0 | 19 | 15 |
| large | GET /v1/publications?state=scheduled,claimed,publishing,processing&limit=500 | 4 | 4 | 4,528 | 8,122 | 0 | 16 | 16 |
| large | GET /v1/posts?q=launch&limit=20 | 8 | 8 | 3,064 | 6,717 | 0 | 13 | 14 |
| large | POST /v1/posts (draft) | 16 | 15 | 2,643 | 6,243 | 4 | 15 | 15 |
| large | PATCH /v1/posts/:id (edit) | 19 | 18 | 2,443 | 6,043 | 2 | 18 | 22 |
| large | POST /v1/posts/check | 6 | 6 | 2,421 | 6,021 | 0 | 8 | 19 |
| large | GET /v1/publications?state=published,failed,cancelled&limit=200 | 4 | 4 | 2,323 | 5,921 | 0 | 8 | 10 |
| large | GET /v1/publications?state=published&limit=200 | 4 | 4 | 2,303 | 5,903 | 0 | 9 | 12 |
| large | GET /v1/posts?limit=50 | 8 | 8 | 2,286 | 5,883 | 0 | 12 | 13 |
| small | POST /v1/posts/:id/schedule (publish now) | 33 | 31 | 566 | 4,526 | 18 | 36 | 33 |
| small | POST /v1/posts/:id/cancel | 14 | 13 | 533 | 4,493 | 3 | 15 | 15 |
| large | POST /v1/posts/:id/cancel | 14 | 13 | 533 | 4,493 | 3 | 18 | 17 |
| small | GET /v1/api-keys | 4 | 4 | 447 | 4,403 | 0 | 6 | 5 |
| large | GET /v1/api-keys | 4 | 4 | 447 | 4,403 | 0 | 6 | 4 |
| small | GET /v1/posts?limit=200 | 8 | 8 | 659 | 4,263 | 0 | 11 | 10 |
| small | GET /v1/posts?limit=50 | 8 | 8 | 659 | 4,263 | 0 | 11 | 9 |
| small | GET /v1/analytics (30 days) | 9 | 9 | 641 | 4,241 | 0 | 13 | 11 |
| small | GET /v1/analytics (7 days) | 9 | 9 | 641 | 4,241 | 0 | 12 | 10 |
| small | GET /v1/analytics (90 days) | 9 | 9 | 641 | 4,241 | 0 | 11 | 10 |
| small | POST /v1/posts/:id/schedule (reschedule) | 32 | 28 | 584 | 4,184 | 23 | 32 | 31 |
| small | GET /v1/publications (calendar, 30 days) | 4 | 4 | 538 | 4,141 | 0 | 7 | 6 |
| small | POST /v1/posts/:id/schedule | 32 | 28 | 526 | 4,132 | 21 | 38 | 39 |
| large | GET /v1/publications (API key) | 2 | 2 | 4,125 | 4,119 | 0 | 13 | 14 |
| small | GET /v1/publications?state=published,failed,cancelled&limit=200 | 4 | 4 | 504 | 4,110 | 0 | 6 | 5 |
| small | GET /v1/publications (calendar, week) | 4 | 4 | 486 | 4,101 | 0 | 7 | 6 |
| small | GET /v1/publications?state=published&limit=200 | 4 | 4 | 494 | 4,093 | 0 | 5 | 6 |
| small | GET /v1/publications?state=scheduled,claimed,publishing,processing&limit=500 | 4 | 4 | 464 | 4,066 | 0 | 5 | 5 |
| small | PATCH /v1/posts/:id (edit) | 19 | 18 | 444 | 4,044 | 2 | 21 | 19 |
| large | GET /v1/posts/:id | 8 | 8 | 441 | 4,037 | 0 | 11 | 8 |
| small | POST /v1/posts (draft) | 16 | 15 | 437 | 4,037 | 4 | 16 | 15 |
| small | GET /v1/publications?state=failed&limit=200 | 4 | 4 | 427 | 4,033 | 0 | 5 | 5 |
| small | GET /v1/feeds | 4 | 4 | 432 | 4,032 | 0 | 5 | 5 |
| small | GET /v1/posts/:id | 8 | 8 | 433 | 4,032 | 0 | 11 | 9 |
| large | GET /v1/feeds | 4 | 4 | 431 | 4,031 | 0 | 6 | 4 |
| small | GET /v1/publications?state=unconfirmed&limit=200 | 4 | 4 | 431 | 4,027 | 0 | 5 | 5 |
| small | GET /v1/publications (calendar, month 3 back) | 4 | 4 | 426 | 4,026 | 0 | 6 | 6 |
| small | GET /v1/posts?q=launch&limit=20 | 8 | 8 | 422 | 4,022 | 0 | 9 | 8 |
| small | GET /v1/posts?q=nothingmatchesthis&limit=20 | 8 | 8 | 422 | 4,022 | 0 | 9 | 9 |
| small | POST /v1/posts/check | 6 | 6 | 420 | 4,020 | 0 | 8 | 8 |
| large | POST /v1/channels/fake (connect) | 9 | 9 | 418 | 4,018 | 3 | 10 | 9 |
| small | GET /v1/groups | 5 | 5 | 417 | 4,017 | 0 | 5 | 6 |
| large | GET /v1/channels | 4 | 4 | 417 | 4,017 | 0 | 5 | 4 |
| small | POST /v1/channels/fake (connect) | 9 | 9 | 416 | 4,016 | 3 | 10 | 13 |
| large | GET /v1/groups | 5 | 5 | 415 | 4,015 | 0 | 6 | 5 |
| large | GET /v1/series | 4 | 4 | 415 | 4,015 | 0 | 6 | 5 |
| small | GET /v1/series | 4 | 4 | 414 | 4,014 | 0 | 6 | 4 |
| small | GET /v1/channels | 4 | 4 | 412 | 4,012 | 0 | 4 | 5 |
| large | GET /v1/billing | 5 | 5 | 412 | 4,012 | 0 | 7 | 5 |
| small | GET /v1/posts/:id/review | 6 | 6 | 411 | 4,011 | 0 | 9 | 7 |
| large | GET /v1/posts/:id/review | 6 | 6 | 411 | 4,011 | 0 | 8 | 6 |
| small | POST /v1/posts/:id/review-links | 9 | 7 | 411 | 4,011 | 5 | 9 | 8 |
| large | POST /v1/posts/:id/review-links | 9 | 7 | 411 | 4,011 | 5 | 8 | 7 |
| small | GET /v1/billing | 5 | 5 | 410 | 4,010 | 0 | 7 | 6 |
| small | POST /v1/media (image upload) | 7 | 7 | 410 | 4,010 | 4 | 21 | 20 |
| large | POST /v1/media (image upload) | 7 | 7 | 410 | 4,010 | 4 | 19 | 142 |
| small | GET /v1/webhooks | 4 | 4 | 408 | 4,008 | 0 | 6 | 5 |
| small | GET /v1/me | 5 | 5 | 407 | 4,007 | 0 | 5 | 6 |
| large | GET /v1/me | 5 | 5 | 407 | 4,007 | 0 | 5 | 5 |
| large | GET /v1/webhooks | 4 | 4 | 407 | 4,007 | 0 | 5 | 4 |
| small | GET /v1/media/:id | 4 | 4 | 406 | 4,006 | 0 | 5 | 5 |
| large | GET /v1/media/:id | 4 | 4 | 406 | 4,006 | 0 | 5 | 4 |
| large | GET /v1/review/:token (client) | 11 | 11 | 2,028 | 2,028 | 1 | 10 | 11 |
| small | queue: publish one copy | 23 | 19 | 53 | 53 | 26 | 0 | 0 |
| large | queue: publish one copy | 23 | 18 | 52 | 52 | 26 | 0 | 0 |
| small | GET /v1/review/:token (client) | 11 | 11 | 29 | 29 | 1 | 12 | 11 |
| small | GET /api/auth/list-accounts | 5 | 5 | 8 | 8 | 1 | 7 | 8 |
| large | GET /api/auth/list-accounts | 5 | 5 | 8 | 8 | 1 | 8 | 7 |
| large | POST /api/auth/sign-in/email | 5 | 5 | 8 | 8 | 5 | 8 | 17 |
| small | GET /api/auth/get-session | 4 | 4 | 6 | 6 | 1 | 6 | 7 |
| small | GET /api/auth/passkey/list-user-passkeys | 5 | 5 | 6 | 6 | 1 | 6 | 7 |
| large | GET /api/auth/get-session | 4 | 4 | 6 | 6 | 1 | 6 | 6 |
| large | GET /api/auth/passkey/list-user-passkeys | 5 | 5 | 6 | 6 | 1 | 7 | 7 |
| small | POST /api/auth/sign-in/email | 5 | 5 | 5 | 5 | 7 | 11 | 9 |
| small | GET /v1/health | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| large | GET /v1/health | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## Scheduled runs

| measure | 400 cron hourly | 400 cron daily | 4000 cron hourly | 4000 cron daily |
|---|---|---|---|---|
| scheduledMs | 178 | 5,009 | 937 | 18,857 |
| drainMs | 2,291 | 22,058 | 18,419 | 297,696 |
| scheduledStatements | 13 | 126 | 13 | 126 |
| scheduledRowsRead | 179,837 | 1,541,058 | 1,538,291 | 13,284,328 |
| scheduledRowsWritten | 100 | 402 | 100 | 447 |
| queueMessagesSent | 106 | 1,447 | 817 | 12,787 |
| queueMessagesConsumed | 106 | 1,447 | 817 | 12,787 |
| queueStatements | 786 | 12,036 | 5,052 | 100,596 |
| allStatements | 819 | 13,646 | 5,093 | 103,550 |
| allRowsRead | 185,989 | 1,770,753 | 1,938,103 | 14,035,997 |
| allRowsWritten | 638 | 6,508 | 2,914 | 40,033 |

| waiting (before -> after) | 400 cron hourly | 400 cron daily | 4000 cron hourly | 4000 cron daily |
|---|---|---|---|---|
| duePublications | 100 -> 75 | 175 -> 0 | 100 -> 75 | 175 -> 0 |
| pendingWebhookDeliveries | 0 -> 0 | 0 -> 0 | 0 -> 0 | 0 -> 0 |
| orphanMedia | 7,264 -> 7,264 | 7,264 -> 7,164 | 67,027 -> 67,027 | 67,027 -> 66,927 |
| staleSubscriptions | 0 -> 0 | 403 -> 353 | 0 -> 0 | 4,003 -> 3,953 |
| workspacesWithPostDeadlines | 402 -> 402 | 402 -> 402 | 4,002 -> 4,002 | 4,002 -> 4,002 |
| workspacesWithFeedOrWebhookDeadlines | 44 -> 44 | 44 -> 44 | 411 -> 411 | 411 -> 411 |
| metricChannelsDue | 81 -> 0 | 0 -> 0 | 792 -> 0 | 0 -> 0 |
| metricCopiesDue | 104 -> 0 | 0 -> 0 | 980 -> 0 | 0 -> 0 |
| channelsNeedingHealthCheck | 0 -> 0 | 1,212 -> 0 | 0 -> 0 | 12,012 -> 0 |
| channelsNeedingRefresh | 0 -> 0 | 60 -> 60 | 0 -> 0 | 600 -> 600 |
| expiredWebhookDeliveries | 0 -> 0 | 0 -> 0 | 45 -> 45 | 45 -> 0 |

## Storage at 4,000

| name | table | type | bytes |
|---|---|---|---|
| publication | publication | table | 526,262,272 |
| publication_metric | publication_metric | table | 202,723,328 |
| post | post | table | 198,217,728 |
| publish_attempt | publish_attempt | table | 86,073,344 |
| publication_workspace_due_all | publication | index | 60,436,480 |
| channel_daily | channel_daily | table | 54,906,880 |
| media_asset | media_asset | table | 38,883,328 |
| oauthRefreshToken | oauthRefreshToken | table | 33,390,592 |
| oauthAccessToken | oauthAccessToken | table | 32,399,360 |
| publication_post | publication | index | 30,466,048 |
| sqlite_autoindex_publication_1 | publication | index | 29,937,664 |
| post_workspace_updated | post | index | 29,646,848 |
| sqlite_autoindex_publish_attempt_2 | publish_attempt | index | 27,688,960 |
| sqlite_autoindex_publish_attempt_1 | publish_attempt | index | 27,688,960 |
| post_workspace_created | post | index | 18,124,800 |
| sqlite_autoindex_media_asset_2 | media_asset | index | 16,629,760 |
| post_variant | post_variant | table | 14,733,312 |
| sqlite_autoindex_post_1 | post | index | 14,626,816 |
| sqlite_autoindex_oauthRefreshToken_2 | oauthRefreshToken | index | 9,605,120 |
| sqlite_autoindex_oauthAccessToken_2 | oauthAccessToken | index | 9,564,160 |
| media_asset_workspace_created | media_asset | index | 6,819,840 |
| sqlite_autoindex_media_asset_1 | media_asset | index | 5,500,928 |
| sqlite_autoindex_post_variant_1 | post_variant | index | 5,296,128 |
| oauthRefreshToken_clientId_idx | oauthRefreshToken | index | 5,279,744 |
| oauthAccessToken_clientId_idx | oauthAccessToken | index | 5,279,744 |
| short_link | short_link | table | 4,423,680 |
| publication_metrics_due | publication | index | 3,813,376 |
| short_link_post_url | short_link | index | 3,076,096 |
| oauthRefreshToken_userId_idx | oauthRefreshToken | index | 3,076,096 |
| oauthAccessToken_userId_idx | oauthAccessToken | index | 3,076,096 |
| sqlite_autoindex_oauthRefreshToken_1 | oauthRefreshToken | index | 2,965,504 |
| sqlite_autoindex_oauthAccessToken_1 | oauthAccessToken | index | 2,965,504 |
| channel | channel | table | 2,469,888 |
| publication_live | publication | index | 2,281,472 |
| short_link_workspace | short_link | index | 1,482,752 |
| publication_workspace_due | publication | index | 1,478,656 |
| review_comment | review_comment | table | 1,409,024 |
| review_link | review_link | table | 1,290,240 |
| oauthRefreshToken_sessionId_idx | oauthRefreshToken | index | 1,142,784 |
| oauthRefreshToken_authorizationCodeId_idx | oauthRefreshToken | index | 1,142,784 |
| oauthAccessToken_sessionId_idx | oauthAccessToken | index | 1,142,784 |
| oauthAccessToken_refreshId_idx | oauthAccessToken | index | 1,142,784 |
| oauthAccessToken_authorizationCodeId_idx | oauthAccessToken | index | 1,142,784 |
| account | account | table | 905,216 |
| session | session | table | 778,240 |
| sqlite_autoindex_short_link_1 | short_link | index | 696,320 |
| sqlite_autoindex_channel_2 | channel | index | 696,320 |
| webhook_delivery | webhook_delivery | table | 671,744 |
| sqlite_autoindex_review_link_2 | review_link | index | 622,592 |
| review_comment_post | review_comment | index | 573,440 |
| publication_due | publication | index | 520,192 |
| sqlite_autoindex_channel_1 | channel | index | 475,136 |
| subscription | subscription | table | 471,040 |
| user | user | table | 458,752 |
| feed_item | feed_item | table | 401,408 |
| sqlite_autoindex_feed_item_1 | feed_item | index | 372,736 |
| sqlite_autoindex_review_link_1 | review_link | index | 286,720 |
| sqlite_autoindex_review_comment_1 | review_comment | index | 286,720 |
| review_link_post | review_link | index | 286,720 |
| workspace | workspace | table | 274,432 |
| sqlite_autoindex_workspace_member_1 | workspace_member | index | 221,184 |
| rateLimit | rateLimit | table | 221,184 |
| workspace_member | workspace_member | table | 217,088 |
| sqlite_autoindex_session_2 | session | index | 212,992 |
| sqlite_autoindex_webhook_delivery_2 | webhook_delivery | index | 163,840 |
| sqlite_autoindex_user_2 | user | index | 163,840 |
| sqlite_autoindex_workspace_1 | workspace | index | 159,744 |
| sqlite_autoindex_subscription_1 | subscription | index | 159,744 |
| feed | feed | table | 159,744 |
| sqlite_autoindex_rateLimit_2 | rateLimit | index | 151,552 |
| sqlite_autoindex_session_1 | session | index | 110,592 |
| sqlite_autoindex_channel_group_member_1 | channel_group_member | index | 110,592 |
| sqlite_autoindex_account_1 | account | index | 110,592 |
| channel_group_member | channel_group_member | table | 102,400 |
| sqlite_autoindex_user_1 | user | index | 98,304 |
| sqlite_autoindex_rateLimit_1 | rateLimit | index | 98,304 |
| session_userId_idx | session | index | 98,304 |
| account_userId_idx | account | index | 98,304 |
| sqlite_autoindex_subscription_3 | subscription | index | 90,112 |
| sqlite_autoindex_subscription_2 | subscription | index | 90,112 |
| channel_group | channel_group | table | 90,112 |
| sqlite_autoindex_webhook_delivery_1 | webhook_delivery | index | 77,824 |
| sqlite_autoindex_feed_2 | feed | index | 69,632 |
| oauthConsent | oauthConsent | table | 69,632 |
| api_key | api_key | table | 69,632 |
| channel_group_member_channel | channel_group_member | index | 65,536 |
| webhook_endpoint | webhook_endpoint | table | 49,152 |
| sqlite_schema | sqlite_schema | table | 45,056 |
| series | series | table | 45,056 |
| webhook_delivery_created | webhook_delivery | index | 36,864 |
| sqlite_autoindex_feed_1 | feed | index | 36,864 |
| sqlite_autoindex_api_key_2 | api_key | index | 36,864 |
| channel_group_workspace | channel_group | index | 36,864 |
| sqlite_autoindex_channel_group_1 | channel_group | index | 32,768 |
| oauthConsent_clientId_idx | oauthConsent | index | 24,576 |
| sqlite_autoindex_webhook_endpoint_2 | webhook_endpoint | index | 20,480 |
| sqlite_autoindex_api_key_1 | api_key | index | 20,480 |
| publication_check | publication | index | 20,480 |
| sqlite_autoindex_oauthConsent_1 | oauthConsent | index | 16,384 |
| series_workspace | series | index | 16,384 |
| oauthClient | oauthClient | table | 16,384 |
| feed_due | feed | index | 16,384 |
| webhook_endpoint_workspace | webhook_endpoint | index | 12,288 |
| sqlite_autoindex_webhook_endpoint_1 | webhook_endpoint | index | 12,288 |
| sqlite_autoindex_series_1 | series | index | 12,288 |
| post_series_index | post | index | 12,288 |
| oauthConsent_userId_idx | oauthConsent | index | 12,288 |
| __alchemy_migrations | __alchemy_migrations | table | 12,288 |

Bytes per publication, indexes included: {"publication":854,"publish_attempt":184,"publication_metric":264,"publication_part":0,"webhook_delivery":1}

Average column bytes: {"publication":{"snapshot_json":336.6,"external_url":47.3,"external_id":32.1,"id":26,"workspace_id":26,"post_id":26,"channel_id":26,"attempt_id":24,"due_at":13,"created_at":13,"updated_at":13,"published_at":11.6,"state":8.9,"metrics_due_at":3.8,"error_message":1.5,"revision":1,"attempt_count":1,"check_count":1,"content_rejected":1,"gate_checks":1,"rate_limit_attempts":1,"rate_limit_wait_ms":1,"inbox":1,"metrics_step":1,"error_code":0.2,"claim_token":0,"lease_until":0,"next_check_at":0,"give_up_at":0,"processing_phase":0,"unconfirmed_since":0,"deletion":0,"deletion_requested_at":0,"gate_since":0,"parts_note":0,"gate_likes":0,"gate_replies":0,"gate_look_at":0},"publish_attempt":{"id":26,"publication_id":26,"idempotency_key":26,"started_at":13,"finished_at":13,"outcome":9,"http_status":3,"detail":1.6,"provider_ref":0,"provider_code":0},"post":{"body":278.5,"channel_ids_json":60.1,"id":26,"workspace_id":26,"canvas_json":24.2,"media_json":22.1,"created_at":13,"updated_at":13,"review_state":4,"notes_json":2,"attached_notes_json":2,"thread_json":2,"revision":1,"needs_approval":1,"shorten_links":1,"mutation_key":0,"mutation_token":0,"planned_at":0,"series_id":0,"series_index":0,"remove_when_deleted":0}}

## Indexes no measured statement used (a hint only)

channel_group_member_channel, channel_meta_user, feed_due, image_generation_workspace, media_asset_described, oauthAccessToken_authorizationCodeId_idx, oauthAccessToken_refreshId_idx, oauthAccessToken_sessionId_idx, oauthAccessToken_userId_idx, oauthClientResource_clientId_idx, oauthClientResource_clientId_resourceId_uidx, oauthClientResource_resourceId_idx, oauthClient_userId_idx, oauthConsent_clientId_idx, oauthRefreshToken_authorizationCodeId_idx, oauthRefreshToken_sessionId_idx, oauthRefreshToken_userId_idx, passkey_credentialID_idx, post_series_index, publication_due, publication_live, session_userId_idx, short_link_workspace, sqlite_autoindex_account_1, sqlite_autoindex_channel_group_1, sqlite_autoindex_data_deletion_request_1, sqlite_autoindex_feed_1, sqlite_autoindex_image_generation_1, sqlite_autoindex_maintenance_task_1, sqlite_autoindex_oauthAccessToken_1, sqlite_autoindex_oauthAccessToken_2, sqlite_autoindex_oauthClientAssertion_1, sqlite_autoindex_oauthClientResource_1, sqlite_autoindex_oauthClient_1, sqlite_autoindex_oauthConsent_1, sqlite_autoindex_oauthRefreshToken_1, sqlite_autoindex_oauthRefreshToken_2, sqlite_autoindex_oauthResource_1, sqlite_autoindex_oauthResource_2, sqlite_autoindex_oauth_state_1, sqlite_autoindex_passkey_1, sqlite_autoindex_publish_attempt_2, sqlite_autoindex_rateLimit_1, sqlite_autoindex_review_comment_1, sqlite_autoindex_session_1, sqlite_autoindex_short_link_1, sqlite_autoindex_stripe_event_1, sqlite_autoindex_subscription_2, sqlite_autoindex_subscription_3, sqlite_autoindex_support_request_1, sqlite_autoindex_telegram_post_1, sqlite_autoindex_verification_1, sqlite_autoindex_webhook_endpoint_2, subscription_card_hash, support_request_user, verification_identifier_idx
