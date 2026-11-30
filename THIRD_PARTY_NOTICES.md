# Third-party notices

DoneLog ships self-hosted under the MIT license (see `LICENSE` and
`donelog-mit.txt`). Third-party components are used under their respective
licenses.

## Inventory scope and verification

- npm production tree: **22 distinct packages** (29 dependency occurrences), including five font packages.
- Android release runtime classpath: **55 external artifacts** (54 Apache-2.0, one MIT).
- Capacitor Android project modules: **6** (including two locally patched plugins and one CLI-generated compatibility module).
- Server binary linked Go modules: **11**.
- Total inventory rows: **94**.

`web/public/licenses/` is the source directory. Vite copies it into
`web/dist/licenses/`, and Capacitor copies those assets into the Android app.
Every filename below is relative to that license directory. Shared filenames
identify the same complete text for every mapped component.

License evidence was checked against installed npm metadata and complete
package license files, the integrity-matched official npm tarball for Synapse,
official version-specific Google Maven/Maven Central POMs (plus the tagged
Ionic filesystem source license), exact Go module-cache LICENSE files, and
the applied Capacitor patch records. Android versions are the resolved release
classpath versions, not merely requested versions. This inventory reports the
evidence reviewed; it is not legal clearance.

## npm packages

| Component | Version | License | Full text / notice |
| --- | --- | --- | --- |
| `@capacitor/android` | 8.6.0 | MIT | `capacitor-core-mit.txt` |
| `@capacitor/core` | 8.6.0 | MIT | `capacitor-core-mit.txt` |
| `@capacitor/filesystem` | 8.1.5 | MIT | `ionic-mit.txt` |
| `@capacitor/local-notifications` | 8.3.1 | MIT | `capacitor-plugins-mit.txt` |
| `@capacitor/preferences` | 8.0.1 | MIT | `capacitor-plugins-mit.txt` |
| `@capacitor/share` | 8.0.3 | MIT | `capacitor-share-mit.txt` |
| `@capacitor/synapse` | 1.0.4 | MIT text supplied; ISC declared (conflict) | `ionic-mit.txt` |
| `@fontsource/familjen-grotesk` — Familjen Grotesk | 5.3.0 | SIL OFL-1.1 | `familjen-grotesk.txt` |
| `@fontsource/ibm-plex-mono` — IBM Plex Mono | 5.3.0 | SIL OFL-1.1 | `ibm-plex-mono.txt` |
| `@fontsource/instrument-serif` — Instrument Serif | 5.3.0 | SIL OFL-1.1 | `instrument-serif.txt` |
| `@fontsource/inter` — Inter | 5.3.0 | SIL OFL-1.1 | `inter.txt` |
| `@fontsource/jetbrains-mono` — JetBrains Mono | 5.3.0 | SIL OFL-1.1 | `jetbrains-mono.txt` |
| `@tanstack/query-core` | 5.107.1 | MIT | `tanstack-mit.txt` |
| `@tanstack/react-query` | 5.107.1 | MIT | `tanstack-mit.txt` |
| `@types/react` | 19.3.0 | MIT | `types-react-mit.txt` |
| `chrono-node` | 2.10.3 | MIT | `chrono-node-mit.txt` |
| `csstype` | 3.2.3 | MIT | `csstype-mit.txt` |
| `dexie` | 4.4.7 | Apache-2.0 | `dexie-apache-2.0.txt`; `dexie-notice.txt` |
| `react` | 19.3.1 | MIT | `react-mit.txt` |
| `react-dom` | 19.3.1 | MIT | `react-mit.txt` |
| `scheduler` | 0.28.0 | MIT | `react-mit.txt` |
| `tslib` | 2.9.1 | 0BSD | `tslib-0bd.txt` |

### Synapse license evidence conflict

`@capacitor/synapse` 1.0.4 declares `ISC` in both installed `package.json` and
the official npm registry metadata. Its official tarball matches the registry
SHA-512 integrity and supplies a complete `LICENSE.md` stating MIT, Copyright
(c) 2025 Ionic. The supplied MIT text is bundled as `ionic-mit.txt`; the package
supplies no ISC license/copyright text. The controlling license could not be
independently resolved from the package evidence, so both declarations are
recorded rather than silently choosing one.

