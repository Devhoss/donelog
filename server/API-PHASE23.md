# DoneLog API — Phase 2/3 contract additions

Extends `API.md` (Phase 1). All timestamps RFC3339 server-set; seq contract unchanged (every new write stamps seq in-tx; settings rows too).

## Recurrence controls
- `POST /api/tasks/:id/stop-series` — sets `series_stopped_at` on this instance AND its series root; no more spawns. Skipped/complete on a stopped series spawn nothing. → task
- `POST /api/tasks/:id/resume-series` — clears `series_stopped_at`; status back to open if it was skipped/stopped-closed. → task
- Anchor + end date are already PATCH-able fields (`recurrence_anchor: fixed|completion`, `recurrence_end_date`). Spawn logic: completing an overdue instance spawns only the next due instance (never a backdated burst); anchor `fixed` advances from previous due date, `completion` from completion time.

## Categories CRUD
- `POST /api/categories` `{name, color}` → 201 category (server validates hex color, name unique)
- `PATCH /api/categories/:id` `{name?, color?}` → category
- `POST /api/categories/:id/archive` → category (archived=true; historical tasks keep resolving the name/color; archived categories excluded from list + capture parsing)
- `POST /api/categories/:id/restore` → category
- `GET /api/categories` now returns `{id,name,color,sort_order,archived}` incl. archived flag.

## Settings (persisted per user — cross-device)
- `GET /api/settings` → `{settings:{theme,accent,digest_on,digest_time,remind_default,week_start,default_category_id,tg_bot, tg_chat, tg_connected}}`
  Token is write-only: NEVER returned. `tg_bot` is the bot username (`@…`) or "".
- `PUT /api/settings` partial `{theme?,accent?,digest_on?,digest_time?,remind_default?,week_start?,default_category_id?}` → settings. Validates enums (theme near-black|charcoal|paper; accent white|blue|green|pink|orange|purple|cyan|yellow|indigo).
- `POST /api/settings/telegram/connect` `{token, chat_id}` → validates by calling Telegram `getMe` (custom http client, injectable for tests) + sends a test message; on success stores token server-side (settings table, never logged, never returned) + tg_bot/tg_chat/tg_connected=true. Failure → 502 with Telegram's error, nothing stored.
- `POST /api/settings/telegram/disconnect` → tg_connected=false, token row cleared.

## Review (SQL aggregates, server-side)
`GET /api/review?range=week|month|year|all` (default month, ledger-timezone boundaries) →
```json
{"range":"month","done":5,"abandoned":1,"skipped":2,"still_open":15,"overdue":1,
 "completion_rate":0.83,
 "by_category":[{"category_id":2,"name":"Money","done":0,"abandoned":0,"open":3}],
 "monthly":[{"month":"2025-12","done":7}, …12 entries…],
 "longest_open":[{"id":..,"title":"Pay rent","days_open":400}…],
 "abandoned_list":[{"id":..,"title":"…","reason":"…","abandoned_at":"…"}]}
```
completion_rate = done/(done+abandoned), 0 when denominator 0. Monthly series = last 12 months closed counts + streak/avg computed client-side from the series (or server — pick one and document).

## Export
- `GET /api/export.json` → full ledger snapshot `{tasks, activity, categories, settings (no token), exported_at}`
- `GET /api/export/markdown?month=YYYY-MM` → `text/markdown` body: `# DoneLog — <Month YYYY>`, summary blockquote (done/abandoned/skipped/completion), `## Done` checklist with category + completed timestamp + notes as blockquotes, `## Abandoned` with reasons, `## Skipped occurrences`, `## Still open at export`. Matches the design's `05-export-notes.png` format.

## Reminders (backend scheduler)
- In-process goroutine ticker (30s): sends due per-task reminders (`reminder_enabled && remind_at <= now && not sent`) and the daily digest at `digest_time` in each user's timezone when `digest_on`. Send log table `sent_reminders(dedupe_key PK, sent_at)` prevents double-send across restarts; retries with backoff on Telegram 5xx, no retry on 4xx (record and move on).
- Telegram transport behind a small interface (real HTTP client in prod, fake in tests). Digest format: `DoneLog · <date>\n\nDUE TODAY (n)…\n\nOVERDUE (n)…\n\nFLAGGED (n)…` matching design preview.

## Frontend contract notes
- Hand-written TS types mirroring `API.md` + this file. No generation.
- SSE: on `tasks_changed`, client does outbox-replay-first (already queued), then `GET /changes?since=last_seq`, applies delta, updates `last_seq`. TanStack Query cache persisted in IndexedDB versioned with `last_seen_seq`; Review aggregates are NOT persisted (recomputed fresh on open).
- Bundle: Today/DoneLog/Capture eager; Review + Settings via React.lazy.
- Charts: hand-rolled SVG (monthly bars, donut, category bars) with direct value labels.
