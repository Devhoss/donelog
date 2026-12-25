# DoneLog API — Phase 1 backend contract

Base: `http://<host>:8080`. All timestamps are server-set RFC3339; dates are
`YYYY-MM-DD`; times are `HH:MM`. Timezone for defaults: `UTC`.
No `DELETE` endpoint exists for tasks. There is no server-side outbox —
the offline queue lives client-side (IndexedDB); `processed_ops` is dedupe only.

## Auth

Accounts are per-user. The server starts with no password env var:
`DONELOG_PASSWORD` is removed/ignored if set — a fresh DB is signup-first.
Optional env: `DONELOG_DB` (default `./data/donelog.db`),
`ADDR` (default `:8080`), `DONELOG_TRUSTED_PROXIES` (default empty; see
[Password recovery](#password-recovery)).

- `POST /api/signup` — `{ "email", "username", "password" }` → `201 { "user": {"id","email","username","timezone"} }`
  + httpOnly `donelog_session` cookie (30 days). Passwords are hashed with
  argon2id in the DB (never plaintext). Validation: email must look like
  `x@y.z`, username 3–24 chars `[a-zA-Z0-9_]`, password ≥ 8 chars → `400`.
  Duplicate email or username (case-insensitive) → `409`. New users default
  to `timezone: "UTC"`.
- `POST /api/login` — `{ "identifier", "password" }` where `identifier` is the
  email OR username (case-insensitive) → `200 { "user": {...} }` + session
  cookie. Wrong/unknown credentials → `401`.
- `POST /api/logout` → `200 { "ok": true }`, clears cookie, deletes session.
- `GET /api/me` → `200 { "user": {"id","email","username","timezone"} }`;
  unauthenticated → `401`.
- `PUT /api/me/timezone` — `{ "timezone": "<IANA name>" }` → `200 { "user": {...} }`.
  Validated with `time.LoadLocation`; unknown zone → `400`.
- Password recovery and `GET /api/healthz` are public. Every other `/api/*`
  route and `/events`, `/changes` require the session cookie (web) or
  `Authorization: Bearer <token>` (native); missing/invalid → `401 {"error":"unauthorized"}`.
- `GET /api/healthz` → `200 {"ok":true}`.

Sessions store a user_id alongside the token hash (migration `003_users.sql`
adds `users`, `sessions.user_id`, `settings.user_id`; pre-existing session
rows are cleared, forcing one re-login).

### Password recovery

Both endpoints are public and do not require a current session. Recovery uses
the Telegram chat already paired to the account; the code is never returned in
an HTTP response or written to server logs.

- `POST /api/reset/request` — `{ "identifier": "<email-or-username>" }`.
  Always returns `200 {"ok":true}` for a nonexistent account, an account without
  Telegram, a paired account, and a throttled request, so the response does not
  reveal whether an account exists. Invalid JSON or a blank identifier →
  `400`. When a paired account matches, a new code is generated and delivery is
  attempted asynchronously; Telegram availability does not delay the response.
- `POST /api/reset/confirm` — `{ "token": "<reset-code>", "password": "<new-password>" }`
  → `200 {"ok":true}`. Passwords must be at least 8 characters. Invalid,
  expired, used, attempt-capped, and throttled codes all return
  `400 {"error":"invalid or expired reset code"}`. A valid code with a short
  password returns `400 {"error":"password too short"}` and counts as a failed
  attempt. Invalid JSON → `400 {"error":"invalid json"}`.

Codes contain 256 bits of cryptographic randomness, are displayed as 64 hex
characters, expire after one hour, and are stored only as SHA-256 hashes.
Lookup uses constant-time comparison. Issuing a new code invalidates the
account's previous unused code; five failed confirmations invalidate a code.
A successful confirmation atomically claims the code, replaces the password,
invalidates all unused reset codes, and deletes every web and native session
for that user. A best-effort Telegram notification then warns that the password
changed and all sessions were revoked.

Reset request throttling allows 5 requests per 15-minute fixed window per client
IP and per normalized identifier hash. Confirmation allows 10 requests per
window per IP, 10 per account (resolved from a valid code, shared across email
and username aliases), and 5 per code hash. These bounded, in-memory limits reset
when the window expires or the server restarts; they are abuse controls, not
permanent account locks.

`DONELOG_TRUSTED_PROXIES` is a comma-separated list of exact proxy IPs and/or
CIDRs, for example `127.0.0.1,::1,203.0.113.0/24`. It defaults to empty, so the
server uses the direct remote address and ignores `X-Forwarded-For`. When the
immediate peer is trusted, the forwarding chain is evaluated right-to-left and
the nearest untrusted address is used for throttling. Trust only proxies you
control, configure the outermost proxy to overwrite untrusted forwarding
headers, and never use `0.0.0.0/0` or `::/0`. Malformed entries fail startup.

Telegram recovery depends on the security of the Telegram account: Telegram
chats are not end-to-end encrypted. Operators can also recover an account with
`donelog reset-password --identifier <email-or-username>`; see the README runbook.

Settings are per-user (migration `005_per_user_settings.sql` adds the
`user_settings` table, keyed by `user_id`). `user_settings` is the live table:
every settings read/write — including the Telegram bot token, bot, chat, and
connected flag — is scoped to the session user. Each existing legacy
`settings` row is copied into `user_settings` under its owner `user_id`
(a row with `user_id IS NULL` is left dormant). The legacy `settings` table
stays in place but is no longer read or written by the server.

Timezone source: each user's own `users.timezone` (default `UTC`).
The scheduler digest reads the per-user timezone; review boundaries, export
month boundaries, and today/reminder defaults read the ledger location,
which is the earliest user's timezone (falling back to `UTC`).

Per-user ledger: every task, category, and activity row belongs to exactly
one user (`tasks.user_id`, `categories.user_id`; migration
`006_per_user_ledger.sql`). Every task/category/activity query is scoped to
the session user: a second account sees only its own tasks, categories,
activity, review, and export. Fetching, updating, transitioning, archiving,
stop/resume-series, or deleting a row owned by another user behaves as
missing → `404` (or `400` for a `category_id`/default-category reference to
another user's category). Seeded categories (Health, Money, Work, Home,
Learning) are copied per user at signup — `categories` is unique on
`(user_id, name)`, so each user can independently archive/rename/create
categories with the same names. Data predating this migration was wiped
(test data); there is no legacy ownership to preserve — on an empty DB the
first signup is seeded fresh.

## Task shape

```json
{
  "id": 1, "client_op_id": "uuid-or-omitted", "title": "Pay rent",
  "category_id": 2, "status": "open|done|abandoned|deferred|skipped",
  "notes": "", "priority": "none|flag",
  "due_at": "2026-11-07", "due_time": "15:00",
  "completed_at": null, "abandoned_at": null, "abandoned_reason": null,
  "deferred_until": null, "recurrence": "none|daily|weekly|monthly|yearly",
  "recurrence_anchor": null, "recurrence_end_date": null,
  "series_stopped_at": null, "instance_of_id": null,
  "instance_date": "2026-11-07", "remind_at": null,
  "reminder_enabled": false, "reminder_offset_days": 0,
  "location": "Cairo Tower", "location_url": "https://www.google.com/maps/search/?api=1&query=Cairo+Tower",
  "seq": 3,
  "created_at": "2026-11-07T10:00:00Z", "updated_at": "2026-11-07T10:00:00Z"
}
```

Categories are seeded per user: Health `#4E9E6F`, Money `#C08A2D`, Work `#5B7EA6`,
Home `#C25E4A`, Learning `#8E68A8` (each user gets its own copies at signup; migration
013 moves existing default tags from the old names/colours to these, leaving
hand-edited tags alone).

## Endpoints

### `GET /api/healthz`
`200 {"ok":true}`

### `GET /api/tasks?view=today|all|done|open` (default `all`)
- `all`: every task, `seq ASC`.
- `today`: `status IN (open,deferred)` and `due_at <= today` (ledger timezone),
  flagged first, then `due_at ASC`.
- `done`: `status=done`, `completed_at DESC`. `open`: `status=open`, `due_at ASC`.
- → `200 {"tasks":[<task>, ...]}`. Invalid view → `400`.

### `POST /api/tasks` → `201 {"task":<task>}`
Body (all optional except `title`):

```json
{ "client_op_id": "uuid", "title": "Pay rent", "category_id": 2,
  "notes": "", "priority": "none|flag", "due_at": "2026-11-07",
  "due_time": "15:00", "recurrence": "monthly",
  "recurrence_anchor": "fixed|completion", "recurrence_end_date": "2027-02-21",
  "location": "Cairo Tower", "location_url": "optional custom URL" }
```

Empty title / bad priority / bad recurrence / bad `due_time` / bad
`recurrence_end_date` / unknown `category_id` → `400`. `recurrence_end_date`
is optional and must be a real calendar date (`YYYY-MM-DD`; loose formats and
non-existent days like `2026-02-30` are rejected). It is inclusive: an
occurrence whose `instance_date` equals the end date is allowed, the next
occurrence is not. On create it may not precede the initial recurrence date
(`due_at` when set, otherwise the account-local today), else `400`; spawned
instances inherit the root's end date. If `client_op_id` was already
processed, returns `200 {"task":<existing>, "deduped":true}` — no duplicate
task, no extra activity row. A recurring create sets `instance_date = due_at`
(or today if no due date); the created row is the series root
(`instance_of_id` NULL).

### `GET /api/tasks/{id}` → `200 {"task":<task>}`; missing → `404`.

### `PATCH /api/tasks/{id}` → `200 {"task":<task>}`
Body: any subset of `title, category_id, notes, priority, due_at, due_time,
recurrence, recurrence_anchor, recurrence_end_date, deferred_until, remind_at,
reminder_enabled, reminder_offset_days, location, location_url`. Empty string for a
nullable date/time field clears it (`recurrence_end_date` also clears on
explicit JSON `null`; omitted leaves it untouched). `recurrence_end_date` is
validated as a real `YYYY-MM-DD` on update too; existing tasks and history are never deleted
or rewritten when the end date changes. Stamps a new `seq`. Missing → `404`,
invalid values → `400`.

### `GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` (auth required)

Range-based Calendar payload in the signed-in user's account timezone.

- `from` and `to` are strict real `YYYY-MM-DD` dates, inclusive, with
  `from <= to`. Missing/malformed dates, `from > to`, and ranges more than 731
  days apart → `400` (`range too wide` for the width limit).
- Response fields are always present and arrays are empty rather than null:

```json
{
  "from": "2026-12-01", "to": "2026-12-31", "timezone": "Africa/Cairo",
  "tasks": [<task>, ...],
  "series": [{
    "root_id": 1, "recurrence": "daily", "recurrence_anchor": "fixed",
    "recurrence_end_date": "2027-02-21", "series_stopped_at": null,
    "root_task": <task>, "latest": <task>,
    "occurrences": [{ "id": 4, "instance_date": "2026-12-10", "status": "open" }]
  }],
  "activity": [{
    "id": 77, "task_id": 3, "event": "completed", "note": "",
    "created_at": "2026-12-01T08:12:00Z", "task": <task>
  }]
}
```

- `tasks`: every task of the user (any status) whose schedule date — the
  `deferred_until` date for a deferred task with one, otherwise `due_at` — is
  within `[from, to]`.
- `series`: one entry per recurring root that has at least one `open` or
  `deferred` occurrence (root itself or a child with `instance_of_id = root_id`),
  including series whose root lies outside the range. Series metadata comes
  from the root. `latest` is the actionable (`open`/`deferred`) occurrence with
  the greatest (`instance_date`, then `id`), computed from the whole series, or
  `null`. `occurrences` lists only the persisted instances (root included, any
  status) whose occurrence date falls inside `[from, to]`, ordered by
  (`instance_date`, `id`); it exists so the client can suppress a forecast on a
  date that is already saved. A root without `instance_date` falls back to its
  `due_at`. Root metadata and `latest` still come from the whole series, so a
  root outside the range stays resolvable and the client needs no other
  instance data; response size grows with the range, not with the lifetime of
  the series.
- `activity`: the user's `activity_log` rows joined to their task where the
  account-timezone calendar date of `created_at` falls within `[from, to]`
  inclusive, ordered by `created_at ASC, id ASC`, each carrying the full
  associated task.
- A fixed query count (tasks, series roots, series children, activity) keeps
  this endpoint free of N+1 queries; all filters are parameterized and scoped
  by `user_id`.

`location` is free text (address/place name). `location_url` is client-settable;
when empty/unset and `location` is set, the server computes
`https://www.google.com/maps/search/?api=1&query=<url-escaped location>`.
Patching `location` alone regenerates `location_url` from the new location;
supply both to keep a custom URL. Clearing `location` (`""`) clears
`location_url` unless a custom `location_url` is supplied in the same patch.
Recurrence-spawned instances inherit `location`/`location_url`.

### Lifecycle transitions — all `POST`, all accept optional `client_op_id`
(replay of a seen `client_op_id` is a no-op returning the current task),
all write an `activity_log` row and a new `seq`, all return
`200 {"task":<task>}`. Repeating the same transition on a task already in
the target state is also a no-op (no extra activity row).

- `POST /api/tasks/{id}/complete` — from `open|deferred`. Sets server
  `completed_at`, status `done`. If `recurrence != none` and the series is
  not stopped/ended, spawns the next instance **in the same transaction** as
  a NEW row: `instance_of_id` = series root, `instance_date`/`due_at` =
  base + 1d/7d/1mo/1yr, status `open`, with its **own** `seq` (distinct
  from the completed row's seq). Completing an overdue instance spawns only
  the next instance, never a backdated burst.
- `POST /api/tasks/{id}/abandon` — body `{"reason": "..."}`. **Reason is
  required**: missing/blank → `400`. Sets server `abandoned_at` +
  `abandoned_reason`, status `abandoned`. From `open|deferred`.
- `POST /api/tasks/{id}/defer` — body `{"deferred_until": "2026-12-01"}`
  (required, else `400`). Sets status `deferred`, `deferred_until`.
  From `open|deferred`.
- `POST /api/tasks/{id}/reopen` — from `done|abandoned|deferred|skipped`.
  Sets status `open`, clears `completed_at/abandoned_at/abandoned_reason/
  deferred_until`. Activity event `reopened`; prior history stays in
  `activity_log`.
- `POST /api/tasks/{id}/skip` — from `open|deferred`. Sets status `skipped`
  and, for recurring tasks, spawns the next instance exactly like complete
  (series continues; distinct from stop-series, which is Phase 2).
- Invalid source state → `409`. Missing task → `404`.

### Attachments (disk-backed, per-user)

Files live on disk under `<data_dir>/uploads/<task_id>/<attachment_id>-<sanitized filename>`
(`unattached` bucket when no task is linked); `<data_dir>` is the directory of
`DONELOG_DB` (default `./data`). Metadata lives in the `attachments` table
(migration `008_location_attachments.sql`): `id, user_id, task_id NULLABLE,
filename, content_type, size_bytes, storage_path, sha256, seq, created_at`.
All endpoints require the session cookie and are scoped to the session user —
another user's attachment/task behaves as missing → `404`. Filenames are
sanitized and files are stored under server-generated names, so client
filenames can never traverse the filesystem. Attachments bump the global `seq`
on create/attach.

Attachment shape:
`{"id","user_id","task_id","filename","content_type","size","size_bytes","sha256","seq","created_at","download_url"}`.
`storage_path` is never exposed.

- `POST /api/attachments` — `multipart/form-data` with field `file` (required)
  and optional field `task_id`. Max 10 MB → `413`. Content-type whitelist
  (`image/png, image/jpeg, image/webp, image/gif, application/pdf,
  text/plain, text/markdown`; declared type, sniffed type, then extension) —
  other types → `400`. `task_id` of another user → `404`. → `201 {"attachment":<attachment>}`
  with `download_url: /api/attachments/<id>/download`.
- `GET /api/attachments/{id}/download` — auth required, owner only (`404`
  otherwise). Streams the file with `Content-Type` from the stored type and
  `Content-Disposition: inline` for images/PDF, `attachment` otherwise.
- `GET /api/tasks/{id}/attachments` → `200 {"attachments":[...]}` for the
  session user's own task; missing/other user's task → `404`.
- `PATCH /api/attachments/{id}` — `{"task_id": <id|null>}` attaches an
  existing upload to a task (or detaches with `null`); the file is moved to
  the new task bucket. → `200 {"attachment":<attachment>}`.

### `GET /api/categories` → `200 {"categories":[...]}`.

### `GET /changes?since=<seq>` (alias `/api/changes`)
`since` defaults to `0`; invalid → `400`.

```json
{ "since": 0, "seq": 42, "tasks": [...], "activity": [...], "categories": [...] }
```

Returns every task/activity/category row **of the session user** with
`seq > since`, each ordered by `seq ASC`. `seq` is the current global
`change_seq` (see "Seq / delta contract" below — the counter stays global on
purpose, so the delta stays gapless across all writes; filtering by user is
what keeps each client's replay isolated). There are no tombstones:
abandoned/skipped rows are still rows, with new status and new `seq`.
Settings are per-user and are NOT part of this delta — each client
re-fetches its own `/api/settings` (settings writes still bump the global
`seq` inside their transaction, so an SSE ping tells clients to re-check,
but a client never receives another user's settings via `/changes`).

### `GET /events` (alias `/api/events`) — SSE
Auth via session cookie. `Content-Type: text/event-stream`. On every write:

```
event: tasks_changed
data: {"type":"tasks_changed","seq":42}

```

Heartbeat — `: ping` comment every 20s. Proxies must disable buffering
(e.g. NPM `proxy_buffering off`, long `proxy_read_timeout`) and the stream
must be tested through NPM and Tailscale Serve early.

## Seq / delta contract

- `meta.change_seq` is a single global monotonic counter (kept global even
  with per-user ledgers: a per-user seq would fragment the `/changes` delta
  and force gap-tracking across users; the per-user filter on `/changes`
  already guarantees a client only replays its own rows, and the SSE
  broadcast of the global seq tells every connected client to re-fetch its
  own filtered delta — no per-user SSE channels needed).
- Every write runs in one SQLite transaction (`BEGIN` … `COMMIT`, WAL,
  single-writer connection). Inside that transaction the counter is
  incremented and the new value stamped as `seq` on every row the write
  creates or updates: the task row, its `activity_log` row (same seq as the
  task mutation it records), and — as a separate increment — any
  server-spawned next instance row (plus its `created` activity row).
- Because increments happen only inside committed transactions, the distinct
  seq values across `tasks ∪ activity_log` are strictly increasing with no
  gaps. SQLite writer serialization + one connection gives this under
  concurrent writes; there are no lost or duplicated seqs.
- `processed_ops(client_op_id PK, processed_at)` is dedupe only. It is the
  server's record of seen client ops; the offline queue itself is
  client-side. Dedupe stays global across users: `client_op_id` values are
  client-generated UUIDs, unique in practice — replaying an op id used by
  another account is a no-op/conflict, never a second task.
- `activity_log` is append-only: `event IN
  (created|completed|abandoned|deferred|reopened|skipped)`. Rows are never
  updated or deleted.
- Server timestamps only: `completed_at`/`abandoned_at` come from the server
  clock, never the client.

## Resume order (client)

On reconnect/foreground, **replay the outbox FIRST, then fetch the delta**:

1. Replay queued client ops (each carries `client_op_id`) against the server.
2. Then `GET /changes?since=<last_seen_seq>` and apply the delta; store the
   returned `seq` as the new `last_seen_seq`, versioned with the persisted
   query cache.

Fetching the delta before replaying can overwrite a still-queued optimistic
edit. Offline captures/completions queue in IndexedDB (Dexie) with
`client_op_id` idempotency keys; the server dedupes on `client_op_id`.

## Not in Phase 1

Review aggregates, export, Telegram reminders/scheduler, category CRUD,
theme/accent settings endpoints, stop-series, anchor modes, end-date UI,
sqlc codegen. Columns for these already exist where the spec defines them
(`remind_at`, `recurrence_end_date`, `series_stopped_at`, `settings`).

---

## Phase 2/3 additions (frozen append)

All timestamps RFC3339 server-set; seq contract unchanged — every new write stamps `seq` inside its transaction, including settings and category rows.

### Recurrence controls

- `POST /api/tasks/:id/stop-series` — sets `series_stopped_at` (server now) on this instance and its series root (`instance_of_id` target, or itself when it is the root). Completing or skipping a stopped series spawns nothing. Returns `200 {"task":<task>}`; missing → `404`.
- `POST /api/tasks/:id/resume-series` — clears `series_stopped_at` on this instance and its root; `skipped` → `open` on resume (done/abandoned stay as history). Returns `200 {"task":<task>}`.
- `recurrence_anchor` (`fixed|completion`) and `recurrence_end_date` are accepted on `PATCH /api/tasks/:id`; `recurrence_end_date` is also accepted on `POST /api/tasks`. Spawn logic: `fixed` advances from the previous `instance_date` (or `due_at`); `completion` advances from the completion date in the ledger timezone. Completing an overdue instance spawns exactly one next instance, never a burst. `recurrence_end_date` is inclusive and strictly validated as a real `YYYY-MM-DD`.
- Successor deduplication: before inserting, `spawnNext` checks whether the series already has a persisted task (a child with `instance_of_id = root_id`, or the root itself) whose `instance_date` is the computed next date **or any date later than the completing occurrence's own occurrence date**. If one exists, no new task is inserted. This applies to both fixed and completion anchors. Consequences: reopening a completed occurrence and completing it again yields exactly one successor; re-completing an earlier occurrence on a later date — which for a completion anchor would compute a later next date — keeps the already-persisted successor's identity and schedule and does not branch the chain; completing the actual successor still spawns its legitimate following occurrence (from the completion date for completion anchors, from `instance_date` for fixed). An existing persisted occurrence is authoritative: it is never duplicated, shifted, or overwritten.

### Categories

Category shape: `{"id", "name", "color", "sort_order", "archived", "seq", "created_at", "updated_at"}`. Archived categories are returned in lists with `archived:true`; historical tasks keep resolving their `name`/`color`. The client excludes archived categories from capture parsing.

- `POST /api/categories` `{name, color}` → `201 {"category":<category>}`. `name` required and unique, `color` must be `#RRGGBB` hex; violations → `400`.
- `PATCH /api/categories/:id` `{name?, color?}` → `200 {"category":<category>}` (same validation).
- `POST /api/categories/:id/archive` → `200 {"category":<category>}` with `archived:true`.
- `POST /api/categories/:id/restore` → `200 {"category":<category>}` with `archived:false`.
- `GET /api/categories` already returns `archived` on every row.

### Settings (per-user, cross-device)

Every settings endpoint acts on the **session user's own** settings row.
A second account always starts from the defaults
(`theme=near-black`, `accent=white`, `digest_on=true`, `digest_time=08:30`,
`remind_default=true`, `week_start=6` (Saturday, 0=Sunday)) and its writes
never touch another user's row.

`GET /api/settings` → `200 {"settings":{"theme","accent","digest_on","digest_time","remind_default","phone_reminders","week_start","row_style","time_format","default_category_id","tg_bot","tg_chat","tg_connected","seq"}}`. The Telegram bot token is write-only and is **never** returned, logged, or included in any response or export.

- `PUT /api/settings` partial `{theme?,accent?,digest_on?,digest_time?,remind_default?,week_start?,row_style?,time_format?,default_category_id?}` → `200 {"settings":...}`. Enums: `theme: near-black|charcoal|paper`,
  `accent: white|blue|green|pink|orange|purple|cyan|yellow|indigo`,
  `time_format: 12h|24h` (default `24h`; migration `014_time_format.sql` adds
  `user_settings.time_format` — a display preference, stored times stay 24-hour),
  `row_style: wash|ring` (default `wash`; migration `012_row_style.sql` adds
  `user_settings.row_style`, so an older database keeps every existing row and
  gains the default — additive, no client dependency), `week_start: 0-6 int or saturday|sunday|monday|...` (normalized to int), `digest_time: HH:MM`. Invalid values → `400`. `default_category_id: null` clears the default.
- `POST /api/settings/telegram/connect` `{token, chat_id}` — calls Telegram `getMe` (custom HTTP client, base URL overridable via `DONELOG_TELEGRAM_API_BASE`) then sends a test message. On success stores the token, `tg_bot` (`@username`), `tg_chat`, `tg_connected=true` **on the session user's own row**, bumps `seq`, returns `200 {"settings":...}` (no token). Each user pairs their own bot/chat. On any Telegram failure → `502 {"error": ...}` and **nothing is stored**.
- `POST /api/settings/telegram/disconnect` → clears the session user's token and sets their `tg_connected=false`, bumps `seq`, returns `200 {"settings":...}`. Other users' pairings are unaffected.

### Review (SQL aggregates — the session user's ledger only)

- `GET /api/review/days?weeks=12` or `?from=YYYY-MM-DD&to=YYYY-MM-DD` →
  `200 {"from","to","timezone","days":[{"date","done","abandoned","skipped","items":[{"id","title"}]}]}`.
  Additive: the per-day series behind the Review heatmap. Days are bucketed in
  the ledger timezone with the **same** `completed_at`/`abandoned_at`
  boundaries as `monthly` and the Review KPIs, so the day cells of a calendar
  month add up to that month's bar. Only days with activity are returned, in
  ascending date order; `weeks` defaults to `12` and must be `1..53`; explicit
  `from`/`to` are inclusive, must be given together, and may span at most 53
  weeks. `items` holds at most the 3 newest **done** rows of that day (ids and
  titles) for the tooltip. Range violations and malformed values → `400`.
- `GET /api/review?range=week|month|year|all` (default `month`, ledger-timezone boundaries) → `200 {"range","done","abandoned","skipped","still_open","overdue","completion_rate","by_category","monthly","longest_open","abandoned_list"}`. `done`/`abandoned`/`skipped` count tasks closed inside the range (`week` = the calendar week containing today, starting on the user's `week_start` day; `month`/`year` = the calendar month/year; `all` = lifetime); `still_open`/`overdue` are current (`overdue` = open/deferred with `due_at < today`). `completion_rate = done/(done+abandoned)` (`0` when denominator is 0). `monthly` is 12 `{month:YYYY-MM, done}` entries, oldest first, done counts per calendar month. `longest_open` is the 5 oldest open/deferred tasks with `days_open` in whole days in the ledger timezone. `abandoned_list` contains `{id,title,reason,abandoned_at}` inside the range. Invalid range → `400`.

### Export

- `GET /api/export.json` → `200 {"tasks","activity","categories","settings","exported_at"}` — the session user's full ledger snapshot; `settings` is the session user's public shape above (no token).
- `GET /api/export/markdown?month=YYYY-MM` (default current month, ledger timezone) → `200 text/markdown`. Format:

  ```markdown
  # DoneLog — <Month YYYY>

  > <done> done · <abandoned> abandoned · <skipped> skipped · completion <pct>%

  ## Done
  - [x] **<title>** — <category> · <YYYY-MM-DD HH:MM>
    > <notes>

  ## Abandoned
  - [ ] **<title>** — <category> · <timestamp>
    > <reason>

  ## Skipped occurrences
  - [ ] **<title>** — <category> · <timestamp>

  ## Still open at export
  - [ ] **<title>** — <category> · due <YYYY-MM-DD>
  ```

  Invalid `month` → `400`.

### Scheduler / reminders (in-process)

- `main` runs a 30s ticker goroutine. Each tick: (a) sends due per-task reminders (`reminder_enabled && remind_at <= now && status in (open,deferred)`, not already recorded) to the task's **owner only** — the reminder goes to the owner's own paired chat, using the owner's settings; a task never notifies another account; (b) for **each user**, at or after their `digest_time` in **their own timezone** on the current day, if their `digest_on` is set and they are paired, sends the daily digest with `Due today (n)`, `Overdue (n)`, `Flagged (n)` sections (content is that user's own ledger only). Both go through the Telegram transport interface (real HTTP POST in production, fake in tests).
- Both messages are sent with `parse_mode=HTML`; all user text (title, category, notes, location) is escaped with `html.EscapeString`.
  - Reminder: `DoneLog · Reminder`, blank line, `<b>title</b>` (+ `⚑` when flagged), category line, `Due: <date> <time>`, `📍 <a href="location_url">location</a>` (plain `📍 location` when no URL), then the first line of notes.
  - Digest: header `<b>DoneLog · <Weekday, D Mon YYYY></b>`, sections `Due today (n)` / `Overdue (n)` / `Flagged (n)` separated by a blank line, each item `• <b>title</b> · category · <due_time> · 📍 <a href="location_url">location</a>` (location linked when set).
- Markdown export includes each task's location as a `📍` line under its notes (`📍 [location](location_url)` when a URL is set).
- Dedupe table `sent_reminders(dedupe_key PK, sent_at)`: per-task keys `task:<id>:<remind_at>:user:<user_id>`, digest keys `digest:YYYY-MM-DD:user:<user_id>`. Survives restarts, so each reminder/digest sends exactly once per user.
- Retry with backoff (100ms/200ms/400ms) on Telegram 5xx / network errors; on 4xx the send is recorded and skipped (no retry). A message that fails with 5xx after retries is **not** recorded and is retried on the next tick.
- Telegram base URL: env `DONELOG_TELEGRAM_API_BASE` (default `https://api.telegram.org`).
