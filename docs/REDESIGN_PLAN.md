# DoneLog redesign — Phase 0 recon and plan

Status: **proposal for approval. No code, schema or data has been changed.**
Branch: `plan/redesign-phase-0` (this document only).

Sources read for this plan:

- repo: `README.md`, `AGENTS.md`, `server/API.md`, `server/API-PHASE23.md`,
  `docs/OPERATIONS.md`, `docs/RELEASING.md`, `web/src/**` (UI, `lib/parse.ts`,
  `lib/sync.ts`, `lib/offline.ts`, `lib/db.ts`, `lib/contrast.ts`),
  `server/internal/api/api.go` (route table), `server/internal/db/migrations/*`,
  `server/internal/store/review.go`, `web/package.json`, `web/playwright.config.ts`,
  `web/e2e/app.spec.ts`, `web/android/app/build.gradle`, `web/android/gradle.properties`.
- design (the four single-file prototypes kept outside this repo):
  `04-responsive.html` (web source of truth),
  `01-prototype.html` (phone source of truth), `02-design-system.html`
  (tokens, contrast, microcopy, Revision 2, Web app, Chart interactions,
  Parity with the current app), `03-rationale.html` (IA, gestures, motion,
  states, microcopy migration, implementation map, Revision 2 notes).

Where the prompt, the repo contract and the design files disagree, the repo wins
and the disagreement is listed in §8 for a decision.

---

## 1. What the server promises today (must not move)

These are the invariants the redesign has to keep, quoted from `server/API.md`:

- No `DELETE` endpoint for tasks; `activity_log` is append-only; abandoning keeps
  the row and the reason.
- `meta.change_seq` is one **global** monotonic counter; every write stamps its
  new `seq` on the task row and the activity row inside one transaction; a
  server-spawned recurring instance gets its own increment. No gaps, no
  tombstones.
- `GET /changes?since=` returns only the session user's rows with `seq > since`;
  settings are **not** in the delta (each client re-fetches `/api/settings`).
- `GET /events` is SSE with `event: tasks_changed` + `{"type","seq"}` and a
  `: ping` comment every 20s.
- Client resume order: **replay outbox first, then fetch the delta**, then store
  the returned `seq`.
- `client_op_id` dedupe in `processed_ops` is global and idempotent; repeating a
  transition on a task already in that state is a no-op with no new activity row.
- Server timestamps only: `completed_at`, `abandoned_at` come from the server.
- Per-user ledger and per-user settings; another user's row behaves as `404`.
- Auth: httpOnly `donelog_session` cookie (web) or `Authorization: Bearer` (native);
  `401` on missing/invalid.
- Attachments: disk-backed under `<data_dir>/uploads/...`, metadata in the
  `attachments` table, `seq` bumped on create/attach, whitelist + 10 MB cap.

Routes currently registered (`internal/api/api.go`, lines 219–260) — 40 handlers,
all under `/api/*` plus `/changes`, `/events`, and the static `/` fallback:
auth/signup/login/logout/me/timezone, reset request+confirm, tasks CRUD +
complete|abandon|defer|reopen|skip + stop-series|resume-series, attachments
(upload/download/patch/list-by-task), categories CRUD + archive/restore,
settings GET/PUT + telegram connect/disconnect, review, export JSON + markdown,
changes ×2, events ×2, reminders ack, healthz, auth-state.

Migrations present: `001`–`011` (init, phase23, users, password resets,
per-user settings, per-user ledger, reminder offset, location+attachments,
native sessions, reset attempts, reminder acks). **No new migration is needed for
any read-only addition in this plan**; one column addition is proposed in §6.

---

## 2. Feature inventory — what the redesign must keep

### 2.1 Web app shell (`web/src/App.tsx`)

| Feature | Detail |
| --- | --- |
| Desktop rail (`aside.rail`) | Brand, nav (Today / Done Log / Review / Settings) with counts, category list, saved views, "Nothing is deleted" note, pinned Export & backup + user chip + Reset |
| Mobile tab bar | Today, DoneLog, centre FAB (focus capture), Review, Settings |
| Topbar | Title + italic subtitle, date line with timezone, search icon, sync pill (`queued n` / `synced HH:MM`), Shortcuts button |
| Pull-to-refresh | On the `.scroller` container, 56px trigger, refetches tasks/categories/review/settings then `syncNow` |
| PWA install prompt | `beforeinstallprompt` capture, Install / Dismiss |
| Search palette | Whole-ledger search overlay |
| Shortcuts modal | `N / 1 2 3 E ? Esc` (current mapping) |
| Export modal | JSON snapshot + Markdown by month |
| Toasts | ok / warn / danger variants |
| Saved views | Stored in `localStorage` (`lib/savedViews.ts`): name + scope + category + sort + flaggedOnly |
| Reset (local data) | Clears Dexie scopes, cancels local reminders, clears attachment cache, reloads. Referenced by `docs/OPERATIONS.md` and `README.md` |
| Sync pill | `outboxCount()` + `lastSynced.at` polled every 2s |
| Identity handling | `activateOfflineIdentity`, `invalidateOfflineIdentity`, BroadcastChannel across tabs, per-account scopes `origin|id:N` |

### 2.2 Today (`web/src/pages/Today.tsx`, `components/Capture.tsx`, `components/TaskRow.tsx`, `components/TaskDrawer.tsx`)