### Required Dexie NOTICE (verbatim)

```text
Dexie.js

Copyright (c) 2014-2017 David Fahlander

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

The same NOTICE is included separately as `dexie-notice.txt`.

## External Android runtime artifacts

Each row was verified against the official POM for that exact coordinate and
version. Guava `listenablefuture:1.0` inherits Apache-2.0 from the official
`com.google.guava:guava-parent:26.0-android` POM. The Ionic filesystem POM uses
a generic license name and link; its MIT text was verified at the official
`ionic-team/ion-android-filesystem` source tag `1.1.1`. The complete canonical
Apache-2.0 text, including its appendix, is in `apache-2.0.txt`.

| Component | Version | License | Full text / notice |
| --- | --- | --- | --- |
| `androidx.activity:activity:1.11.0` | 1.11.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.activity:activity-ktx:1.11.0` | 1.11.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.annotation:annotation:1.8.1` | 1.8.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.annotation:annotation-experimental:1.4.1` | 1.4.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.annotation:annotation-jvm:1.8.1` | 1.8.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.appcompat:appcompat:1.7.1` | 1.7.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.appcompat:appcompat-resources:1.7.1` | 1.7.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.arch.core:core-common:2.2.0` | 2.2.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.arch.core:core-runtime:2.2.0` | 2.2.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.collection:collection:1.4.2` | 1.4.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.collection:collection-jvm:1.4.2` | 1.4.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.concurrent:concurrent-futures:1.1.0` | 1.1.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.coordinatorlayout:coordinatorlayout:1.3.0` | 1.3.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.core:core:1.17.0` | 1.17.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.core:core-ktx:1.17.0` | 1.17.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.core:core-splashscreen:1.2.0` | 1.2.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.core:core-viewtree:1.0.0` | 1.0.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.cursoradapter:cursoradapter:1.0.0` | 1.0.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.customview:customview:1.0.0` | 1.0.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.drawerlayout:drawerlayout:1.0.0` | 1.0.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.emoji2:emoji2:1.3.0` | 1.3.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.emoji2:emoji2-views-helper:1.3.0` | 1.3.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.fragment:fragment:1.8.9` | 1.8.9 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.interpolator:interpolator:1.0.0` | 1.0.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.lifecycle:lifecycle-common:2.6.2` | 2.6.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.lifecycle:lifecycle-livedata:2.6.2` | 2.6.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.lifecycle:lifecycle-livedata-core:2.6.2` | 2.6.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.lifecycle:lifecycle-process:2.6.2` | 2.6.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.lifecycle:lifecycle-runtime:2.6.2` | 2.6.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.lifecycle:lifecycle-runtime-ktx:2.6.2` | 2.6.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.lifecycle:lifecycle-viewmodel:2.6.2` | 2.6.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.lifecycle:lifecycle-viewmodel-ktx:2.6.2` | 2.6.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.lifecycle:lifecycle-viewmodel-savedstate:2.6.2` | 2.6.2 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.loader:loader:1.0.0` | 1.0.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.profileinstaller:profileinstaller:1.4.0` | 1.4.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.resourceinspection:resourceinspection-annotation:1.0.1` | 1.0.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.savedstate:savedstate:1.2.1` | 1.2.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.savedstate:savedstate-ktx:1.2.1` | 1.2.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.startup:startup-runtime:1.1.1` | 1.1.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.tracing:tracing:1.2.0` | 1.2.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.vectordrawable:vectordrawable:1.1.0` | 1.1.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.vectordrawable:vectordrawable-animated:1.1.0` | 1.1.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.versionedparcelable:versionedparcelable:1.1.1` | 1.1.1 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.viewpager:viewpager:1.0.0` | 1.0.0 | Apache-2.0 | `apache-2.0.txt` |
| `androidx.webkit:webkit:1.14.0` | 1.14.0 | Apache-2.0 | `apache-2.0.txt` |
| `com.google.guava:listenablefuture:1.0` | 1.0 | Apache-2.0 | `apache-2.0.txt` |
| `io.ionic.libs:ionfilesystem-android:1.1.1` | 1.1.1 | MIT | `ionic-mit.txt` |
| `org.apache.cordova:framework:14.0.1` | 14.0.1 | Apache-2.0 | `apache-2.0.txt` |
| `org.jetbrains:annotations:23.0.0` | 23.0.0 | Apache-2.0 | `apache-2.0.txt` |
| `org.jetbrains.kotlin:kotlin-stdlib:2.2.20` | 2.2.20 | Apache-2.0 | `apache-2.0.txt` |
| `org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2` | 1.10.2 | Apache-2.0 | `apache-2.0.txt` |
| `org.jetbrains.kotlinx:kotlinx-coroutines-bom:1.10.2` | 1.10.2 | Apache-2.0 | `apache-2.0.txt` |
| `org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2` | 1.10.2 | Apache-2.0 | `apache-2.0.txt` |
| `org.jetbrains.kotlinx:kotlinx-coroutines-core-jvm:1.10.2` | 1.10.2 | Apache-2.0 | `apache-2.0.txt` |
| `org.jspecify:jspecify:1.0.0` | 1.0.0 | Apache-2.0 | `apache-2.0.txt` |

