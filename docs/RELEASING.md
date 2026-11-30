# DoneLog release guide

## Release identity

`web/package.json` owns the semantic display version. The Android build reads
that file directly, and Docker accepts the same value through `VERSION`.
`COMMIT` identifies the reviewed source revision and `BUILD_DATE` is a UTC
timestamp. Do not release values of `dev` or `unknown`.

Android also needs a monotonically increasing integer `versionCode`. The
checked-in `web/android/gradle.properties` value is `15` for the current
`1.0.3` production-signed build, succeeding the code `14`, code `13`, and code
`12` production builds. It includes account-timezone handling across quick-add,
recurrence, review, and export; durable identity-scoped sync; quick-add reminder
clock synchronization; durable reminder delivery and OS alarm reconciliation;
authenticated attachments; attachment share-cancellation reporting; generation
fencing for timed-out native attachment-cache work; unique per-download cache
paths; and identity-scoped pruning that preserves files used by concurrent
share sheets, pending writes, and active shares.
Increase it for every release:

```sh
./gradlew assembleRelease -PdonelogVersionCode=15
```

Every distributed Android build must use a higher `versionCode` than the
previously installed build. A changed `versionName` alone is not enough. Never
reuse a version code for different installable content.

## Prerequisites

- Node.js 24 and the committed npm lockfile.
- Go 1.27.3 or newer.
- JDK 21 and the checked-in Gradle wrapper.
- Android SDK platform 36 and build tools installed locally or by CI.
- Docker only on the deployment host.
- An offline backup before updating a populated server.

Do not install or use production signing keys on a shared build host. Keep the
keystore, passwords, and recovery material separate and access-controlled.

## Verification and build

Run from the repository root:

```sh
cd web
npm ci
npm test
npm run typecheck
npm run build
npx cap sync android
cd android
./gradlew testDebugUnitTest lintDebug assembleDebug
./gradlew assembleRelease
```

`npm ci` runs the checked-in `patch-package` patches for Capacitor local
notifications and Preferences. Android builds require the native delivery-receipt
failure guards and synchronous Preferences persistence used by reminder state;
do not use `--ignore-scripts` for the device build. The server-only Docker web
build may ignore scripts because it does not compile the Android plugins. If a
reminder receipt cannot be committed durably, Android suppresses JavaScript
delivery and notification publication. Receipt deletion rejects on failure so
JavaScript retains the acknowledgement for an idempotent retry. Legacy native
notifications without reminder receipt metadata retain their existing behavior.

The unsigned release APK is written under
`web/android/app/build/outputs/apk/release/`. Without signing configuration it
is for verification only and must not be distributed as a trusted update.
A clean checkout includes `server/internal/api/web-dist/index.html` as a
fallback so Go tests, vet, build, and the E2E API launcher can compile before a
web build; the production Docker build replaces it with the generated PWA.

Verify the server independently from `server/`:

```sh
go test ./...
go vet ./...
go build ./...
```

A full container build belongs on the homelab Docker host:

```sh
VERSION=1.0.3 COMMIT=<reviewed-commit> BUILD_DATE=<utc-timestamp> \
  docker compose build --pull
docker run --rm --entrypoint /donelog donelog:latest version
```

The command must print the supplied version, commit, and build date. Image
inspection must show matching `org.opencontainers.image.version`,
`org.opencontainers.image.revision`, and `org.opencontainers.image.created`
labels.

## Android signing

Signing is optional at configuration time so unsigned verification remains
possible. For production, keep the properties file and keystore outside the
repository and point Gradle at the properties file:

```properties
# /secure/path/donelog-signing/keystore.properties
storeFile=donelog-production.keystore
storePassword=<store-password>
keyAlias=<key-alias>
keyPassword=<key-password>
```

```sh
export DONELOG_KEYSTORE_PROPERTIES=/secure/path/donelog-signing/keystore.properties
./gradlew assembleRelease -PdonelogVersionCode=15
apksigner verify --verbose --print-certs app/build/outputs/apk/release/app-release.apk
```

