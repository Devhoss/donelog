# DoneLog Calendar

Calendar is the fifth top-level view (`Today · Calendar · Ledger · Review · Settings`, shortcut `G` then `C`). It adds no tables, no migration and no parallel task model: every item on it comes from `tasks` or `activity_log`, or is a virtual projection computed in the client.

## Layers

| Layer | Source | Placement |
| --- | --- | --- |
| Schedule | `tasks` with `status=open` or `deferred` | `due_at` for open, `deferred_until` for deferred — one placement per task, never both. Open/deferred tasks without a usable date appear in the Unscheduled strip instead of the timeline. |
| History | one item per `activity_log` row (`completed`, `abandoned`, `deferred`, `reopened`, `skipped`) | the account-timezone date/time of `activity_log.created_at` — never the task's current status or `updated_at`. `created` rows stay in the task's activity history and are not drawn on the timeline. |
| Forecasts | virtual occurrences of recurring series | projected dates, never written to SQLite. |

Date-only tasks (`due_at` without a valid `due_time`) sit in the Date-only row; timed tasks are point-in-time cards at their wall-clock `due_time` — the model has no duration, so a card's height never implies one. Overlap lanes are capped at two per day in Week and Day, with a `+n` button that opens the day.

## Series identity and projections

- A series is identified by its root task (`instance_of_id` is null). Children point at the root via `instance_of_id`.
- `GET /api/calendar?from&to` returns per series: root metadata (`recurrence`, `recurrence_anchor`, `recurrence_end_date`, `series_stopped_at`), the root task, the latest actionable (`open`/`deferred`) occurrence, and the persisted occurrences (`id`, `instance_date`, `status`) that fall inside the requested range. The root, metadata and latest occurrence are resolved from the whole series even when the root falls outside the range; the response payload grows with the requested window, not with the age or lifetime of the series.
- Projection base date: a fixed series projects from the latest actionable occurrence's `instance_date` (falling back to `due_at`); a completion-anchored series assumes completion on `deferred_until` when deferred, on `due_at` when it is still ahead, and on the account-local today when overdue. An undated completion-anchored task projects nothing. A stopped series projects nothing; an end date is inclusive.
- Completion-anchored forecasts are flagged `provisional` and the forecast dialog says so. Fixed forecasts state that they continue the saved schedule.
- When a persisted occurrence exists for a series/date it always wins: projections for that date are suppressed.
- Successor spawning keeps one chain: completing or skipping an occurrence never inserts a successor when the series already has a persisted occurrence at or after the computed next date. Re-completing an earlier occurrence on a later date (reopen → complete) therefore leaves the existing successor as-is instead of branching the series with a second future date.
- Projection dates use the same arithmetic as Go's `nextInstanceDate`: `time.AddDate` chaining with its month-overflow behaviour (January 31 + 1 month is March 3, chained onward; Feb 29 yearly lands on March 1 in the following years). The shared vectors in `server/internal/store/testdata/recurrence_vectors.json` are asserted by both the Go store tests and the web recurrence tests.
- Browsing is unbounded: occurrences are calculated for the visible range only. Daily/weekly fast-forward arithmetically and monthly/yearly jump once the day-of-month settles out of overflow, so a far-future range costs the same as next week.

Clicking a projected occurrence opens a forecast panel (estimated date, source task, assumption, an explicit "not a saved task" notice, and an "Open current occurrence" action). It is never passed to a transition endpoint.

## Data and offline behaviour

- `web/src/lib/calendar.ts` builds the normalized `CalendarItem` list from the React Query cache (`tasks`, `activity`, `categories`, `settings`) and, when available, the range payload from `api.getCalendar(from, to)` keyed `['calendar', from, to]`.
- Requests are range-scoped (Day, Week, Month, the Agenda window). Navigating the calendar only refetches the new range; there is no lifetime activity fetch for navigation.
- Offline or on a range error the page falls back to cached tasks and activity and shows a notice with a retry action. Calendar-created tasks go through the existing offline-safe create path (outbox + `client_op_id`), read `recurrence_end_date` from `CreateTaskInput`, and reconcile with persisted instances when the sync brings them in.
- `refreshAll`, TaskDrawer `onChanged` and sync invalidations also invalidate `['calendar']` so completing, deferring or editing a task moves it immediately.

## Known limitations

- The Flutter client does not have a Calendar view; parity is a separate follow-up.
- Physical-phone validation (Android TalkBack, real device 390 px/narrow layouts, contrast across themes/accents) has not been performed — the theme contrast unit tests and headless 390 px checks passed, but a real device run and screen-reader pass remain unverified.
- Drag-to-reschedule and durations remain out of scope.