**Seven scopes** (exact current predicates):

1. `today` — due_at ≤ today
2. `overdue` — due_at < today
3. `next7` — today ≤ due_at ≤ today+7
4. `all` — every open/deferred task ("All open")
5. `recurring` — `recurrence !== 'none'`
6. `nodate` — no `due_at` ("No date")
7. `deferred` — `status === 'deferred'`

Plus: seven sort keys (`due`, `priority`, `newest`, `oldest`, `category`,
`title`, `manual`), category chip filter, `flaggedOnly` override, "Save view"
dialog, group headers (Overdue / Today / Coming up / No date; or Flagged /
Everything else under priority sort), empty/loading/error states, count of open
items.

**Capture**: `#Category` (case-insensitive, non-archived), chrono-node dates and
times in the user's timezone, recurrence words (`daily|every day`, `weekly|every
week`, `monthly|every month`, `yearly|every year`), `!` / `!flag`, `remind` (a
second date phrase after `remind` becomes `remind_at`), parsed-token masking →
title, `toInput()` producing the create payload, offline enqueue with
`client_op_id`.

**Task row**: tick to complete, `→` defer, category dot + name, due phrase,
`Nd open`, recurrence badge, flags, notes preview.

**Task drawer** (detail): title, category select, due date/time, notes,
**location + maps link**, **attachments** (upload with whitelist/10 MB,
list, download, unlink), recurrence + anchor + end date, **stop-series /
resume-series**, **skip occurrence**, **reopen**, remind_at + enabled + offset
days, priority, activity timeline, save-on-blur edits.

### 2.3 Ledger / Done Log (`web/src/pages/DoneLog.tsx`)

Kind filter (Completed / Abandoned / Everything), month filter (in
`sessionStorage`, set by a `donelog:focus-month` event from Review), category
filter, grouped records with tick/✕, category, date, days open, recurrence,
abandoned reason, notes preview, closed time; opens the same drawer.

### 2.4 Review (`web/src/pages/Review.tsx`, `components/charts.tsx`, `lib/review-data.ts`)

Ranges week / month / year / all; four KPIs (done, abandoned, still open +
overdue, completion); 12-month bars with select → "View in Done Log"; donut for
completion; by-category bars; longest open (days); abandoned with reasons;
foot stats (avg/month, longest streak, this month, abandoned in period).

Server already returns everything above: `done, abandoned, skipped, still_open,
overdue, completion_rate, by_category[], monthly[12], longest_open[5],
abandoned_list[]` (`internal/store/review.go`).

**Gap:** there is no per-day series. The prototype fakes it (§6 B1).

### 2.5 Settings (`web/src/pages/Settings.tsx`)

Theme cards (3) with live contrast table, accent swatches (9) with contrast
verification (`lib/contrast.ts`, `contrast.test.ts`), Telegram connect /
disconnect (token + chat, write-only token), daily digest on + time, remind
default, **phone reminders toggle** (server `phone_reminders` + Android alarms),
category CRUD / archive / restore, timezone (IANA, server-validated) + week start
+ default category, export JSON / Markdown, sign out (revocation failure
handling), native server address switch with healthz probe, **legacy outbox
recovery** (rows written before account isolation: select → recover or discard),
Reset local data.

### 2.6 Login / recovery (`components/Login.tsx`)

Sign in (email or username), sign up (email + username + password ×2), forgot
password → reset code from Telegram → new password; native server URL entry.

### 2.7 Offline / sync engine (`lib/db.ts`, `lib/offline.ts`, `lib/sync.ts`, `lib/query.ts`, `lib/events.ts`)

Dexie v3 store `donelog`: `outbox` (scoped, `client_op_id`, `op`), `legacyOutbox`,
`meta`, `queryCache`. Outbox op kinds: `create-task`, `transition`
(complete/abandon/defer/reopen/skip), `patch`, `reminder-ack`. `replayOutbox`
verifies the web account binding (`/api/me`) before replaying, skips 4xx per-op,
aborts on 401, marks synced. `syncNow` = replay → `getChanges(lastSeq)` →
`applyDelta` to TanStack Query caches → persist cache+seq. Identity fences:
generation counters, `origin|id:N` scopes, active-auth SHA-256 binding for native,
signed-out tombstones, pending-cleanup keys, cross-tab BroadcastChannel.

### 2.8 Reminders

`lib/reminders.ts` (852 lines): Capacitor LocalNotifications scheduling with
exact alarms, reconcile to the offline-cached task list, ack to
`POST /api/reminders/ack` so the server suppresses the matching Telegram
reminder, cancel on sign-out / reset, open-task deep link, notification offset
days. Server side: 30s ticker sending Telegram reminders and per-user digests,
dedupe in `sent_reminders`.

### 2.9 Attachments & sharing (Capacitor)

`lib/attachments.ts` (363 lines): pick/upload, authenticated native download to
a per-download cache path, share sheet via `@capacitor/share`, generation-fenced
cache pruning, clearCache on sign-out. Share *target* (incoming `title/text/url`
+ `action=add`) handled in `App.tsx`.

### 2.10 Multi-account

Two accounts on one device: separate offline scopes and caches, switch by signing
out and in, no cross-account replay, account id verified against `/api/me`.

### 2.11 Test and release surface (baseline to keep green)

- Vitest: 20 test files, ~15.7k lines of source+tests under `web/src`, including
  `lib/sync.test.ts`, `lib/offline.test.ts`, `lib/reminders.test.ts`,
  `lib/api.test.ts`, `lib/attachments.test.ts`, component tests for Capture,
  Login, TaskDrawer, TaskRow, Today, plus `contrast.test.ts` and
  `native-config.test.ts`.
- Playwright: `web/e2e/app.spec.ts`, 14 tests, one project (chromium, 1280×900),
  driven by `scripts/e2e-server.mjs` + `vite preview`; it signs up through
  "Create account" and asserts a textbox named **"Quick add"**.
- Release: `applicationId com.donelog.app`; `versionCode` comes from
  `-PdonelogVersionCode=` and **is not pinned in `gradle.properties`** (default
  falls back to `1`); `versionName` reads `web/package.json` (currently `1.0.3`).

---

## 3. Design baseline (taken from the four design files)

Recorded here so Phase 1 can be built from a list, not from a prototype.

### 3.1 Tokens

Fonts: Instrument Sans (UI), Spline Sans Mono (data, tabular). Serif (Newsreader)
is **retired from app screens** (`02` §3, Revision 2). Radii 8 / 12 / 18 / 22 +
pill. Easing `--ease: cubic-bezier(.22,.9,.28,1)`, `--spring: cubic-bezier(.32,.72,0,1)`,
durations 140 / 220 / 320 ms, collapse 240 ms.

Surface + ink tokens (`04` `:root`, `02` §2), `data-theme` on the app shell:

| token | Near-black (ink) | Paper |
| --- | --- | --- |
| `--bg` | `#0B0C0F` | `#D9ECEF` |
| `--bg2` | `#15171C` | `#FFFFFF` |
| `--bg3` | `#1D2027` | `#C6E1E6` |
| `--line` | `rgba(220,230,245,.09)` | `rgba(20,40,58,.13)` |
| `--line2` | `rgba(220,230,245,.17)` | `rgba(20,40,58,.22)` |
| `--text` | `#ECEFF4` | `#14283A` |
| `--dim` | `#9AA3B2` | `#456072` |
| `--faint` | `#6B7483` | `#6F8797` |
| `--ok` (record) | `#4C93FF` | `#0B8F6A` |
| `--ok-ink` | `#FFFFFF` | `#FFFFFF` |
| `--ok-wash` | `rgba(76,147,255,.13)` | `rgba(11,143,106,.11)` |
| `--danger` | `#E4604A` | `#EA580C` |
| `--danger-wash` | `rgba(228,96,74,.13)` | `rgba(194,67,41,.10)` |
| `--warn` | `#F2B84B` | `#8A5A00` |
| `--info` | `#6FA8CC` | `#3D6E96` |
| `--plum` | `#B489CC` | `#7A5390` |
| `--shadow` | `0 18px 44px -18px rgba(0,0,0,.75)` | `0 16px 34px -20px rgba(30,40,70,.35)` |
| `--scrim` | `rgba(4,6,10,.62)` | `rgba(14,18,28,.42)` |