## Capacitor Android project modules

The compatibility module is generated by Capacitor CLI 8.6.0. Plugin versions
below are their installed npm package versions, not Android `versionName`
placeholders.

| Component | Version | License | Full text / notice |
| --- | --- | --- | --- |
| `:capacitor-android` | 8.6.0 | MIT | `capacitor-core-mit.txt` |
| `:capacitor-cordova-android-plugins` — CLI-generated compatibility module | 8.6.0 | MIT | `capacitor-core-mit.txt` |
| `:capacitor-filesystem` | 8.1.5 | MIT | `ionic-mit.txt` |
| `:capacitor-local-notifications` — locally patched | 8.3.1 | MIT | `capacitor-plugins-mit.txt` |
| `:capacitor-preferences` — locally patched | 8.0.1 | MIT | `capacitor-plugins-mit.txt` |
| `:capacitor-share` | 8.0.3 | MIT | `capacitor-share-mit.txt` |

### Patched Capacitor component attribution

DoneLog modifies Capacitor Local Notifications 8.3.1 and Preferences 8.0.1.
The applied patch records are:

- `web/patches/@capacitor+local-notifications+8.3.1.patch` — notification delivery receipts, alarm reconciliation, and persistence-failure handling.
- `web/patches/@capacitor+preferences+8.0.1.patch` — synchronous preference set/remove operations.

These modifications are part of DoneLog and are not represented as upstream
Ionic releases. The upstream copyright and MIT notices are retained in
`capacitor-plugins-mit.txt`.

## Go modules linked into the server binary

| Component | Version | License | Full text / notice |
| --- | --- | --- | --- |
| `github.com/dustin/go-humanize` | v1.1.0 | MIT | `go-humanize-mit.txt` |
| `github.com/mattn/go-isatty` | v0.0.24 | MIT | `go-isatty-mit.txt` |
| `github.com/ncruces/go-strftime` | v1.1.0 | MIT | `go-strftime-mit.txt` |
| `github.com/remyoudompheng/bigfft` | v0.0.0-20230129092748-24d4a6f8daec | BSD-3-Clause | `go-bigfft-bsd.txt` |
| `golang.org/x/crypto` | v0.58.0 | BSD-3-Clause | `go-x-bsd.txt` |
| `golang.org/x/sys` | v0.49.0 | BSD-3-Clause | `go-x-bsd.txt` |
| `golang.org/x/term` | v0.47.0 | BSD-3-Clause | `go-x-bsd.txt` |
| `modernc.org/libc` | v1.80.1 | BSD-3-Clause | `go-modernc-libc-bsd.txt` |
| `modernc.org/mathutil` | v1.7.1 | BSD-3-Clause | `go-modernc-mathutil-bsd.txt`; `go-modernc-mersenne-bsd.txt` |
| `modernc.org/memory` | v1.12.1 | BSD-3-Clause | `go-modernc-memory-bsd.txt` |
| `modernc.org/sqlite` | v1.62.0 | BSD-3-Clause | `go-modernc-sqlite-bsd.txt` |

`modernc.org/mathutil` also includes the separately copyrighted `mersenne`
package; its complete BSD-3-Clause text is included alongside the mathutil
text in the table.
