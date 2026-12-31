# Recurring posts

A post can repeat daily, weekly on chosen weekdays, or monthly on a day of the month, at a local time in an IANA zone.

## Model

Each occurrence is an ordinary post with an ordinary publication per account. The unique index `publication_live (post_id, channel_id)` allows one live copy per post and account, so occurrences cannot share a post. A `series` row ties them together:

- `series(id, workspace_id, rule_json, state, created_count, last_at, last_post_id, stop_reason, channel_ids_json)`
- `post.series_id`, `post.series_index` (unique per series)

`state` is `active`, `ended` (count or end date reached), `cancelled` or `stopped` (the template post was deleted). `last_post_id` is the newest occurrence post and the template for the next one. `last_at` is that occurrence's nominal time, which a move of one copy does not change. `channel_ids_json` is the accounts the next occurrence goes to: the ones the repeat named, then the ones an edit that schedules names; `POST /v1/posts/:id/schedule` leaves the other copies waiting, so it only adds accounts. What became of a copy (published, failed, cancelled by a skip) changes nothing. Once an occurrence is made the list is the accounts that got a copy, so a disconnected account is left out and does not return by itself.

## Rule (packages/domain/src/recurrence.ts)

`{ frequency: "daily" | "weekly" | "monthly", weekdays?: ["mon", ...], monthDay?: 1-31, time: "HH:MM", timeZone, until?: "YYYY-MM-DD", count?: 1-1000 }`. Weekly needs weekdays, monthly needs monthDay, daily takes neither. `until` is a local date, inclusive. `count` counts occurrences including the first and including skipped ones. A monthly day past the end of a month runs on that month's last day.

`ScheduleInput.repeat` carries it on create, update and schedule. With a repeat, `dueAt`/`at` is the start: the first occurrence is the first rule match at or after it (omitted means now).

## DST

Occurrences are computed per local date, so 09:00 stays 09:00 across changes. A wall time inside a spring-forward gap runs at the first valid minute after the gap. In a fall-back repeated hour, the earlier instant is used and the date has one occurrence, so it publishes once.

## Scheduler

No new timers. `advanceSeries` runs where publications are claimed (`catchUp` for the alarm and the cron, `claim` for "now" paths) and after a single occurrence is cancelled. For each active series whose newest occurrence has no `scheduled` publication (it was claimed, finished or cancelled) it creates the next occurrence: a copy of the newest post, its variants and the latest snapshot per account, due at the first rule match after `max(last_at, now)`. Downtime therefore skips missed occurrences instead of bursting them. The unique `(series_id, series_index)` index plus an `EXISTS` fence make concurrent advances create one occurrence. The alarm reads the new due time from `catchUp`; other callers announce the new publications, which arms the alarm. The daily cron re-runs it as the backstop.

## API

- `repeat` on `ScheduleInput` (create, update, schedule; MCP `schedule_post`).
- `GET /v1/series`, `POST /v1/series/:id/cancel` (whole series). `POST /posts/:id/cancel` still cancels "this occurrence" and the series continues.
- `Post.seriesId`; `Publication.series = { id, state, rule } | null`. Briefs carry no series: agents read `list_series`.
- MCP: `list_series`, `cancel_series`; `schedule_post` and `create_post` take `repeat`.
- CLI: `--repeat daily|weekly|monthly` with `--repeat-time`, `--repeat-zone`, `--repeat-days`, `--repeat-day`, `--repeat-until`, `--repeat-count` on `posts create|update|schedule`; `series list`, `series cancel <id>`.
- Limits: `count` at most 1000; a rule with no occurrence before `until` is refused (422); schema problems are 400.

## Editing

Edit the post of the next occurrence (`Series.postId`): text, media and accounts apply to it and to later occurrences, which copy it. Published occurrences keep their content. Scheduling with a new `repeat` ends the old series and its scheduled copies and starts a new one. A plain reschedule moves only that copy.

## Web

- Repeat control in the schedule popover (`PublishButton` > `RepeatControl`): Never / Daily / Weekly / Monthly chips, weekday toggles, month day, end (Never / On date / After N), and a summary line from `describeRule`. The zone is the browser's. Opening a scheduled occurrence loads its series rule; scheduling it without a repeat first ends the series.
- `RepeatMark` (repeat icon, rule in words on Agenda and History, icon with the rule as label on Calendar blocks).
- Cancel on an occurrence of an active series opens a dialog: Keep / This occurrence / The whole series.
- An occurrence post is never listed as a draft (`isDraft`), so skipping or ending one leaves no clutter.
- No new motion: the control reuses the popover's own enter and exit.

## Verification

`e2e/specs/recurring.spec.ts` lists the failure modes at its top and proves each with the fake network and time travel through `tick`. Screenshots are in `docs/design/round-2/built/recurring/` (popover, Agenda, Calendar, History, cancel dialog, at 1440 and 390).

## Out of scope

Per-occurrence content variation, RSS-driven series, intervals ("every 2 weeks"), projecting occurrences beyond the next one.