Accents — nine, with separate dark/light values and a verified ink
(`02` "Accent contrast", every pair ≥ 4.5:1 on the surface it sits on):

| accent | dark | light | ink on accent |
| --- | --- | --- | --- |
| white | `#F4F5F7` | `#1B2430` | `#0B0C0F` |
| blue | `#3D8BFF` | `#1962CF` | `#FFFFFF` |
| green | `#34D058` | `#107334` | `#0B0C0F` |
| red | `#FF4D6D` | `#C71940` | `#FFFFFF` |
| orange | `#FF9F1A` | `#955206` | `#0B0C0F` |
| purple | `#B45CF5` | `#8B3FD9` | `#FFFFFF` |
| cyan | `#5AC8FA` | `#086F90` | `#0B0C0F` |
| yellow | `#FFD60A` | `#845F00` | `#0B0C0F` |
| indigo | `#7B73F5` | `#4F46E5` | `#FFFFFF` |

Paper's default action colour is crimson (`#E11D48`) with teal (`#0B8F6A`) for
"recorded"; dark defaults to blue. On Paper the capture bar and side menu are
deep navy (`#1F3547`) with near-white-at-50–92% text.

Charcoal is **not** tokenised in `04` (only `ink` and `paper` have `:root`
blocks; charcoal appears once as `data-surface="charcoal"` → `#101115`, and in
the settings preview as `#17181C`). See §8/§9.

Category colours remain **user data** (`categories.color`, server-seeded
`#0A84FF`, `#30D158`, `#FF9F0A`, `#BF5AF2`, `#FF375F` per current seeds). The
design's example hues (`#4E9E6F`, `#C08A2D`, `#5B7EA6`, `#C25E4A`, `#8E68A8`) are
illustrative only — existing users' colours must not be rewritten.

### 3.2 Layout contract

- **< 900px** phone layout: floating tab bar (Today, Ledger, Review, Settings),
  slide-over menu (avatar progress ring, greeting, Today/Ledger/Review/Settings,
  collapsible Calendar / Views / Tags, Export `E` and Shortcuts `?`), bottom
  sheets, masthead with progress ring on the menu button, day picker, sync pill,
  search.
- **≥ 900px**: persistent sidebar `clamp(248px, 15.5vw, 300px)`, centred content
  (max ~860px), dialogs as centred modals (composer ≤ 580px, action sheet ≤ 360px),
  task detail as right-hand 440px panel, hover-only affordances gated on
  `(hover: hover)`.
