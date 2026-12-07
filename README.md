# DoneLog

A personal, self-hosted todo app where finished work becomes a permanent, reviewable log — instead of disappearing when checked off.

Every item has a lifecycle (`open → done / abandoned / deferred`), no item is ever hard-deleted, and the payoff screen is the **Review**: what you got done this month/year, what you abandoned and why, and what's been sitting open the longest.

Self-hosted in one Docker container (Go + SQLite). React PWA for phone + desktop, plus a native Flutter Android app for reminders and attachments.

## Quick start

On the Docker host, copy `.env.example` to `.env`, set the deployed web origin
and any trusted reverse-proxy addresses, then run:

```sh
docker compose up -d --build
curl --fail http://127.0.0.1:2022/api/healthz
```

Open the service, create the first account, and pair Telegram in Settings if
password recovery by Telegram is wanted. The first account is created through
signup; there is no bootstrap password.

- [Operations and backup/restore](docs/OPERATIONS.md) — configuration, safe
  updates, SQLite plus attachment backups, restore, and proxy setup.
- [Release guide](docs/RELEASING.md) — versioning, optional Android signing,
  provenance, delivery, rollback, and the remaining physical-device gates.
- [API contract](server/API.md) — HTTP, sync, reset, attachment, and settings
  behavior.

## Status

The Go/SQLite backend, sync contract, React PWA, and Flutter Android app are
implemented. The app is `1.1.0+16`; it replaces the retired Capacitor shell and
is signed with the release keystore described in the release guide. Device
installation and the remaining physical-device lifecycle gates are documented
there too.

## Source

The repository is hosted privately at
[github.com/Devhoss/donelog](https://github.com/Devhoss/donelog).

## Password recovery

### Telegram reset code

1. Pair Telegram in DoneLog settings first. Pairing sends a test message to the
   selected chat and saves that chat for the account.
2. On the sign-in screen, choose **Forgot password** and enter the account's
   email or username. The response is identical whether or not an account
   matches.
3. If the account is paired, its Telegram chat receives a 64-character reset
   code asynchronously. The code expires after one hour and is never available
   from server logs or the HTTP response.
4. Enter the code and a new password (at least 8 characters). Confirmation
   replaces the password and revokes every web and native session. A Telegram
   notification reports the change.

Requesting another code invalidates the previous unused code. Five failed
confirmations invalidate a code. If Telegram is unavailable, unpaired, or you
suspect the account was compromised, use the operator CLI instead.

**Security boundary:** Telegram chats are not end-to-end encrypted. Anyone who
controls the paired Telegram account can receive reset codes, so protect that
account with a strong password and two-step verification.

### Operator CLI (works while the server is running)

The same `donelog` binary provides an interactive recovery command. It opens the
configured SQLite database directly, prompts for the new password twice without
echoing it, revokes all sessions, invalidates reset codes, and sends a best-effort
Telegram notification. The identifier is checked before prompting; an unknown
account prints `account not found` and exits without changes.

For a binary installation, run from the directory containing the configured
database (or set `DONELOG_DB`):

```sh
donelog reset-password --identifier alice
```

For the Docker image, invoke the binary directly because the final image has no
shell. Replace `donelog` with the actual container name if it differs:

```sh
docker exec -it donelog /donelog reset-password --identifier alice
```

An interactive terminal (`-it`) is required for the hidden password prompt. The
default Docker database is `/data/donelog.db`; `DONELOG_DB` can override it. Every
database connection uses WAL mode and a 5-second busy timeout, so the command can
run alongside the server and waits for an active writer rather than immediately
failing with `database is locked`.

### Reverse proxies and reset throttling

By default DoneLog ignores `X-Forwarded-For`. Behind Nginx Proxy Manager,
Tailscale Serve, or another controlled reverse proxy, set
`DONELOG_TRUSTED_PROXIES` to a comma-separated list of the proxy's exact IPs
and/or CIDRs, for example:

```sh
DONELOG_TRUSTED_PROXIES=127.0.0.1,::1,203.0.113.0/24
```

Use the actual proxy addresses for your deployment; do not trust all addresses.
The provided `compose.yml` forwards this optional variable from `.env`. The
outermost proxy must overwrite untrusted forwarding headers. Invalid proxy
entries prevent startup. With this setting, reset throttling uses the nearest
untrusted client in the forwarding chain instead of treating every request as
coming from the proxy.

Reset requests are limited to 5 per 15-minute fixed window per IP and normalized
identifier. Confirmations are limited to 10 per IP, 10 per account, and 5 per
code hash; the account bucket is shared across email and username aliases and
newly issued codes. These in-memory limits expire and reset on server restart;
they do not permanently lock an account. See [the API contract](server/API.md#password-recovery)
for exact responses and reset semantics.

### Signed-out clients after a reset

A `401` clears the stored session, returns the app to sign-in, and preserves the
local Dexie outbox, query cache, and sync metadata. After the next successful
sign-in, queued work replays with the new credentials before the change delta is
applied. Explicit sign-out or an explicit local-data reset remains separate and
still clears local data.
