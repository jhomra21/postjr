# RSS and Atom feeds to drafts

Postiz turns feed items into drafts for review (public behaviour, [#2283](https://github.com/gitroomhq/postiz-app/pull/2283); no code read or copied). PostJr does the same, server side, so it runs with no browser open. Nothing here publishes: a feed only creates drafts.

## Data (`apps/worker/migrations/0024_feeds.sql`)

- `feed`: one row per followed URL, unique per `(workspace_id, url)`. Holds name, `template`, the destination (`channel_ids_json` or `group_id`, never both), `first_fetch` (`latest` or `none`), `status` (`active` or `paused`), the validators of the last good read (`etag`, `last_modified`), `initialized`, `next_check_at`, `failures`, `last_error`, `latest_json` (newest five items, for the preview) and `revision`.
- `feed_item (feed_id, item_key)`: every item a feed has shown, with the draft it made (`post_id`, null when it was only marked seen). The primary key is the duplicate guard. `item_key` is the guid (Atom id), else the link.
- A draft is a plain `post`: body from the template, `channel_ids_json` from the destination, and one note named `Feed: <name>` holding the item link, placed on the canvas. The note is not attached, so it never joins the published text. That is the label; the posts contract gets no new field.

## API (one contract, `packages/domain/src/api.ts`)

| Endpoint | Does |
| --- | --- |
| `GET /v1/feeds` (`view=brief`) | list |
| `POST /v1/feeds` | follow: fetch once (422 if not a feed or an unsafe URL), insert, run the first import. Same URL again returns the existing feed. 20 per workspace, counted inside the insert |
| `POST /v1/feeds/preview` | title and newest ten items, saves nothing |
| `PATCH /v1/feeds/:id` | name, template, accounts or group, pause or resume; `expectedRevision` fence |
| `POST /v1/feeds/:id/check` | read now; once a minute per feed (409 sooner) |
| `DELETE /v1/feeds/:id` | remove the feed and its seen-record; drafts stay |

MCP: `add_feed`, `list_feeds` (brief view), `remove_feed`. CLI: `postjr feeds list|add|preview|update|check|remove`. Web: Settings, "Feeds" section.

## Scheduler

Feeds have no cron. Each workspace's Durable Object alarm (`events.ts`), the one that claims due publications, also checks the workspace's feeds. D1 decides what is due, and the alarm is set to the earliest of the next due publication and the next `next_check_at` of an active feed in that workspace. When it fires it claims and sends due publications first, then checks the due feeds (`checkDueFeeds`), then arms itself for the next earliest time. A feed read takes seconds, so it runs after the publications are queued and never delays one; a publication never delays a read beyond that.

Every change to a feed's next check arms the alarm no later than that time, before the commit (`armBefore`): following a feed (its first check), resuming a paused one (now). A manual check arms the new next check when it finishes. A finished scheduled check needs no arm: the alarm re-arms itself from D1 after it, success or backoff, so a failing feed sleeps for its backoff. A paused or removed feed is not an active row, so it is never the next time; an alarm already set for it fires once, finds nothing, and does not re-arm for it.

The daily maintenance cron (the only cron) is the last resort, as it is for publications: it re-arms every workspace that has an active feed already due, in the same single query that finds due publications, so a lost alarm delays a feed by a day at most.

- A wake claims up to 10 of its workspace's due active feeds in one `UPDATE ... RETURNING` that moves `next_check_at` out by 30 minutes. Two wakes at once, or a wake and a manual check, get disjoint rows. Feeds beyond ten stay due and the alarm re-arms at once for them.
- A read sends `If-None-Match` and `If-Modified-Since`; 304 records a success and changes nothing.
- A failure sets `last_error`, adds one to `failures` and waits 30 minutes doubling to 24 hours. A good read resets both.
- The first good read marks every listed item seen and drafts only the newest (or none with `firstFetch: "none"`). Later reads draft each unseen item, at most 10 per read, newest kept; the rest are marked seen.
- Each read is one D1 batch: the draft, its seen-mark, the other seen-marks and the feed's new state. A draft cannot exist without its mark. The mark's primary key and the draft's `EXISTS` guard make a retry, or a manual check racing an alarm wake, create nothing twice.

## Outbound fetch

`media-from-url.ts`'s checks moved to `outbound.ts` and are shared: https only (the fake origin excepted locally), no credentials or custom ports, private, link-local, loopback and internal names refused, every redirect re-checked (3 at most), one 20 s budget for headers and body, a 1 MiB cap read as a stream. Workers cannot resolve DNS before a fetch, so a public name that resolves to a private address is not caught here, the same limit media URLs have.

## Web (`apps/web/src/components/Feeds.tsx`, Settings → Feeds)

A card in Settings, linked from the section list. "Add feed" opens a Dialog: address with Preview (title and the newest five items, cleared when the address changes), name, draft text, group, accounts, first fetch. Each row shows name, address, destination, draft count, next check, a "Failing" badge with the last error and failure count, and a Latest items disclosure; Pause/Resume, Check now (a refusal inside a minute is shown in words), Edit (Dialog, sends the revision it edited) and Remove (alertdialog; drafts stay). Add is disabled at 20 feeds. Drafts appear in the Agenda's drafts and the Compose rail through the normal posts lists, which a new feed and a manual check revalidate. No new animation: only the existing Dialog and Button transitions; Preview and the disclosure are not animated. On a phone buttons and fields are 44 px tall and inputs 16 px; long names and errors wrap, URLs truncate with a title. Specs: `e2e/specs/feeds-ui.spec.ts`; screenshots in `docs/design/round-2/built/feeds/` (1440 and 390).

## Edge cases

Relative or non-http item links are dropped (the item is kept, linkless). DOCTYPE entities are never expanded; depth and element counts are capped. Items with neither guid nor link are skipped. A disconnected account is left out of new drafts; a deleted group leaves the feed with no destination (drafts are unaddressed). Removing a feed and following it again drafts its newest item again.

## Out of scope

Auto-publishing, a per-feed interval setting, editing a feed's URL (remove and follow again), a live event when a draft arrives (the Feeds page and drafts list refetch on visit and after a manual check), reading images from `enclosure` or `media:content`, OPML import, and more than 10 feeds checked per alarm wake (the rest follow a second later).