`-PdonelogKeystoreProperties=/path/to/keystore.properties` is equivalent. An
explicitly configured path must exist, all four properties must be non-empty,
and the referenced keystore must exist; otherwise Gradle fails rather than
silently producing an unsigned release. `storeFile` resolves relative to the
properties file. The ignored local fallback remains `web/android/keystore.properties`,
where `storeFile` resolves relative to `web/android/`.

Build and verify the signed APK, then record its certificate SHA-256 and APK
SHA-256 in the artifact manifest. Do not describe an unsigned artifact as a
signed release.

For an unsigned/signed comparison from the same source and version code, build
both and compare `aapt dump badging` output for package name, version code,
version name, SDK levels, and native requirements. Their SHA-256 values and
signatures are expected to differ. Do not describe an unsigned artifact as a
signed release.

Back up the keystore and passwords independently. Losing the key prevents
updates to an existing installation unless the application ID and signing
strategy are deliberately migrated. Changing signing keys is not an ordinary
update.

## Artifact manifest and provenance

Record at least:

- semantic version and Android version code;
- full source commit;
- build timestamp and toolchain versions;
- SHA-256 of the APK, AAB if produced, and container image digest;
- signing certificate SHA-256 for the signed Android artifact;
- executed test/build commands and physical-device gate result;
- deployment target and rollback backup identifier.

Use immutable image digests for rollback. Do not rely on `latest` to identify a
known-good release. CI artifacts and logs provide build evidence; they do not
prove that a physical phone passed reminder acceptance.

## Delivery and rollback

### Container/PWA

Follow [operations](OPERATIONS.md#start-and-update) on the homelab host. Keep
`.env` and `data` intact, recreate only the application container, and verify
both health and the served hashed web assets. Roll back by rebuilding the
previous reviewed commit and recreating the container with the same data
volume. Apply only schema-compatible rollbacks.

### Android

There is currently no in-app updater or automatic forced-upgrade mechanism.
Distribute the verified signed APK through a trusted operator-controlled
channel. Recipients must allow installation from that channel, keep the same
application ID/signing key, and receive an increasing version code.

Moving from the debug-signed acceptance build to the production key is a
signature migration, not an ordinary update. Because `allowBackup=false`, adb
backup cannot preserve the app's local data. On a debuggable existing install,
archive the app data with `run-as`, install a temporary debuggable APK signed
with the production key, restore the archive, and then install the final
non-debuggable APK with a higher version code. Verify sign-in, restored offline
state, recreated alarms, attachments, native server switching, password-reset
session revocation, and the reminder gate before distributing the final APK.

After installation, verify sign-in, offline task creation/replay, attachment
download/share, native server switching, password-reset session revocation,
and the reminder gate. Rollback of installed Android content requires a new
higher-version-code artifact; downgrading in place is not a supported recovery
plan.

## Release gates

Automated gates:

- web tests, TypeScript check, and production build;
- dependency audit and Chromium lifecycle browser tests;
- Go tests, vet, and build;
- Android unit tests, lint, debug assembly, and release assembly;
- container build, version command, health check, and bundle freshness;
- published-source scan for private paths, addresses, deployment names, and
  realistic Telegram identifiers;
- artifact checksums; production certificate verification is a manual
  signed-release gate, while CI packages remain explicitly unsigned;

Device gates still requiring real hardware:

1. Fresh install and upgrade from the previous signed build.
2. Background, locked-screen, reboot, doze, and overdue reminder behavior.
3. Exact-alarm permission denial and recovery.
4. Notification tap/deep-link behavior and duplicate suppression.
5. Offline outbox replay after session revocation and server switching.
6. Attachment download/share with authenticated native requests.
7. Reset local data without deleting server data.
8. Logout failure while the server session or reminder cancellation remains.

A release with missing hardware evidence must be labeled as such. Do not infer
device coverage from emulator, unit, structural, or browser tests.
