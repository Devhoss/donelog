# DoneLog operations

## Configuration

Copy `.env.example` to `.env` beside `compose.yml`, then replace the example
origin. Compose reads these values when creating the container.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DONELOG_DB` | `/data/donelog.db` in the image | SQLite database path. |
| `ADDR` | `:8080` in the image | HTTP listen address. |
| `DONELOG_CORS_ORIGINS` | native/local origins only | Exact origins allowed to make credentialed cross-origin browser requests. |
| `DONELOG_TRUSTED_PROXIES` | empty | Exact proxy IPs and/or CIDRs whose forwarding headers may be trusted. |
| `DONELOG_TELEGRAM_API_BASE` | Telegram production API | Optional API base override, primarily for isolated testing. |
| `TZ` | `UTC` | Container timezone used by reminder scheduling and display defaults. |
| `VERSION`, `COMMIT`, `BUILD_DATE` | development values | Image labels and `donelog version` output. Release automation should set exact values. |

The binary embeds IANA timezone data, so user timezones such as
`America/New_York` work in the shell-free production image without a system
zoneinfo directory.

The same-origin web UI does not need a CORS entry. If a separate web origin
calls the API, add that complete origin, including scheme and port when
non-default. The native app uses its own HTTP client and needs no CORS entry.
Origins are
comma-separated and must not contain a wildcard. Exact matches receive
credential permission headers; unlisted origins receive none.

The browser session cookie is `SameSite=Lax`. A separate web/API origin works
only when both origins are same-site (same scheme and registrable domain).
Cross-site web/API deployments must put the web UI behind the API's origin
with a reverse proxy; do not weaken the cookie to `SameSite=None`. Native
bearer-token requests omit browser credentials and are unaffected by this
cookie restriction.

Leave `DONELOG_TRUSTED_PROXIES` empty for direct client connections. For a
controlled reverse proxy, list only the actual proxy addresses. The outermost
proxy must replace untrusted forwarding headers. Invalid entries prevent
startup rather than weakening reset throttling.

`.env`, databases, Android signing files, and private notes are excluded from
Git. Do not put credentials in the image or publish the environment file.

## Start and update

Build and run on the Docker host, not on a developer workstation:

```sh
cp .env.example .env
# Edit .env before the first start.
docker compose up -d --build
docker compose ps
curl --fail http://127.0.0.1:2022/api/healthz
```

For an update, preserve the existing `.env` and `data` directory. From a
reviewed source checkout:

```sh
docker compose build --pull
docker compose up -d --no-deps --force-recreate donelog
curl --fail http://127.0.0.1:2022/api/healthz
docker compose logs --tail 100 donelog
```

A successful health response is `{"ok":true}`. Also open the deployed web UI,
sign in, create a disposable task, and confirm the served JavaScript bundle
changed. The PWA uses an auto-update service worker; a hard reload may be
needed to pick up a new shell after the first visit.

The image contains no shell. Recovery and version commands invoke the binary
directly:

```sh
docker exec donelog /donelog version
docker exec -it donelog /donelog reset-password --identifier alice
```

Do not use `docker compose down -v`: the named bind-mounted `data` directory
contains the only server-side database and attachment files.

## Backup

A consistent offline backup is the safest option because it captures SQLite,
its WAL state, and attachment binaries at the same point in time. It requires a
short maintenance window.

```sh
docker compose stop donelog
mkdir -p backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
tar -C . -czf "backups/donelog-$stamp.tar.gz" data .env
sha256sum "backups/donelog-$stamp.tar.gz" > "backups/donelog-$stamp.tar.gz.sha256"
docker compose start donelog
```

The archive contains password hashes, sessions, Telegram bot tokens, reset
metadata, tasks, and attachments. Encrypt it, restrict access, and store a copy
off the Docker host. Never include it in source control or a public artifact.

If downtime is unacceptable, use SQLite's online backup API to create a
consistent database copy, then copy `data/uploads` during a write pause. Merely
copying a live `donelog.db` without its WAL is not a valid backup. Test both the
database and attachment restore before relying on this procedure.

## Restore

1. Stop DoneLog and retain the current `data` directory and `.env` as a rollback.
2. Verify the backup checksum and extract it into a staging directory.
3. Replace `data` with the staged directory. Keep the deployment's `.env`
   unless the backup intentionally restores configuration too.
4. Start DoneLog, check `/api/healthz`, sign in, and open an attachment.
5. Keep the rollback copy until the restored instance has been exercised.

Database and upload paths must stay together. Restoring only the database can
leave attachment rows pointing at missing files; restoring only uploads can
leave orphaned binaries.

## Reverse-proxy checklist

- Terminate HTTPS at the controlled proxy and forward to the container port.
- Set the real proxy IP/CIDR in `DONELOG_TRUSTED_PROXIES`.
- Overwrite `X-Forwarded-For` and `X-Forwarded-Proto` at the outermost proxy.
- Configure the exact deployed web origin in `DONELOG_CORS_ORIGINS` if it is
  separate from the API origin.
- Keep the native/local defaults in the allowlist.
- Verify reset responses do not reveal whether an account exists.
- Keep Telegram recovery enabled only with an understanding that Telegram
  chats are not end-to-end encrypted.

## Monitoring and recovery

Use container health, restart logs, and the two supplied deployment URLs as
separate checks. A healthy container does not prove that a reverse proxy or
public HTTPS route is serving the new bundle.

Sessions can be revoked by a password reset. Native clients preserve their
local outbox on a `401` and replay it after the next sign-in. Explicit sign-out
and Reset local data (Settings → Account & server, a danger-zone action behind a
confirmation that warns about unsynced changes) are destructive local operations
and are not recovery mechanisms.

Physical-phone reminder acceptance remains a release gate. Automated tests do
not replace checks for exact alarms, reboot recovery, notification permission,
doze behavior, an actual audible/visible notification, and fired-and-dismissed
reminders staying suppressed after the application restarts.
