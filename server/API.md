# DoneLog API — Phase 1 backend contract

Base: `http://<host>:8080`. All timestamps are server-set RFC3339; dates are
`YYYY-MM-DD`; times are `HH:MM`. Timezone for defaults: `Africa/Cairo`.
No `DELETE` endpoint exists for tasks. There is no server-side outbox —
the offline queue lives client-side (IndexedDB); `processed_ops` is dedupe only.

## Auth

Bootstrap: start the server with `DONELOG_PASSWORD=<plaintext>`. At startup
the server hashes it with argon2id (salt generated in memory, hash kept in
memory only — the plaintext is never stored). Optional env: `DONELOG_DB`
(default `./data/donelog.db`), `ADDR` (default `:8080`).

- `POST /api/login` — `{ "password": "..." }` → `200 {"ok":true}` + httpOnly
  `donelog_session` cookie (30 days). Wrong password → `401`.
- `POST /api/logout` → `200 {"ok":true}`, clears cookie, deletes session.
- Every other `/api/*` route and `/events`, `/changes` require the session
  cookie; missing/invalid → `401 {"error":"unauthorized"}`.
- `GET /api/healthz` is public: `200 {"ok":true}`.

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
  "reminder_enabled": false, "seq": 3,
  "created_at": "2026-11-07T10:00:00Z", "updated_at": "2026-11-07T10:00:00Z"
}
```

Categories are seeded: Work `#0A84FF`, Money `#30D158`, Personal `#FF9F0A`,
Admin `#BF5AF2`, Health `#FF375F` (ids 1–5 on a fresh DB).

## Endpoints

### `GET /api/healthz`
`200 {"ok":true}`

### `GET /api/tasks?view=today|all|done|open` (default `all`)
- `all`: every task, `seq ASC`.
- `today`: `status IN (open,deferred)` and `due_at <= today (Africa/Cairo)`,
  flagged first, then `due_at ASC`.
- `done`: `status=done`, `completed_at DESC`. `open`: `status=open`, `due_at ASC`.
- → `200 {"tasks":[<task>, ...]}`. Invalid view → `400`.

### `POST /api/tasks` → `201 {"task":<task>}`
Body (all optional except `title`):

```json
{ "client_op_id": "uuid", "title": "Pay rent", "category_id": 2,
  "notes": "", "priority": "none|flag", "due_at": "2026-11-07",
  "due_time": "15:00", "recurrence": "monthly" }
```

Empty title / bad priority / bad recurrence / bad `due_time` / unknown
`category_id` → `400`. If `client_op_id` was already processed, returns
`200 {"task":<existing>, "deduped":true}` — no duplicate task, no extra
activity row. A recurring create sets `instance_date = due_at` (or today if
no due date); the created row is the series root (`instance_of_id` NULL).

### `GET /api/tasks/{id}` → `200 {"task":<task>}`; missing → `404`.

### `PATCH /api/tasks/{id}` → `200 {"task":<task>}`
Body: any subset of `title, category_id, notes, priority, due_at, due_time,
recurrence, deferred_until, remind_at, reminder_enabled`. Empty string for a
nullable date/time field clears it. Stamps a new `seq`. Missing → `404`,
invalid values → `400`.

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

### `GET /api/categories` → `200 {"categories":[...]}`.

### `GET /changes?since=<seq>` (alias `/api/changes`)
`since` defaults to `0`; invalid → `400`.

```json
{ "since": 0, "seq": 42, "tasks": [...], "activity": [...], "categories": [...] }
```

Returns every task/activity/category row with `seq > since`, each ordered by
`seq ASC`. `seq` is the current global `change_seq`. There are no tombstones:
abandoned/skipped rows are still rows, with new status and new `seq`.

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

- `meta.change_seq` is a single global monotonic counter.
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
  client-side.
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