- **≥ 1280px**: the detail panel docks beside the list (content gets `right: 440px`,
  scrim off, toasts shift).
- **≥ 1360px**: "Today at a glance" column (progress ring, Next up card with
  Record it / Details, This week chart solid = recorded, dashed = due, red dashed =
  owed).
- Review/Settings page grids use **container queries** on the screen container
  (600px → 4 KPIs, 860px → two columns), so they fold when the panel docks.
- Copy the shell as data attributes: `data-theme` (near-black | charcoal | paper),
  `data-accent` (9), `data-row-style` (wash | ring).

### 3.3 Behaviour contract

- Task rows: **Wash** (default) tints the card with `color-mix(--cc 12%, --bg)`
  and colours the tick ring; **Ring** keeps the card neutral. Rows are not a fixed
  height and may grow to two lines. Washed rows without a category stay neutral.
  Deferred rows carry `DEFERRED → date` (date hidden under 900px).
- Swipe right ≥ 96px records; swipe left ≥ 70px defers; rubber-band past ±132px;
  haptic tick once on crossing (medium), success on record.
- Undo toast 5s with a draining line after record or defer; undo of a record is a
  queued **reopen**, undo of a defer restores the previous `deferred_until` — and
  inside the 5s window the queued op is cancelled rather than sending two.
- Abandon requires a reason; the reason is shown in the Ledger and Review.
- The row's ⋯ (and hover Record/Defer) must not also open the detail panel.
- Pull-to-refresh on Today; drag-to-dismiss sheets (release past 110px or with
  velocity).
