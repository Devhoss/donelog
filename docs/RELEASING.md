# DoneLog release guide

## Release identity

`mobile/pubspec.yaml` owns the app version (`version: 1.1.0+16`): the part before
`+` is the display version and the part after it is the Android `versionCode`.
Gradle reads both through the Flutter plugin (`flutter.versionCode` and
`flutter.versionName`), so the build number must increase with every
distributed build:

```yaml
version: 1.1.0+17
```

Every distributed Android build must use a higher build number than the
previously installed build. A changed display version alone is not enough.
Never reuse a build number for different installable content.

Docker accepts the server version through `VERSION`. `COMMIT` identifies the
reviewed source revision and `BUILD_DATE` is a UTC timestamp. Do not release
values of `dev` or `unknown`.

## Prerequisites

- Node.js 24 and the committed npm lockfile.
- Go 1.27.3 or newer.
- Flutter with the Android toolchain (JDK 21, Android SDK platform 36).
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

cd ../mobile
flutter pub get
flutter analyze
flutter test
flutter build apk --release
```

The signed release APK is written to
`mobile/android/app/build/outputs/apk/release/app-release.apk`, and the app
bundle to `mobile/android/app/build/outputs/bundle/release/app-release.aab`.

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
VERSION=1.1.0 COMMIT=<reviewed-commit> BUILD_DATE=<utc-timestamp> \
  docker compose build --pull
docker run --rm --entrypoint /donelog donelog:latest version
```

The command must print the supplied version, commit, and build date. Image
inspection must show matching `org.opencontainers.image.version`,
`org.opencontainers.image.revision`, and `org.opencontainers.image.created`
labels.

## Android signing

The release key lives outside version control:

- keystore: `mobile/android/donelog-release.jks`
- credentials: `mobile/android/key.properties`

```properties
# mobile/android/key.properties (git-ignored)
storeFile=donelog-release.jks
storePassword=<store-password>
keyAlias=donelog
keyPassword=<key-password>
```

`storeFile` resolves relative to `mobile/android/`. `app/build.gradle.kts` reads
the file when it exists and wires the `release` signing config from it; when the
file is absent the release build is left unsigned rather than falling back to
the debug key. Confirm a signed artifact with:

```sh
apksigner verify --verbose --print-certs \
  mobile/android/app/build/outputs/apk/release/app-release.apk
```

The current release certificate SHA-256 is
`68:54:A9:04:AB:BF:86:D9:7F:60:AB:9E:D3:C4:CB:3B:B1:14:C6:88:C5:F5:2E:3C:4A:7A:77:E5:23:D6:70:4B`.

Record the certificate SHA-256 and APK SHA-256 in the artifact manifest. Do not
describe an unsigned artifact as a signed release.

Back up the keystore and passwords independently. Losing the key prevents
updates to an existing installation unless the application ID and signing
strategy are deliberately migrated. Changing signing keys is not an ordinary
update.

### Migrating from the retired Capacitor shell

The Flutter app replaces the Capacitor Android shell and is signed with a new
key, so Android cannot install it over an existing Capacitor install. The
one-time path is:

1. Open the Capacitor app and let the outbox finish syncing; unsynced local
   changes are lost by an uninstall.
2. Uninstall the Capacitor app (`com.donelog.app`) from the phone.
3. Install the signed Flutter APK and sign in.

Server data is untouched by the uninstall.

## Artifact manifest and provenance

Record at least:

- semantic version and Android build number;
- full source commit;
- build timestamp and toolchain versions (Flutter, JDK, Android SDK);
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
application ID/signing key, and receive an increasing build number.

Because `allowBackup=false`, adb backup cannot preserve the app's local data.
After installation, verify sign-in, offline task creation/replay, attachment
download, password-reset session revocation, and reminder delivery. Rollback of
installed Android content requires a new higher-build-number artifact;
downgrading in place is not a supported recovery plan.

## Release gates

Automated gates:

- web tests, TypeScript check, and production build;
- dependency audit and Chromium lifecycle browser tests;
- Go tests, vet, and build;
- `flutter analyze`, `flutter test`, and a release APK build;
- container build, version command, health check, and bundle freshness;
- published-source scan for private paths, addresses, deployment names, and
  realistic Telegram identifiers;
- artifact checksums; production certificate verification is a manual
  signed-release gate, while CI packages remain explicitly unsigned.

Device gates still requiring real hardware:

1. Fresh install and upgrade from the previous signed build.
2. Background, locked-screen, reboot, doze, and overdue reminder behavior.
3. Exact-alarm permission denial and recovery.
4. Notification tap/deep-link behavior and duplicate suppression.
5. Offline outbox replay after session revocation.
6. Attachment download with authenticated requests.
7. Reset local data without deleting server data.
8. Logout failure while the server session remains.

A release with missing hardware evidence must be labeled as such. Do not infer
device coverage from emulator, unit, structural, or browser tests.