- Composer: live parse pills (due / time / recurrence / flag / remind / "Nd since
  capture"), rotating syntax examples in the bar, tappable "Try typing" tokens,
  "Use example" card.
- Day picker: tap the date → Mon–Sun strip, pick a day to see what is due and
  what was recorded then (read-only), "Today" returns.
- Today group header "Today · 2 of 6" with a filling line; Overdue is a group at
  the top of Due, not a scope.
- Keyboard: `N`, `/`, `G` then `T/L/R/S`, `E`, `?`, `Esc`; desktop capture bar is
  a real input: `↵` logs, `⇧↵` opens the composer with the text.
- States: every surface ships loading (skeleton, no spinner), empty ("A quiet
  ledger."), error ("Can't reach your server" + Retry + Keep working), offline
  (amber pill, actions still queue).
- Motion: 180ms tab rise+fade, 240ms collapse on record, 320ms sheet spring,
  140ms chips, 260ms toast; no confetti; Reduce Motion collapses to cross-fades.
- A11y: 44px touch targets on touch devices, visible focus rings, aria labels on
  icon buttons, no colour-only state, contrast per the table above.

---

## 4. Feature → design mapping

| Current feature | Where it lives in the new design | Notes |
| --- | --- | --- |
| Seven scopes | Due / Upcoming / Someday chips + **Views** (Next 7 days, All open, Recurring, Deferred, Flagged) in the menu | Views are predicates over the same task query, each with a count; a chosen view shows as a removable chip. Overdue is a group inside Due. "No date" = Someday |
| Sort keys (7) | Sort moves into a small action sheet on the list header | Keep all seven; `manual` = seq order |
| Category chips | **Tags** in the side menu (counts), applied as a view filter | Archived categories excluded from capture parsing (already the case) |
| Flagged only | Views → Flagged | |
| Save view / saved views | **Dropped** by design (`02`, `03`) | See §8 conflict C2 |
| Capture (parser, offline) | Sticky capture bar on Today + composer sheet with parse pills | Parser, offline enqueue and `client_op_id` untouched |
| Task row actions | Swipe right record, swipe left defer, ⋯ action sheet, hover Record/Defer on mouse | Same mutations (`useCompleteTask`, `useDeferTask`) |
| Task drawer (detail) | Right panel (`≥1280px` docked) / full sheet; Details + Activity tabs | Keep every field: category, due date/time, notes, location + maps, attachments, recurrence + anchor + end date, remind + offset, priority, stop/resume series, skip, reopen |
| Activity history | Activity tab in the detail panel | `activity_log` already has everything |
| Deferral | Swipe left / action sheet / defer sheet; `DEFERRED → date` badge; Deferred view | |
| Recurring | Recurrence pill in row meta; Recurring view; series controls in detail | |
| Reminders | Settings → Reminders (phone reminders, remind default, exact alarms, time zone) + composer bell | Server Telegram digest stays in Settings |
| Ledger | Ledger screen: kind chips (Recorded / Abandoned / Everything), month bands, category filter, reasons, notes | Renamed "DoneLog" → "Ledger" in chrome only |
| Review | Insight sentence, 4 KPIs, 12-week heatmap, 12-month bars, by-category, longest open, abandoned with reasons | Needs B1 for real per-day data; everything else exists |
| Settings | Two columns: Appearance (theme cards, task style, accent), Reminders, Digest, Categories, Account & server (server address, export, sign out), Time zone row | Reset local data must stay somewhere (§8 C2) |
| Search | `/` or the masthead search icon → palette | Unchanged behaviour |
| Export | Sidebar footer `E` + Settings → Export & backup | JSON + Markdown endpoints unchanged |
| Telegram pairing + password reset | Settings → Account; Login → Forgot password | Endpoints unchanged |
| Multi-account | Sign out → sign in re-scopes Dexie, cache and reminders | Must survive the UI rewrite |
| PWA install prompt | Keep, restyled; only where the browser fires the event | Not in the design, not in the parity list |
| Pull-to-refresh | Keep on Today | In the design |
| Shortcuts modal | Sidebar footer `?` | Update the key list to `G T/L/R/S` |
| Reset | Must remain (§8 C2) | Proposal: Settings → Account & server → "Reset local data" |

---

## 5. Sync-status source (one derivation, three renderers)

There is no server sync-status endpoint and none is needed. The state is local:

```
queued = outboxCount(scope)                    // Dexie / Drift
lastOk = lastSynced.at                         // ISO timestamp of last successful replay+delta
failed = lastAttempt.kind === 'network'        // last sync attempt threw a network/timeout error
```

- `queued > 0` → **Offline · N queued** (amber, `--warn`), regardless of `failed`.
- `queued === 0 && failed` → **Server unreachable** (`--danger`), with the Retry /
  Keep working error card on the surface that failed.
- else → **Synced HH:MM** in the user's timezone (`--ok` dot).
- A 401 is not "unreachable": it clears the credential, keeps the outbox and cache,
  and returns to sign-in (existing behaviour, must be preserved).

Renderers: the masthead pill (text + dot), the phone collapse (dot only, taps to
explain), the sidebar avatar dot. Implementation: extend `lib/sync.ts` with a
tiny observable `syncState {queued, lastOk, failed}` written by `syncNow`/
`replayOutbox` and read by the shell; the Flutter mirror implements the same
enum (`synced(t)|offline(n)|unreachable`) in its sync state machine so the two
apps cannot disagree about wording.

---

## 6. Backend gaps and proposed additive changes

Nothing here edits or drops a column, rewrites history or hard-deletes data.
Both items need your explicit approval before I write them.

### B1 — real per-day recorded counts for the heatmap and tooltips

**Why:** the design's 12-week heatmap and its tooltips need per-day figures, and
`02` "Accuracy rule" requires the day cells to add up to the month bars and
today's cell to equal the ring count. `/api/review` only returns monthly totals.
The prototype fakes days by apportioning a month across its days.

**Proposal:** a new read-only endpoint, same auth, same per-user scoping, same
ledger-timezone boundaries as `monthly` so the numbers reconcile by construction.

```
GET /api/review/days?weeks=12           (default 12, 1..52)
    or ?from=YYYY-MM-DD&to=YYYY-MM-DD   (inclusive, ledger timezone)

200 {
  "from": "2026-09-07", "to": "2026-11-29",
  "timezone": "Africa/Cairo",
  "days": [
    { "date": "2026-11-28", "done": 3, "abandoned": 1, "skipped": 0,
      "items": [ { "id": 41, "title": "Sent invoice to Marta" },
                 { "id": 39, "title": "Dentist" } ] }
  ]
}
```

- Days with zero activity are omitted (client fills the grid).
- `items` is capped at 3 newest recorded items per day (the tooltip shows "and N
  more" client-side from `done`).
- `done` per day is `COUNT(*) WHERE status='done' AND completed_at` inside that
  local day, using the same location the monthly aggregate uses
  (`s.LocationForUser`), so `SUM(days.done for month M) == monthly[M].done`.
- Read-only: no migration, no `seq` bump, not in `/changes`, no effect on any
  existing client.
- Tests (Go): day bucketing across a DST change, month-boundary reconciliation
  against `Store.Review`, per-user isolation, invalid params → `400`,
  empty range → `[]`.
- `server/API.md`: new subsection under Review, marked "additive, no client
  dependency".

Alternative rejected: adding a `days` array to `GET /api/review` — it would
inflate every review response (the ranges differ) and couple the payload the
mobile app already consumes.

**What does not need an endpoint:** "This week" chart due/owed counts (derived
from `due_at` on the task list the client already has), the day picker's "what
was due / what was recorded then" (recorded = tasks with `completed_at` in the
day, and the client holds all tasks), month-over-month delta and 12-month
average in bar tooltips (derived from `monthly`).

### B2 — per-user task row style (Wash | Ring)

**Why:** the design stores the row style **per user** (`02` Revision 2, `03`
Revision 2: "a per-user setting `rowStyle: wash | ring`, default wash"), so it
must survive device changes like theme and accent do. Today `user_settings` has
`theme`, `accent`, `digest_*`, `remind_default`, `week_start`,
`default_category_id`, `phone_reminders`, Telegram fields — nothing for rows.

**Proposal:**

- Migration `012_row_style.sql`:
  `ALTER TABLE user_settings ADD COLUMN row_style TEXT NOT NULL DEFAULT 'wash';`
  (additive; existing rows get `wash`, which is the design's default).
- `GET /api/settings` gains `"row_style": "wash"|"ring"`;
  `PUT /api/settings` accepts optional `row_style` (invalid → `400`).
  Optional field, existing clients ignore it.
- Settings writes already bump `seq` and each client re-fetches its own settings
  (settings are outside the delta) — unchanged.
- Tests (Go): default for a fresh signup, round-trip, rejection of an unknown
  value, second-account isolation.
- `server/API.md`: settings shape + enum line, marked additive.

Phase-1 order: B2 first (small, unblocks the browser test of both row styles),
then B1 (unblocks the heatmap).

### Not proposed (and why)

- No change to `/changes`, `/events`, `/tasks`, transitions, or the outbox
  contract.
- No new accent or theme value. The stored enum is
  `white|blue|green|pink|orange|purple|cyan|yellow|indigo` and
  `near-black|charcoal|paper`; §8 C1 explains the `pink`/`red` label mismatch.
- No server-side "saved views", no per-user calendar endpoints, no sync-status
  endpoint (local state, §5).
- No data migration of any kind: all data stays where it is.

---

## 7. Sync/date/timezone decisions the UI must not break

- "Today", week boundaries, heatmap rows and day-picker rows all use the
  **user's** timezone from `/api/me` (`Africa/Cairo` default in the design copy,
  never hard-coded dates or weekday names).
- Week start comes from `settings.week_start` (0–6, default 6 = Saturday); the
  week strip and heatmap columns must honour it rather than assuming Monday.
- Review's month/day boundaries come from the server (ledger timezone). The web
  app must render what the server returns rather than re-bucketing in the browser,
  otherwise the tooltip numbers stop reconciling.
- The design's demo date (Saturday 28 November 2026, week Mon 23 – Sun 29) is
  demo data and must not appear in shipped code.

---

## 8. Conflicts and decisions I need from you

**C1 — accent name `pink` vs design `red`.** The server enum (and
`API.md`) stores `pink`, and the current UI labels it "pink" (`#FF375F`). The
design's nine accents are `white, blue, green, red, orange, purple, cyan,
yellow, indigo` with different hexes. Renaming the stored value or dropping
`pink` would be a breaking settings change. Proposal: keep the stored values
untouched and map **label "Red" → stored `pink`**, with the design's verified
hexes. Nothing on the server changes; a user who picked pink keeps pink.

**C2 — the design drops saved views, "Save view" and Reset; the prompt says no
feature regression.** These three appear in the "left out on purpose" list. My
proposal: drop saved views and Save view (design intent, low value, and the Views
menu now covers the same ground), but **keep "Reset local data"** — it is a
documented operational recovery step in `docs/OPERATIONS.md` and `README.md`, and
dropping it would remove a recovery path. It moves to Settings → Account &
server, confirmed by a dialog. Tell me if you want saved views kept instead; if
so I will restore them as a Views submenu and it costs Phase 1 about half a day.

**C3 — default accent for new users.** The design defaults to blue on dark and
crimson on Paper; the server default for a new `user_settings` row is
`theme=near-black, accent=white` (`API.md`, migration `005`). Changing the
column default is a server behaviour change to a documented default, so I am not
doing it unasked. Options: (a) leave the server default and let new users land on
white (design's "white" is a valid accent, contrast 16:1); (b) a migration
changing the default to `blue` for **new rows only**. I recommend (a) for Phase 1
and revisiting in Phase 2 if it looks wrong on Paper — the design's Paper default
(crimson action + teal recorded) is a theme rule, not the accent setting, and I
will implement it that way.

**C4 — Paper's "crimson actions + teal recorded" vs the chosen accent.** `04`
sets Paper's `--accent` to `#E11D48` and `--ok` to `#0B8F6A` while the accent
picker exists. I read this as: on Paper the recorded/primary **semantic** colours
are crimson+teal, and a user-chosen accent still drives selection/active states.
If instead Paper should ignore the user accent, say so before Phase 1 — that
changes how the token layer composes.

**C5 — Charcoal has no token set.** Only `ink` and `paper` have `:root` blocks
in `04`; charcoal exists as `data-surface="charcoal"` (`#101115`) and a settings
preview (`#17181C`). I will derive a charcoal set from those two values plus the
near-black ink family, and verify every pair against the contrast table. Please
confirm that deriving is acceptable rather than asking the designer for a third
block.

**C6 — Android `versionCode` is not actually pinned.** `README.md` and
`docs/RELEASING.md` say `web/android/gradle.properties` carries `15`; the file
does not contain `versionCode` at all, and `build.gradle` falls back to `1`
unless `-PdonelogVersionCode=` is passed. The next Flutter release will therefore
use **`16`**, passed explicitly (and I will fix the two docs, on the release
branch, as part of Phase 2). Confirm 16 is the right next value.

**C7 — Flutter cannot use the design's Capacitor haptics plugin.** `03` suggests
`@capacitor/haptics`; the Flutter app will use `HapticFeedback` from
`flutter/services` (no new native permission). Same three intensities, same
trigger points.

---

## 9. Risks

| # | Risk | Impact | Mitigation |
| --- | --- | --- | --- |
| R1 | Heatmap cells and month bars disagree | Design's accuracy rule fails; users stop trusting Review | B1 computes days in the same location/boundaries as `monthly`; a Go test asserts the sum, a web test asserts the rendered cells sum to the bar |
| R2 | UI rewrite breaks the existing test suites | ~15.7k lines of tests, 14 Playwright tests keyed to old class names and the "Quick add" label | Land the token layer + shell first with tests green, then rewrite screen by screen; update selectors in the same commit as each screen; keep all `lib/*` tests untouched |
| R3 | Saved-view/Reset/install-prompt removal is read as a regression | Trust | §8 C2 decision before Phase 1 |
| R4 | Accent/theme defaults shift users' stored appearance | Silent visual change | No server default change; only label mapping; a settings read must never write |
| R5 | Container queries + `:has()` in older browsers | Layout breaks on old Chrome/WebView | Target the bundled Chromium and modern Android WebView; the Flutter app is a real UI, not a WebView, so the risk is desktop browsers only |
| R6 | Parser ported to Dart drifts from chrono-node | Same text parses differently on phone and web | One shared JSON fixture file used by both suites; the Dart implementation covers exactly the listed phrases and the fixtures gate both |
| R7 | Flutter reminders fail in Doze / after reboot / after a time zone change | Core parity feature ("reminders fire with the server off") | Exact alarms + `BOOT_COMPLETED` + `TIMEZONE_CHANGED` receivers, `flutter_local_notifications` scheduling, real-device gate per `RELEASING.md` |
| R8 | Flutter outbox diverges from the web engine | Duplicate or lost writes across devices | Same order (replay → delta), same `client_op_id` reuse, same 401 handling; state-machine tests against a fake server with recorded fixtures |
| R9 | Accelerated rebuild tempts a schema change | Data loss | No server schema change beyond B2's nullable-default column; every local migration backed up per `OPERATIONS.md` |
| R10 | `versionCode` regression | Users cannot update in place | Explicit `-PdonelogVersionCode=16`, docs corrected, release job asserts it |
| R11 | SSE on Android while backgrounded | Stale data / battery | Treat SSE as a hint: reconnect with backoff, always resume via replay + `/changes?since=` |
| R12 | Fonts: the design uses Google Fonts; the repo self-hosts | Offline PWA breaks or a network dependency appears | New `@fontsource/instrument-sans` + `@fontsource/spline-sans-mono` packages (dependency approval, §12) |
| R13 | Phase 3: unsynced Dexie outbox is invisible to Flutter | Silent data loss on upgrade | Final Capacitor release with "N changes not synced yet" + Sync now; migration checklist in `docs/MIGRATING_TO_FLUTTER.md` |
| R14 | Two codebases write during the transition | Divergent optimistic state | Server is authoritative; Phase 3 keeps the Capacitor shell installable for rollback |

---

## 10. Phase 1 — web redesign (`web/`)

Branches: `web/phase-1-tokens`, then one branch per screen group; small commits.

1. **Tokens + fonts.** `lib/tokens.ts` exporting the §3.1 tables; `index.css`
   rewritten to `[data-theme][data-accent][data-row-style]` custom properties;
   self-host Instrument Sans + Spline Sans Mono; keep `--ok/--warn/...` names so
   existing components resolve; extend `contrast.ts` + `contrast.test.ts` to
   assert every accent/theme/ink and text pair against the §3.1 table.
2. **AppShell.** `components/shell/AppShell.tsx` with `Sidebar`, `Main`,
   `DetailPanel` slot, `MobileTabBar`, `SlideOverMenu`, `SyncPill`, `Toasts`,
   `UndoToast`. Routes stay state-based as today (no router dependency added).
   `data-*` attributes on the shell root. Keyboard: `N`, `/`, `G T/L/R/S`, `E`,
   `?`, `Esc`.
3. **Today.** Masthead (menu ring, day picker, sync pill, search), capture bar as
   a real input with live parse pills + rotating examples, scope chips
   (Due/Upcoming/Someday) with counts, Views (Next 7, All open, Recurring,
   Deferred, Flagged) in the menu with counts, group headers `Today · 2 of 6`
   with the filling line, Overdue group, day filter, sort action sheet, empty /
   loading / error / offline states.
4. **Task row.** Wash/Ring from `data-row-style`, category tint via `--cc`,
   two-line titles, DEFERRED badge, meta (category · due · one extra), pointer
   swipes with the exact thresholds + haptic hooks (`navigator.vibrate` guarded),
   ⋯ action sheet, hover Record/Defer under `(hover: hover)` with
   `stopPropagation`, collapse animation on record.
5. **Detail panel.** Same sheet component rendered as an overlay (<1280px) or a
   docked 440px panel (≥1280px): Details + Activity, field rows with inline
   editors, location + maps, attachments (upload/list/download/unlink), recurrence
   + anchor + end date, remind + offset, stop/resume series, skip, reopen, abandon
   dialog with a required reason, undo.
6. **Ledger.** Kind chips, month bands, category filter, reason lines, notes
   preview, `donelog:focus-month` still wired from Review.
7. **Review.** Insight sentence, 4 KPIs, 12-week heatmap from B1, 12-month bars,
   by-category, longest open, abandoned with reasons; one shared tooltip fed by
   the same series the chart draws (heatmap cell / month bar / category row per
   `02` "Chart interactions"); touch = toast, hover = floating card that flips at
   the viewport edge; entrance stagger + count-up, Reduce Motion collapse.
8. **Settings.** Two-column container-query grid: Appearance (3 theme cards with
   live contrast, task style, 9 accents), Reminders (phone reminders, remind
   default, exact alarms, time zone), Digest (on, time), Categories (CRUD,
   archive, restore), Account & server (server address, Telegram connect/
   disconnect, export, sign out, Reset local data per §8 C2), legacy outbox
   recovery.
9. **Login + search palette + export + shortcuts** restyled to the same tokens.
10. **A11y pass.** Focus rings, aria labels, `role`/`aria-selected` on tabs and
    chips, 44px targets behind `(pointer: coarse)`, reduced motion, contrast
    assertions, no colour-only state.
11. **Tests.** Keep every `lib/*` test. Update component tests for the new
    markup; add tests for parser pills (`Capture`), scope/view predicates
    (`Today`), and undo (cancel queued op inside 5s, reopen after). Playwright:
    390 / 820 / 1280 / 1600 px × three themes — no horizontal overflow, no
    console errors, flows: log, record, defer, abandon, undo, switch views, open
    panel; screenshots attached per phase report.
12. **Acceptance.** Every row in §2 has a home in §4; the app runs against a copy
    of production data (backed up per `OPERATIONS.md`), with the server on the
    unchanged contract.

## 11. Phase 2 — Flutter app (`mobile/`)

Stack as specified (Riverpod, go_router, Drift, `flutter_secure_storage`,
`flutter_local_notifications`, `CustomPainter` charts, SSE client). No WebView.
Same `applicationId com.donelog.app`, same signing key, `versionCode` 16 (§8 C6).

1. `mobile/` scaffold, theme extension mirroring §3.1 (3 themes × 9 accents ×
   2 row styles), typography (Instrument Sans / Spline Sans Mono, subset + locked
   fallbacks), adaptive icon + splash.
2. API client + Drift schema (`tasks`, `categories`, `activity`, `outbox`,
   `meta`, `query_cache`) mirroring the Dexie tables and scopes; secure-store
   token; 401 → clear token, keep outbox + cache, replay after sign-in.
3. Sync engine: replay → `/changes?since=` → SSE with heartbeat → resume with the
   same status enum (§5). Ported unit tests with a fake server + recorded fixtures.
4. Parser: Dart port of `lib/parse.ts` (categories, plain-word dates, times,
   recurrence, `!`, `remind`) driven by a **shared JSON fixture file** consumed by
   both the TS and Dart suites.
5. UI: Today (ring on menu, day picker, sync pill, capture bar, scopes, views,
   group header), rows with swipe thresholds + springs + haptics + undo toast,
   composer sheet with parse pills, task sheet (Details/Activity), action sheet,
   abandon dialog, Ledger, Review (heatmap + bars, tap for details), Settings
   (Appearance incl. task style, Reminders incl. time zone + exact-alarm state,
   Account & server), sign-in + recovery; edge-to-edge, predictive back, status
   bar per theme.
6. Reminders: exact alarms, `BOOT_COMPLETED`/`TIMEZONE_CHANGED` reschedule, ack to
   `/api/reminders/ack`, deep link into the task; real-device gate (killed app,
   reboot, Doze, time zone change).
7. Attachments: picker + authenticated download + native share target, cache
   pruning on sign-out.
8. Tests: unit (parser, outbox, sync state machine), widget (rows, sheets),
   integration (offline → online replay).
9. Release: GitHub release job building the signed APK, `versionCode` assertion;
   `docs/RELEASING.md` + `docs/OPERATIONS.md` updated (including the C6 fix).
10. Stretch (separate PR, only after parity): notification actions Record /
    Snooze through the outbox; Today widget via native Kotlin.

## 12. Phase 3 — cutover

1. Final Capacitor release of the existing shell: banner "N changes not synced
   yet" + Sync now, driven by `outboxCount`; no other changes.
2. `docs/MIGRATING_TO_FLUTTER.md`: sync and drain the outbox → install the Flutter
   build (same package, key, higher code) → sign in again (secure store is new) →
   verify counts against `/api/export.json` → rollback path (keep the last
   Capacitor APK installable).
3. Keep the Capacitor shell in the tree until you confirm a week of real use.

---

## 13. Dependencies I would need to add (asking first)

Web: `@fontsource/instrument-sans`, `@fontsource/spline-sans-mono` (self-hosted
fonts; nothing else changes — React, Vite, TanStack Query, Dexie, chrono-node stay).

Flutter (new folder, so all new): `flutter_riverpod`, `go_router`, `drift`,
`drift_flutter`/`sqlite3_flutter_libs`, `flutter_secure_storage`,
`flutter_local_notifications`, `timezone`, `flutter_timezone`, `share_plus`,
`file_picker`, plus `drift_dev`/`build_runner` as dev dependencies, and
`http`/`web_socket_channel`-free SSE via `dart:io HttpClient`. Nothing else is
pulled in without asking.

Generated models: I will try to derive an OpenAPI description mechanically from
the Go route table + handler structs; if that is not cheap and reliable I will
hand-write the models and gate them with recorded fixtures, as the prompt allows.

---

## 14. Decisions requested before Phase 1 starts

1. **B1** (`GET /api/review/days`) — approve the endpoint shape?
2. **B2** (`user_settings.row_style` + settings field) — approve the column and
   migration `012`?
3. **C1** accent label mapping (`Red` → stored `pink`, no server change)?
4. **C2** saved views dropped / Reset kept — confirm, or keep saved views?
5. **C4** Paper's crimson+teal: theme semantics only, or override the user accent?
6. **C5** deriving the Charcoal token set is acceptable?
7. **C6** next `versionCode` = 16?
8. **§13** dependencies: self-hosted Instrument Sans + Spline Sans Mono on web,
   and the Flutter package list?

Once approved I will start Phase 1 on its own branch, backend additions first,
and report back with what changed, what was tested, what I could not test, and
screenshots.
