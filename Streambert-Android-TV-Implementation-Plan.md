# Streambert for Android TV and Google TV

**Technical implementation plan and engineering handoff** • Revision 1.0 • 20 December 2026

| Decision | Direction |
| --- | --- |
| Product | One installable, remote-controlled application for televisions and streaming devices running Android TV OS, including Google TV. |
| Source baseline | Streambert Desktop 2.7.0, `feat/frontend-improvement`, commit `ba209b03d701875b8ef9e34a3d7f9fa1018a4ebb`. |
| Design | Keep the current React screens, visual identity, information hierarchy and interactions. Make navigation, legibility and playback work from the sofa. |
| Implementation | Bundle the existing Vite frontend locally in an Android app. Use Kotlin for Android services, Media3 for supported playback and downloads, and Room for durable state. |
| Distribution | Start with a signed APK on a physical TV. Produce a signed Android App Bundle (AAB) for Google Play testing and publication if the owner chooses that channel. |
| Status | Source and documentation review. No Android implementation, device certification or store approval is implied. All new paths, interfaces and budgets below are proposed. |

**The first engineering decision depends on a real television.** Prove that the current Home screen runs smoothly, that a viewer can reach a title with the remote, and that a real, authorized source can play, seek, resume and return to the same card. Do this before converting the remaining desktop services. The source catalog and the memory cost of the WebView are the two largest uncertainties.

## Contents

1. [Scope and installation](#1-scope-and-installation)
2. [Instructions for a fresh implementation session](#2-instructions-for-a-fresh-implementation-session)
3. [Desktop findings](#3-desktop-findings)
4. [Architecture and build](#4-architecture-and-build)
5. [WebView and native communication](#5-webview-and-native-communication)
6. [Visual design and remote control](#6-visual-design-and-remote-control)
7. [Feature acceptance matrix](#7-feature-acceptance-matrix)
8. [Sources and network services](#8-sources-and-network-services)
9. [Playback and subtitles](#9-playback-and-subtitles)
10. [Persistent state and migration](#10-persistent-state-and-migration)
11. [Cache and memory budgets](#11-cache-and-memory-budgets)
12. [Downloads and local media](#12-downloads-and-local-media)
13. [Delivery sequence](#13-delivery-sequence)
14. [Testing and release criteria](#14-testing-and-release-criteria)
15. [Signing and distribution](#15-signing-and-distribution)
16. [First implementation brief](#16-first-implementation-brief)
17. [Desktop bridge inventory](#17-desktop-bridge-inventory)
18. [Official references](#18-official-references)

## 1. Scope and installation

The viewer should be able to turn on the TV, launch Streambert from the TV app row, complete setup, browse, watch, manage the library and return later with progress intact. Normal use must work without a running PC, a development server, a mouse or a gamepad. A phone may simplify credential entry. The base design requires no Streambert-operated server.

Android TV and Google TV share the Android TV OS application platform. A single TV application ID, codebase and release line cover both experiences. Qualify each device by its **actual OS and capabilities**. A TV brand, the appearance of its launcher or a Google Play logo alone cannot establish compatibility. Exclude phone-only Android, non-TV Android forks and other television operating systems from this project.

### What the owner installs

| Route | What the team produces | What the viewer does |
| --- | --- | --- |
| Personal installation | A complete release APK signed with a retained key. Prefer one universal APK for the owner's devices when size permits. | Install through an allowed local installer or an authorized ADB session. Open Streambert from the TV launcher. Install subsequent compatible signed releases over the existing app. |
| Google Play testing | A signed AAB uploaded to an eligible test track; configure TV availability and tester access. | Use the enrolled Google account on a compatible TV. Open the testing listing and install the version delivered by Play. |
| Public Google Play | An approved TV listing and signed AAB, with Play App Signing and an update policy. | Find the app in the TV store where available. Google Play selects device-specific APKs and handles updates. |

An AAB is a publishing artifact. A standalone APK is the simplest first deliverable for the owner's TV. Play Store availability does not automatically list a new application or enable installation from external sources. Device management, firmware, region, Google verification requirements and installer settings can restrict installation. Respect those restrictions. [Create a TV app](https://developer.android.com/training/tv/start/start) · [TV distribution](https://developer.android.com/training/tv/publishing/distribute)

**Before selecting a support floor**, record the target TV model, Android API level, OS build, installed WebView provider/version, available internal storage, low-RAM flag, supported ABIs, display metrics, remote keys and media decoders. Verify the TV has the required WebView features. If the model is unknown, start with the test matrix in section 14 and keep its compatibility status open.

### Acceptance policy

Every existing feature gets a recorded outcome: **equivalent**, **adapted**, **blocked**, or **unverified**. An equivalent feature passes the same user journey. An adaptation preserves the outcome with a TV-specific interaction and requires owner acceptance. A blocked feature names the dependency preventing delivery. Unverified means evidence is missing. A necessary feature in either of the last two states blocks a full-parity claim. A pilot can ship privately with its gaps listed.

## 2. Instructions for a fresh implementation session

The owner will provide a separate copy of the project. Work exclusively inside that copy. The original desktop checkout, its Git history, installed profile, credentials, screenshots, downloads and media files must remain untouched.

1. Confirm the canonical working directory with the owner-provided TV workspace. Inspect Git's top-level directory, Git directory, common directory, remotes and linked worktrees if present. A copied `.git` file can still refer to the original repository. Check symlinks and generated-output destinations too. Stop writes if any target resolves back to the desktop project or its shared Git metadata.
2. Keep automatic publishing disabled. Review inherited CI workflows, release credentials, package identifiers, push destinations and update URLs before enabling any workflow. Never push the TV work to the original remote. Do not create a repository, remove `.git`, publish, or change signing ownership without explicit authorization.
3. Establish the baseline using `package.json`, `package-lock.json`, `src/main.jsx`, `src/App.jsx`, `preload.js`, `index.js`, `src/ipc/` and `test/`. Compare with the commit above if history is available. If the copy differs, record the differences and refresh the inventories before applying assumptions from this plan.
4. Use a new build directory, an isolated Android application ID and synthetic test data. Exclude copied `node_modules/`, `dist/`, private backups, release material, editor state and previous local profiles from all Android inputs. Reinstall from locked dependencies in an isolated build environment. Never point development builds at a real user's media directory.
5. In the copy, capture reference views and expected actions for Home, Discover, filters, Search, movie, series, seasons, cast, Library, Downloads, live TV and Settings. Use deterministic, authorized fixtures. Existing `test/visual/` is a starting point. Assume no access to prior chats, untracked scripts, temporary screenshots or API keys.
6. Create a feature ledger, a provider compatibility matrix and a device test log. Record baseline and candidate builds, test input, expected and observed behavior, evidence, responsible owner and next action. Preserve failing examples as regression tests. Keep this ledger through release.

Use the original layout within the copy where possible. In particular, `src/pages/TVPage.jsx` is the **series details page**. Its name does not indicate Android TV platform support.

## 3. Desktop findings

The reviewed lockfile resolves React 18.3.1, Vite 7.3.7, Electron 45.2.1 and hls.js 1.5.17. The current packages and root scripts target desktop. The repository contains no tracked Android Gradle project or Android manifest at the baseline. A Vite build can supply the TV interface; Electron and its main-process services require Android equivalents.

| Evidence in the copy | What it changes about the port |
| --- | --- |
| `src/main.jsx`, `src/App.jsx`, `src/pages/`, `src/components/` | Reuse the React tree, lazy pages and navigation. Keep Discover state alive during title visits; persist a small restore record for process death. |
| `index.js`, `preload.js`, `popout-preload.js`, `src/ipc/` | Desktop owns windows, session partitions, requests, secrets, files, background jobs and players. The preload object exposes **136 members**. There are **34** JavaScript files in `src/ipc/`. |
| `src/pages/MoviePage.jsx`, `src/pages/TVPage.jsx`, `src/components/LiveTvPlayer.jsx`, `src/components/TrailerModal.jsx` | These pages use Electron guests, frame access and player events. Extract a shared player boundary before changing individual providers. |
| `src/utils/playerSources.mjs` | 25 declared entries including one disabled entry; 10 are marked asynchronous, 11 declare frame-based progress and 3 declare progress events. The sets overlap. Each entry needs separate playback evidence. |
| `src/utils/api.js`, `mdblist.js`, `imdbClient.js`, `useHomeRows.js` | Data requests mix renderer fetches with Electron calls. Keep sorting, normalization, filters, pagination and provider identity. Move credential-bearing transport behind the Android boundary. |
| `src/utils/storage.js`, `watchStore.js`, `watchEvents.mjs`, `src/ipc/userState.js` | The renderer reads synchronously from localStorage. Electron mirrors selected values to an atomic file. Android needs an explicit startup and persistence contract. |
| `src/ipc/downloads.js`, `downloader.js`, `player.js` | The current code has a built-in Node downloader, optional FFmpeg remuxing and desktop player integration. The README alone is insufficient for deciding which binaries are required. |
| `src/utils/gamepadSpatialNav.js`, `useGamepadNav.js`, `gamepadPlayerState.js` | Geometry-based navigation exists. Playback hands gamepad input to the guest. TV remotes must work from first launch even when gamepad support is off. |

Static scan: **278** occurrences of `window.electron` in **36** tracked JS/JSX/MJS files under `src/` outside `src/ipc/`, with 39 each in the movie and series pages. The scan includes textual mentions. Use it to estimate migration scope; measure actual call sites separately. The baseline contains 54 tracked `test/*.test.mjs` files. Existing desktop tests give the TV team behavioral examples; Android needs additional instrumentation and device evidence.

## 4. Architecture and build

### Runtime ownership

```text
TV launcher → MainActivity
                ├─ Android System WebView: packaged React, CSS, fonts, local assets
                │       ↕ versioned messages from the trusted main frame only
                ├─ Kotlin application services: settings, library, network, providers
                │       ├─ Room + private files + Android Keystore
                │       └─ Download coordinator + Media3 offline storage
                └─ PlayerActivity: Media3 ExoPlayer + SurfaceView + TV controls
                        → durable checkpoint → previous React route and focus

Optional approved web players: separate unprivileged viewer, no application bridge.
```

Use a small Android host with direct control over WebView, input, lifecycle, files and playback. A generic wrapper can display built HTML but supplies none of the Electron guest, Node or IPC behavior listed above. Keeping the native boundary narrow lets the existing React team own the catalog and settings without translating those screens to another UI framework. Kotlin work is substantial in playback, persistence and transfers.

**Playback presentation decision.** Start with a dedicated `PlayerActivity` for full-screen playback. Match the current player controls, typography, colors and action order. A viewer can then use Android's video surface and one focus owner. Desktop also supports an inline player on the details page. Treat inline playback as a separate parity requirement: prototype a native player panel alongside the WebView with explicit layout and focus ownership, reuse the same session, and test resize, subtitles and fullscreen transitions. If it cannot meet the device budget, obtain owner approval for full-screen-only playback before calling this area complete.

### Suggested additions inside the TV copy

```text
tv/index.html                   Local TV entry and TV-specific CSP
tv/main.jsx                     Bootstrap and mount existing App
vite.tv.config.mjs              Reproducible TV bundle, isolated output
src/platform/                   Capability types, contracts, test doubles
src/platform/android/           Typed JS client and lifecycle events
src/styles/tv.css               Scoped layout, focus and distance adjustments
android/                        Gradle wrapper, version catalog, settings
android/app/                    Manifest, TV launcher, activity and resources
android/app/src/main/java/.../  bridge/, data/, playback/, downloads/, providers/
test/tv/                        UI, contract and parity fixtures
android/app/src/androidTest/    Remote, lifecycle, persistence and playback tests
docs/tv/                        Device results, provider matrix, decisions, release notes
```

Keep a single Android app module initially. Use the same Media3 version across ExoPlayer, HLS, UI, session and any additional protocol modules. Pin compatible stable Android Gradle Plugin, Gradle wrapper, JDK, Kotlin, AndroidX WebKit, Room, Media3 and WorkManager versions after a clean CI build. Record them in the version catalog and build instructions. Use a supported Node LTS satisfying Vite and the lockfile. Keep node-based tools on the build host.

### Build contract

1. Add a TV-specific Vite entry and `build:tv` command. Keep React, `base: "./"` and code splitting. Scope TV styles under a root TV attribute and load them after existing styles. Audit absolute asset paths such as `/logo.svg`, lazy imports, worker URLs, `import.meta.env` and `index.html` CSP. Resolve assets under the packaged base. Choose a JS/CSS target from the oldest tested WebView; provide fallbacks for `color-mix()`, `:has()` and unsupported APIs.
2. Emit to an isolated path such as `build/tv-web/`. A Gradle task with declared inputs and outputs must produce and sync only the approved files into a generated Android assets directory under `www/`. Wire it to each variant's asset merge. Fail if `index.html`, a referenced chunk, font, icon or hash is missing. Never copy the repository root or the shared desktop `dist/` tree.
3. Make one clean-checkout CI command build the APK. A developer with prebuilt assets must still get a stale-asset check. Scan the final archive for missing chunks, source maps, unexpected `.node` or `.so` files, desktop installers, test data, environment files, secrets and unapproved remote script URLs. Disable WebView debugging and verbose logs in release.
4. Proposed pilot: `minSdk 26` if all pinned libraries and the test fleet permit it. Validate the oldest supported firmware and WebView separately. The TV quality checklist specifies `minSdk` at most 31 for broad compatibility. Aim for `compileSdk` and `targetSdk` 36 or a newer stable level verified at build time, with `compileSdk >= targetSdk`. Recheck the **Android TV** target table in Play Console before each release. Document any higher minimum and the devices it would exclude.
5. Declare `android.software.leanback` required for this TV-only build and `android.hardware.touchscreen` optional. Declare the required WebView feature and handle a missing, disabled or outdated provider. Audit the merged manifest for accidental phone hardware requirements. Use an exported, opaque, landscape launcher activity with `MAIN` and `LEANBACK_LAUNCHER`; keep internal screens private. Include localized 320 × 180 banners with app name and launcher icons meeting the TV size requirements, including at least 160 × 160 at xhdpi. Test the installed launcher tile.

## 5. WebView and native communication

### Boot order is a correctness requirement

`src/utils/storage.js` determines Electron availability at module evaluation, and `src/i18n.js` reads preferences during import. `App.jsx` also reads saved items, watch events, progress and layout inside state initializers. Installing a bridge in a late React effect would permit an empty first render to overwrite real state.

1. Show a lightweight native launch surface. Check the WebView package and `WebViewFeature.WEB_MESSAGE_LISTENER`. Complete local database migrations on a worker thread. Start the shell independently of online metadata availability.
2. Serve local files through AndroidX `WebViewAssetLoader`, for example `https://appassets.androidplatform.net/assets/www/index.html`. Register the message listener **before** navigation. Handle unmatched local paths as errors; prevent fallback to the network for that origin.
3. The TV entry must import only a minimal bootstrap client initially. Negotiate protocol and capabilities, load a bounded preference and navigation snapshot, and initialize the state adapter. **Then dynamically import** localization and the React application. Page large collections. Mark the snapshot ready before enabling writes. Timeouts lead to a native recovery screen with retry and diagnostics. Never initialize an empty library after a failed read.
4. Migrate Electron callers to a shared `platform` interface by feature. A temporary adapter may map known calls in the copy. Every unsupported method must return a typed failure or a disabled capability. Audit direct calls, optional chains, module-level flags, guest elements and event cleanup. CI rejects newly introduced desktop references in the TV dependency graph.

### Contract example

The following messages define the intended boundary. Identifiers refer to an authorized content selection. The native player resolves its own approved transport.

```json
{
  "v": 1,
  "requestId": "r-104",
  "method": "playback.open",
  "params": {
    "mediaKey": "tv_45_s1e3",
    "sourceId": "fixture-hls",
    "selectionId": "sel-82",
    "returnFocus": "series:45:season:1:episode:3"
  }
}
```

```json
{"v":1,"requestId":"r-104","ok":true,"result":{"sessionId":"p-8"}}
```

```json
{"v":1,"event":"playback.checkpoint","sessionId":"p-8","seq":19,"mediaKey":"tv_45_s1e3","positionMs":842000,"durationMs":2400000}
```

| Contract group | Minimum behavior |
| --- | --- |
| `app.bootstrap`, `app.capabilities`, `app.back` | Negotiate versions, surface recovery actions, dispatch Back to exactly one owner. |
| `catalog.query`, `sources.list`, `sources.resolve` | Accept validated provider operations, IDs and filters. Return typed pages, cursors and short-lived selection handles. |
| `library.read`, `library.apply`, `settings.update` | Paged reads, revisions, stable mutation IDs, conflict detection and acknowledgment after a durable write. |
| `playback.open`, `playback.snapshot`, `playback.closed` | Bind one session to one media key, hand focus to native, restore from persisted truth. |
| `tracks.*`, `downloads.*`, `iptv.*`, `files.*` | Enumerated verbs, typed identifiers, explicit permission boundaries, cancellable tasks, bounded page sizes. |
| `credentials.configure`, `credentials.status`, `backup.*`, `cache.*` | Native entry for secrets, status-only replies, explicit confirmation of destructive operations and scoped reset. |

Version message schemas in the repository. Allow explicit method names only. Validate origin, main frame, schema, size, range, current session and authorization at the native receiver. Start at 64 KiB per JSON message and page larger responses; transfer artwork and video through dedicated resources. Use opaque handles for files and streams. Reject unknown versions. Serialize mutations, deduplicate retries, and give every subscription a disposer. Make cancellation and late delivery safe after unmount, reconnect or renderer replacement.

Distinguish `ACCEPTED` from playback readiness or transfer completion. Include request ID, error code, retryability and a safe user action on failure. Cover offline, unauthorized, expired selection, restricted, unavailable, unsupported, quota, insufficient space, revoked permission, timeout and cancellation. A command timeout requires reconciliation by ID before retrying a write.

### Trust boundary

- Use `WebViewCompat.addWebMessageListener` with the exact local HTTPS origin, check `isMainFrame` and `sourceOrigin`, and register before loading the page. If unsupported, present a clear compatibility/update path. Never fall back to a globally exposed JavaScript interface.
- Enable JavaScript only where necessary. Disable file and content access in the trusted view, mixed content, unsolicited windows, arbitrary navigation, file choosers and unrequested permissions. Fail closed on TLS errors. Keep Safe Browsing where available. Block unknown schemes, explicit external intents and navigation away from the packaged origin.
- Replace the desktop `file:` CSP with a TV policy restricted to local scripts and approved resource origins. Use no remote executable code in the trusted shell. Render metadata and subtitles as text. Validate every redirect and every playlist child request. No arbitrary HTTP relay, command execution, filesystem path access or raw secret getter.
- A permitted embedded experience gets its own unprivileged viewer with a separate policy, no bridge, no inherited auth headers and no app asset loader. Two WebViews can share cookies and storage. Where isolation is required, verify separate profiles or process-specific data directories before use. If isolation fails, block the integration. Restore the shell after closing the guest.

## 6. Visual design and remote control

### Preserve recognizable Streambert screens

Keep `src/styles/global.css`, `cards.css`, `detail.css`, `discover.css`, `sidebar.css`, `iptv.css`, the locally bundled Bebas Neue and DM Sans fonts, logos, theme presets and icon components. The current default background is `#0a0a0a` and accent is `#e50914`. Preserve user accent overrides. Keep React in charge of Home, Discover, Search, details, cast, Library, Downloads, IPTV and Settings. Recreate native playback controls from the same visual specifications.

Measure the actual WebView CSS viewport, display density, insets and Android font scale. Use responsive layout tokens and measured shelf capacity. A 4K panel can expose a smaller UI rendering surface. Avoid a fixed 4K canvas and full-page zoom tricks. Start with a configurable 5% safe margin for important controls and text, accounting for any existing inset. Let backdrop artwork extend to the edge. Validate at 720p, 1080p and 4K output, including a physical check at roughly three metres.

Prototype 16–18 logical pixels for secondary text, 18–22 for actions and a 3–4 pixel focus outline at a 1280 × 720 reference viewport. Calibrate against actual density, font scale and distance. Reduce columns before shrinking labels. The two-line title, reason and cast treatment must stay aligned. Preserve rank gutters, progress bars, watched badges, save controls, unobstructed poster menus and blank-rating behavior. The Network wordmark remains transparent; production marks retain the current subdued treatment.

### Remote input contract

| Context | Expected behavior |
| --- | --- |
| Home and listing pages | Left/right moves through items. Up/down moves between logical rows, preserving the nearest column. A deliberate move from the left edge reaches the sidebar. Returning restores the prior tile. |
| Card and row actions | OK opens a title. Expose a focusable actions entry for Save, Watched, Hide, Remove and episode actions. Long-press may be an additional shortcut. `View all` is reachable in the heading. Pause hero rotation while a user interacts. |
| Filters, search, settings | Use native IME text entry or accessible HTML controls. Route editing keys to the field. Back closes the IME first, then the active panel. Support lists, sliders, calendars, toggles, reorder and confirmation entirely by remote. |
| Player | Center toggles play/pause on the playback surface. Left rewinds and right advances for seekable media. Holding scrubs. Media buttons work. In a menu, OK activates the focused control. Hide seek for non-seekable live content. |
| Back | Dismiss the innermost UI, close player controls, leave the player, restore the prior route, then return to the TV launcher from the root. Never trap Back or intercept Home. |
| Accessibility | Visible focus independent of color, readable labels, role/state announcements, TalkBack, reduced motion, system subtitle preferences, high contrast, long translated strings and pointer compatibility. |

Use one input dispatcher per active surface. Normalize directional keys, Center, Enter and Back; suppress duplicate synthetic clicks and held-OK activation. Use AndroidX Back handling with bounded fallback when the renderer stops responding. Give active dialogs an exclusive focus scope and restore focus to their invoker. Keep real DOM focus and the visible focus indicator synchronized. Do not let the existing gamepad loop and DOM key handlers move focus twice.

Use stable focus IDs derived from route, row ID, media type, content ID and action. Store the selected season, scroll position and filter snapshot before leaving a page. If a virtualized card has unmounted, scroll it into the mounted window first. If it disappeared after a refresh, focus its nearest surviving neighbor, then the heading, then the sidebar. A hidden Discover page cannot receive keys or leave a portal floating above a movie.

## 7. Feature acceptance matrix

All rows start **unverified on Android TV**. The last column is a minimum acceptance example. Add the desktop flow, expected TV outcome, device/build and test result to the ledger for every feature before release.

| Feature | Implementation direction | Demonstration required |
| --- | --- | --- |
| First launch and credentials | Preserve `SetupScreen.jsx` flow and localized status. Use a secure native input surface for the long TMDB read token. Support a compatible TV remote keyboard and test a practical paste path. | Complete setup without a PC; distinguish invalid token from network outage. Restart without re-entering credentials. |
| Home and personal rows | Reuse `HomePage`, `HomeRow`, hero, shelf, carousel, ranking, custom lists, layout order and recommendations. | Switch grid/carousel, change a row order, recover from a failed feed, open a recommendation, then return to the original tile. |
| Full lists | Keep `rowCategory.mjs` mappings for Trending movies/series, Recommended, Top Rated, genre/Korean rows, MDBList and IMDb. Preserve the current Continue Watching and Top 10 exceptions. | `View all` opens the correct source, type, title and filters; additional pages deduplicate correctly; changing filters cannot reinsert stale preview items. |
| Discover, search and people | Reuse `discoveryModel.mjs`, `discoveryFlow.mjs`, `DiscoverPage`, `SearchModal`, `PersonPage`, metadata ranking and paging. | Change filters, open cast, return, clear a pending search and start another. No stale results, phantom selection or stuck loading state. |
| Movie and series details | Keep ratings, age checks, network and company navigation, trailers, collections, cast, similar titles, seasons, specials, play and download actions. | Missing scores stay absent; real zero remains valid. A two-season show plus three specials displays the counts separately. Resume selects the correct episode. |
| Anime and localized content | Reuse AniList logic, episode groups, mapping, alternate titles, dub/sub selection, intro skip, source fallback preferences and language settings. | Test a split season, an alternate order, Arabic text and a missing episode. Never silently play a different episode. |
| Library and watch state | Keep saved order, shortcuts, watched and history views, undo, hidden items, filters, progress, Continue Watching and Next Up. | Resume after process death. Mark a series complete, undo it, verify the previous episode progress remains. |
| Playback | Adapt direct media to Media3; qualify permitted embedded providers individually. Preserve quality, audio, caption, seek, previous/next and autoplay actions where supported. | Source changes stop the old stream. Confirm exact title, position, track, focus and exit behavior. |
| Subtitles | Include provider captions, app-selected tracks, search, language, offset, release matching and downloaded sidecars. | Change subtitle language and offset; seek; switch episodes; play offline. No double captions or prior-episode cues. |
| Live TV | Cover both the public directory and user-imported playlists in `IPTVPage.jsx`. Keep favorites, groups, languages, filtering, refresh and health feedback. | Change channels rapidly, handle a stalled stream, refresh a playlist, recover a favorite and return to the same channel tile. |
| Downloads | Preserve single titles, season jobs, missing episodes, scheduling, progress, pause/resume, cancellation, deletion and grouping. | Download legal test content, interrupt it, recover the queue, play offline and verify safe deletion. |
| Local files | Use Android document access, private media storage and supported external-player intents. | Scan a granted folder, revoke it, reconnect it, play a file and distinguish removal from deletion. |
| Appearance and preferences | Keep start page, custom themes, accent, typography, compact/reduced-motion modes, playback settings, notification choices and separate UI/metadata languages. | Reboot and restore preferences; retain readable focus and controls at maximum supported text size. |
| Backup, restore and privacy | Import the supported desktop backup, export a documented TV backup, preserve cache clearing, watch-data clearing and reset as separate operations. | Restore after clean install, reject a corrupt file without partial writes, then clear only caches. |
| Diagnostics and integrations | Preserve source status, redacted diagnostics, in-app notifications and controls for supported integrations. | Unavailable actions explain the limitation. Logs, exported data and crash reports contain no tokens or private URLs. |

### Desktop-specific behavior requiring an explicit decision

- **Pop-out video:** Android TV's permitted PiP categories exclude ordinary media playback. Keep fullscreen and test an in-app minimized player while the app is visible. Pause when leaving. Never declare a false PiP category. [TV multitasking rules](https://developer.android.com/training/tv/start/multitasking)
- **Window controls, shortcuts and updates:** map close and fullscreen to Android lifecycle, system Back and player controls. Provide a remote help screen and TV text-size settings. Route updates through the selected distribution channel.
- **Discord Rich Presence:** desktop IPC requires a local desktop client. Keep it unavailable unless an authorized, privacy-reviewed equivalent is approved. Do not introduce a mandatory companion computer.
- **Desktop player launch, file reveal and remux:** expose supported file actions and an in-app player. Exact external seeking, desktop paths and a standalone MP4 export are separate compatibility items. A downloadable offline asset may consist of multiple tracks and files.
- **Browser filtering and statistics:** native playback has no equivalent to Electron's request hooks. Show only measured events from the TV implementation. Do not promise identical interception or fabricate blocked-request counts.

## 8. Sources and network services

### Qualify providers before committing to feature parity

Use the following as the initial test inventory from `PLAYER_SOURCES` in `src/utils/playerSources.mjs`. These IDs identify desktop configuration entries. Availability, distribution permission and compatibility on a TV require independent verification. Keep the disabled entry disabled. Record actual **provider × content type × operation × device** results; a successful movie does not establish episode or download support.

| Desktop path | Source IDs | TV decision to prove |
| --- | --- | --- |
| Guest with declared progress events and frame access | `bingeapi`, `vidlink`, `vixsrc` | Verify documented player events, trusted sender, remote actions, seek and position reporting independently. |
| Guest declaring frame-based progress | `vidsrc`, `vidsrcpk`, `devideosrc`, `frembed`, `nontongo`, `twoembed`, `autoembed`, `embedwave` | Require an authorized integration for cross-origin playback state. Browser frame visibility is a specific risk. |
| Other guest configurations | `vidfast`, `aether`, `vidrift`, `vidnest` | Test actual remote interaction, focus exit, overlays, seeking, progress and language behavior. |
| Asynchronous resolution | `embedwaveNative`, `hianime` | Verify whether an approved media descriptor or SDK is available, and test token expiry, content mapping, dub/sub and fallback. |
| Arabic title resolution | `cinemana`, `akwam`, `alooytv`, `wecima`, `mycima`, `faselhd`, `shahid4u`; `lodynet` disabled | Test alternate titles, release year, series identity, seasons and missing episodes. The desktop resolver can return a web player, including for `faselhd`; do not infer a downloadable asset from resolution success. |

For each provider, capture the following in the copy's `docs/tv/providers.md` or an equivalent structured test file:

```text
sourceId, operation, titleFixture, seasonMapping, deviceBuild, WebViewVersion,
authorizationEvidence, playbackMode, firstFrame, remoteControl, seek, position,
trackSelection, subtitles, expiryRecovery, offlineRights, download, failureCode,
testedAt, evidenceLocation, disposition, owner
```

Use explicit modes: `direct`, `officialSdk`, `approvedEmbed`, `unsupported`. Direct capability requires a permitted playable resource and compatible codec/container. A page URL belongs to the web integration path. The presence of a playlist in network traffic cannot establish permission for playback or downloading. Test official endpoints and supported SDKs. Keep access controls, DRM, geographic limits, authentication and provider terms intact.

**Stop condition:** if an essential provider depends on privileged guest-frame inspection and offers no approved TV integration, document the blocked actions immediately. Present the owner with the permitted alternatives and their feature differences. Switching the entire UI framework will not solve a missing provider contract.

### Transport and credential design

1. Preserve TMDB as the main catalog and image source, AniList and episode groups for anime, AniSkip for supported intro timing, MDBList for lists and ratings, and IMDb enrichment where authorized. Keep the pure JS filtering and ranking code. Replace `window.electron.mdblistCall`, `imdbCall`, subtitle calls and credential-bearing renderer fetches with typed operations. Include direct calls in setup, search, settings, metadata and startup validation in the audit.
2. Move service credentials into a native configuration flow. Store app-private encrypted values with keys protected by Android Keystore. A new credential is validated before replacing a working one. Model missing, valid, invalid, unreachable, rate-limited and locked states separately. If a key is invalidated, request re-entry and leave local media and library state accessible. The existing React `apiKey` gate must become a capability/status check. Avoid handing raw tokens back to JavaScript.
3. For the first private build, support user-supplied credentials where the provider permits them. Keep secrets out of Vite variables, APK resources, backups, screenshots, crash reports, query strings in logs and cache keys. For distribution, determine if each service permits client credentials. Any requirement for a publisher secret or pairing service triggers a separate owner decision on an authenticated backend. Never distribute a shared private service key inside the app.
4. For TV setup, test actual long-token entry with the device's IME. If that is impractical, prototype a one-time pairing flow only after the owner approves the service, deletion policy and threat model. Show a short-lived challenge on TV, require mutual confirmation and invalidate on use. Display setup instructions or a QR link to public help without embedding credentials. TV flows must work without launching an external browser.
5. Use TLS, provider-specific destination and operation allowlists, bounded redirects, timeouts and response sizes. Keep credentials scoped to the intended origin. Separate catalog, guest, IPTV and media sessions. Respect `Retry-After`, cap retries with jitter, cancel abandoned requests and deduplicate concurrent identical lookups. Distinguish source errors from connectivity loss before altering health scores.
6. Keep `sourceHealthState.mjs` and `sourceServers.mjs` semantics. The current health model marks repeated failures after three attempts and uses a 30-minute unavailability window. Make the selected server visible. A source switch must validate the same media identity, reset stale tracks and preserve the latest valid position. Never change audio language, title or episode silently.

### IPTV requires two independent tests

- **Public directory:** preserve the directory, favorites, country, group and language filters. Check the approved embedded player separately from the directory feed. Keep local health observations as hints. `iptvDirectory.mjs` expires a playback success after 24 hours and a failure after 10 minutes. Test a wrong channel, a stalled picture, an unavailable directory and a rapid source change.
- **Custom playlists:** support authorized HTTPS URLs and user-picked files. `src/ipc/iptvCustom.js` defines limits of 25 playlists, 20,000 channels and 32 MiB per playlist input. Stream-parse with bounded buffers, store normalized rows and page the UI. Validate limits before allocating large objects. Preserve favorites across a refresh. Never log embedded credentials. Keep cleartext and private-network access disabled by default. If the owner depends on local HTTP channels, document the affected playlists and require a scoped, reviewed network policy before claiming parity.
- **Channel switching:** invalidate the previous session before resolving a replacement. Release its decoder and audio focus. Confirm playback is advancing before recording success. A non-seekable live stream has no VOD progress, Next Up or ordinary download action. The app's own IPTV screen is sufficient for this scope; system Live tab integration would have additional navigation and policy requirements.

## 9. Playback and subtitles

### One playback owner

1. Capture the **displayed** media key, selected season and episode, alternate order, resolved provider identifiers, requested audio language, track preferences and return-focus ID. Pass an opaque selection handle into the internal player. Revalidate content identity and age restrictions natively. Re-resolve expired handles from stable identifiers after process death.
2. Start one Media3 ExoPlayer and a foreground `MediaSession` for eligible direct media. Use `PlayerView` with `SurfaceView` as the first choice. Test hardware decoding, secure surfaces, captions, frame pacing, black bars, display mode changes, stereo, surround and AV receivers on the target hardware. Use audio focus and keep the screen awake only during active viewing. Release the screen-on flag while paused or stopped.
3. Run the player as a state machine: `idle → resolving → preparing → ready → playing ↔ paused → ended`. Buffering and recoverable errors retain the current selection. Stop, cancellation and replacement invalidate callbacks. Exactly one player owns the decoder, controls and audio at any time. Report position from the player clock and allow tracks to arrive asynchronously.
4. Checkpoint during playback and immediately on completed seeks, pause, source switch, Back and lifecycle transitions. When another app takes the foreground, pause video, stop audio, hide ongoing video controls and release player resources according to lifecycle. Handle standby, screen-off and audio-focus loss. On return, restore a paused session or the details screen with Resume. Prevent double playback after recreation.
5. Use the native activity's close result to speed up UI refresh. Persist the result independently, since Android may terminate either process. On return, query the latest revision and restore the previous React route and card. Playback continues to produce durable progress when the hidden React renderer is gone.

**Format tests:** start with an authorized H.264/AAC MP4 with range support and multi-variant HLS in TS and fMP4, then test live HLS, alternate audio and captions. Add DASH only if required. Test HEVC, AV1, 4K, HDR and surround as hardware-dependent capabilities. Observe codec, display and audio sink support at runtime. Offer a lower supported rendition on failure. Explicitly handle unsupported media, invalid manifests, expired signed URLs, redirects and server responses that ignore Range requests.

Media3 documents HLS AES-128 support and a separate limitation for Sample AES-128. Protected content requires the approved license flow, device support, output policy and, for offline use, an offline entitlement with renewal and expiry handling. Keep licensed streams out of general export and file scanners. [Media3 formats](https://developer.android.com/media/media3/exoplayer/supported-formats) · [DRM and offline keys](https://developer.android.com/media/media3/exoplayer/drm)

### Preserve the series and subtitle rules

- Use `episodeMappings.js` and the current TMDB episode-group and AniList ordering to distinguish shown episode numbers from provider numbers. `seriesHero.mjs` excludes watched, restricted and future episodes, counts season zero separately, and prefers a resumable episode in the selected season. Carry the caller's season and episode through navigation. Load the correct season before honoring autoplay; an ambiguous mapping requires confirmation.
- Maintain provider and app-selected captions, subtitle search through authorized SubDL/Wyzie operations, language preference, release ranking and timing adjustment. Use Media3 text tracks and `SubtitleView` when suitable. Verify SRT, WebVTT and ASS/SSA samples against `subtitleCues.mjs`, `subtitleRank.mjs` and `subtitleRelease.mjs`. Define explicit fallback rendering for unsupported styling or timing. Preserve the current offset range of ±20 seconds and prevent the previous episode's cues from leaking into the next one.
- Render exactly one active caption source unless the owner explicitly requests dual subtitles. Test bidirectional Arabic and Latin strings, punctuation, wrapping, font fallback, size, contrast, position, offset after seek and sync after switching audio. Limit archive expansion, reject directory traversal and malformed entries, and bind downloaded subtitles to the intended media key. Use the existing 5 MiB subtitle fetch and 10 MiB archive output limits as initial ceilings, with a total extraction limit too.
- Reuse autoplay countdown, cancel, layout, intro skip and server selection behavior. A single transition token must prevent duplicate Next Up when a timer and end event fire together. A blocked, missing, unreleased or unmapped episode stops progression with an explanation.

## 10. Persistent state and migration

**Data ownership:** Room holds durable records. React keeps an in-memory projection sufficient for synchronous reads. Android owns writes and confirms their revisions. Keep the current pure JavaScript rules as executable reference tests. Any rule needed while JavaScript is suspended must run natively, with the same input/output fixtures on both sides.

| Data | Proposed representation | Invariant |
| --- | --- | --- |
| Watch events | Room records keyed according to `watchEvents.mjs`, retaining source, timestamp, history visibility, watched flag and compact title metadata. | Apply the current upsert and undo behavior. Derive watched and history views from one transactionally consistent set. |
| Position | Per media key: `positionMs`, optional `durationMs`, percentage, session ID, sequence, update time and revision. | Reject late sessions or older sequences. A deliberate backward seek must survive a restart. Never infer progress from unknown duration. |
| Library and Home | Saved IDs and order, shortcuts, dismissed and hidden titles, custom/removed rows, labels, recommendation inputs, filters and start page. | Stable order and content identity across app and WebView upgrades. |
| Preferences | Typed values and schema version; use a single writer. | Preserve separate UI, metadata, caption and audio language preferences. `src/i18n.js` registers English and German UI at this baseline. Arabic media and captions remain separate concerns. |
| Jobs and offline items | Room stores intent, episode mapping, policy, schedule and stable transfer ID. Media3 DownloadIndex owns transfer state; reconcile on startup. | A crash cannot create a second copy of the job or display a false completion. |
| Credentials and private playlist details | Encrypted app-private material, Keystore-managed keys, explicit reset policy. | Exclude secrets, licenses, private media URLs and grants from exports and automated backup. |

### Rules that must survive the port

- Stable keys include `movie_12`, `tv_45`, `tv_45_s1e3` and `tv_45_s0e1`. Preserve the mapping between UI season numbers and content IDs. Keep native time in milliseconds. Desktop `dlTime_*` values are seconds; multiply by 1,000 exactly once when such values are available. `progress` values are percentages. Never reinterpret a percentage as elapsed seconds.
- `continueWatching.mjs` requires **strictly more than 2% and less than 98%** for an eligible resume entry. The latest eligible event wins. A watched title or episode flag takes priority. `MoviePage.jsx` and `TVPage.jsx` can mark watched at **95%** or within the configured final seconds, default 20. These decisions serve different purposes. Test 2%, 2.1%, 95%, 97.9%, 98%, unknown duration and a manual undo.
- Use one atomic update for position, watched transitions and dismissal changes. New progress over 2% can restore a dismissed title. Whole-series completion suppresses stale episode resumes without destroying position. Next Up needs reliable season counts; keep specials separate. The current pruning defaults are 4,000 events and 730 days with a newest-event-per-title exception. Preserve the exception and measure resulting size.
- Disabling history currently hides new plays from the History tab while retaining state used for progress and watched flags. Explain that behavior in the UI. Treat data deletion as a separate, confirmed action. Preserve current handling of unknown age certifications. Do not imply separate accounts or a PIN-protected child profile.

### Import and recovery

1. A project copy contains code. User state normally lives in a separate desktop profile. Make transfer optional and user-initiated. Use an exported JSON backup from the existing Settings page, with the envelope `{version: 1, exportedAt, data}` and optional `scheduledBackup`. Inspect `src/utils/backup.js` alongside `src/ipc/userState.js` and `src/utils/storage.js`.
2. **Known migration gap:** the backup allowlist includes `homeCustomShelves`, while live storage also uses `homeCustomRows`, `homeRemovedRows`, `homeRowLabels` and `iptvFavorites`. The standard export can omit those values and per-title `dlTime_*` seconds. Display a pre-import summary, including missing categories and skipped fields. Never invent absent data or treat differently named schemas as identical. If exact recovery is essential, request a separately authorized read-only export of the missing fields from the owner.
3. Validate size, schema version, per-field type, ranges, event keys, timestamps, array lengths and duplicate IDs. Ignore unrecognized keys with an import report. Reject secrets, file paths, executable values and arbitrary URL settings. Offer preview and explicit replace/merge choice. Create a rollback snapshot first. Import within one transaction; use deterministic conflict resolution and an import ID to make repeats safe. On failure, preserve the prior database.
4. Support legacy `history`, `watched` and `watchedItems` migration once when canonical events are absent. With percentage-only progress, wait for a valid duration before calculating a seek position. Re-enter keys through native setup. Regrant file access and relink media explicitly. A JSON backup does not transfer video files or offline licenses.
5. Version future TV backups independently. Add tested upgrade migrations and explicit Android Auto Backup/device-transfer exclusions. For scheduled backup, check eligibility at startup like the desktop flow. Use a persisted destination grant only where supported. Display last success, retention and failures; never report a completed backup after a revoked grant.

## 11. Cache and memory budgets

Maintain three separate storage classes: durable viewer state, rebuildable cache and user-requested offline media. Size and clear them independently. All numbers below are initial engineering settings unless identified as a platform requirement. Profile them on physical hardware before freezing defaults.

| Layer | Initial policy | Failure and invalidation |
| --- | --- | --- |
| Catalog and search | Bounded metadata store, 16 MiB low-memory / 32 MiB standard. Start with four concurrent metadata requests, reduce to two under pressure. TMDB response TTL: five minutes. | Coalesce identical requests. Cancel on route change. Cache by source, operation, normalized filters, language, region, page and credential revision. Never put a bearer token in a key. |
| Home, ratings and mapping | Preserve useful baseline TTLs: Home row six hours, trending 30 minutes, MDBList ratings, AniList, episode groups and season counts seven days, new-episode check 12 hours. Share the metadata budget. | Revalidate after expiry. Invalidate dependent results on locale, region, sort, layout, credential or source changes. Always reapply current hidden/watched and age rules. |
| Artwork | Start with 48 MiB disk on low-storage devices, 96 MiB standard. Serve resized images, preserve aspect ratio and use one size-appropriate backdrop. Respect origin cache directives. | Use a single bounded native cache for managed assets. Expose opaque local artwork URLs to React. Avoid duplicate persistent WebView copies. Allow eviction without affecting library entries. |
| Decoded images and UI | Keep visible items and a small buffer; start with one adjacent row. Pause hero timers, observers and animation on hidden pages. | Unmount offscreen content while retaining route state and focus anchors. Drop prefetch on memory pressure. Reduce costly blur, shadows and simultaneous decodes before changing the artwork or layout. |
| Video | Start with Media3 buffering tuned against low-RAM guidance; test a 15–25 MB media-buffer target on constrained devices. Keep persistent streaming cache off for the first pilot. | Measure actual allocation, playback stalls and startup together. A target is not a hard heap limit. If streaming cache is justified later, use its own capped directory and evictor. |
| Offline media | Dedicated app-specific persistent directory with explicit reservations and a non-evicting Media3 download cache. | Pause when space is insufficient. Never discard completed downloads to make space for posters, logs or a new season. |

**Decoded artwork cost:** a 3840 × 2160 four-byte bitmap takes about 31.6 MiB before additional graphics allocations. A 1280 × 720 equivalent takes about 3.5 MiB. Select image dimensions according to rendered size and density, cap the number of decoded backdrops and profile the actual WebView renderer.

Google's [TV memory guidance](https://developer.android.com/training/tv/playback/memory) specifies a 280 MB total maximum for 1 GB low-RAM devices, including anonymous memory, swap, graphics and file memory, and recommends keeping anonymous memory plus swap and graphics within 200 MB. Follow its measurement method and device-specific caveats. Independently measure the host, isolated WebView renderer, graphics and decoder usage without double-counting shared memory. A separate activity can leave the WebView resident. Release inactive UI resources first. If needed, save the route and destroy the inactive WebView during playback, then rebuild it on return.

**Clear cache workflow:** cancel or invalidate in-flight cache writers, advance a cache generation, clear native HTTP/artwork and metadata caches, renderer maps and WebView resource cache as appropriate, then remeasure. Keep credentials, watch data, settings, playlist definitions, offline licenses and downloaded media. Account for WebView-wide effects on other viewers. Signed resources and entitlement decisions require fresh validation. Android's system Clear storage or uninstall can erase app-private data; warn the viewer before destructive actions and provide export.

**Renderer recovery:** implement `onRenderProcessGone`, remove and destroy affected views, unsubscribe bridge callbacks, record a sanitized reason and rehydrate a fresh WebView. Limit repeated recovery attempts. Offer native retry/diagnostics if recovery fails. Database state, active transfers and the player session must remain consistent without the previous JavaScript context.

## 12. Downloads and local media

### Transfer model

Use the **Media3** `DownloadManager`, `DownloadService`, `DownloadIndex` and a single `SimpleCache` instance for the offline directory with `NoOpCacheEvictor`. Use the same cache instance and selected stream keys for offline playback. Construct a cache-only playback path for offline mode and test with networking actually disabled. Keep persistent files outside Android's evictable `cacheDir`. A separate Room coordinator owns season order, user intent and scheduling. Media3 owns bytes and current transfer status.

1. Verify permission to download, source identity, track selection, expiry and expected storage cost. A live-only or embed-only source has no download action unless its authorized API explicitly provides one. Resolve a fresh descriptor at execution time and maintain stable, content-specific identifiers across renewable URLs. Never reuse cached bytes for a different edit, representation or account.
2. Preflight free space for all active reservations, audio, subtitles and temporary work. A starting disk reserve is the greater of 512 MiB and 5% of the target volume; tune it to the fleet. Estimate size from content length or bitrate × duration, in bytes, plus overhead. For unknown lengths, use bounded reservations and frequent free-space checks. Show a clear reason before refusing or pausing a job.
3. Persist the intended queue before dispatch, enforce unique transfer IDs and run one episode at a time by default. Reuse `downloadSeries.mjs` for grouping and missing-episode rules. Map native states into queued, waiting, resolving, downloading, paused, verifying, complete, failed, cancelled and removing. Separate pause, cancel, remove from library and delete bytes. Do not re-add an episode already queued or completed.
4. Reconcile Room, DownloadIndex, files, sidecars and entitlements after restart. Use durable stop reasons for a user's pause and preserve them across restarts. For an expired URL, obtain a fresh authorized selection and verify version/track identity before continuing. Verify offline readability and selected tracks before reporting completion. A missing file becomes a relink or re-download action.
5. Preserve scheduled season downloads from `src/ipc/downloads.js`. Store the intended instant and show local time. Test timezone changes and daylight-saving boundaries. The desktop starts jobs less than 90 seconds late and reports later jobs as missed. On TV, persist the schedule, check it on app resume, and use WorkManager only for eligible deferrable work. If execution is late or prohibited, report the missed job and offer **Start now**. Avoid exact-alarm assumptions and unexpected large transfers.
6. For active user-requested transfers, implement a compliant foreground notification, cancellation, service type and permissions for the selected Android versions. Check `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_DATA_SYNC` applicability, notification permission behavior, service start restrictions and Play declarations. Android 15+ enforces limits on applicable background `dataSync` services for apps targeting API 35+, including six hours per 24 hours across the app's services of that type. Handle `onTimeout`, persist progress and stop promptly. Never assume a boot receiver may restart a transfer or a powered-off TV will wake. Test the pinned Media3 service implementation under timeout conditions.

### Viewer-owned files and exports

Use Android's Storage Access Framework for user-selected files, directory trees and backup destinations when a compatible activity exists. Persist the URI permission only if granted. Re-check each grant before use. Some TV firmware lacks a usable document picker. Detect this before showing directory actions. Keep private downloads and offline playback functional; offer supported system import or an approved transfer alternative where necessary. Record unavailable USB or export workflows as gaps.

For external playback use narrowly granted `content://` URIs with an appropriate MIME type and an installed, compatible TV player. Never expose private file paths, session cookies or signed streaming URLs. Restrict external launch to a supported media handler. Keep an internal player available. A Media3 offline cache is segmented; implementing export of an authorized standalone video requires a separate format, licensing, storage and validation decision. Preserve user-owned originals by default. Revoke temporary grants and clean up abandoned partial files safely.

## 13. Delivery sequence

Deliver a working, installable build at each stage after the initial audit. Record the commit, build inputs, known gaps, physical device and exact steps to reproduce each result. Use the first device measurements and provider results to estimate the remaining work. Provider agreements, TV hardware and store review are external dependencies.

| Phase | Work in the TV copy | Evidence required before advancing |
| --- | --- | --- |
| 0. Baseline and isolation | Verify the copy, freeze reference screens, inventory IPC, sources, data keys and desktop-only settings. Choose the owner's most important viewing journeys. | The original project is isolated. The team can identify the source of each feature, who will verify it and how. |
| 1. Feasibility APK | Package the existing React Home and series details with a fixture catalog. Implement the secure bridge, remote focus, Room checkpoint, one authorized HLS source and one progressive file. Test an essential web-dependent provider separately. | The pilot below passes on a physical device. Publish the compatibility findings to the owner, including any blocked source or device. |
| 2. Navigation and state | Introduce platform adapters, metadata clients, secure setup, settings, library, backup import, focus restoration and accessibility. | The owner can start from an empty installation, reach every browsing surface, restore a backup and relaunch with changes intact. |
| 3. Playback coverage | Complete movie and series playback, episode mapping, tracks, subtitles, anime, autoplay, source selection and permitted guest paths. Verify the inline presentation decision. | Each promised provider operation has a tested matrix entry. Play, pause, seek, return, standby and reconnect work without duplicate audio or stale progress. |
| 4. IPTV and offline features | Complete both IPTV paths, local media, season jobs, downloads, scheduling, disk management, offline licenses where applicable and recovery. | Reboot offline, play a completed item, interrupt and recover a transfer, refresh a playlist and revoke folder access safely. |
| 5. Release candidate | Tune layout and memory on the slowest supported TV, finish translations, verify signing, upgrades, privacy, licensing and the selected release channel. | Section 14 passes and every accepted difference has a named decision. Deliver an owner-installable APK and, when requested, a Play-ready AAB. |

### Phase 1: the critical demonstration

Build a deterministic fixture for series `45`: seasons 1 and 2 with ten episodes each, three specials, episodes 1 and 2 watched, episode 3 at 38%, and an unreleased episode. Include a series with an alternate episode order. Use rights-cleared media and local, synthetic metadata. Ensure fixture providers are impossible to select in the release variant.

1. Cold-start the installed app with the development computer disconnected. Reach the current Home using the TV remote. Open Trending Series → View all → a series. Verify the selected filter and card on return.
2. Confirm `2 Seasons · 20 Episodes · 3 Specials`, the transparent Network logo and `Resume S1 · E3`. Play, seek, select a subtitle, pause and press Back. Confirm focus returns to the episode or invoking card.
3. Terminate the app after a confirmed save. Reopen and verify progress, watched flags and selection. Repeat the sequence after a renderer failure, a network interruption and one expired selection. Verify that ordinary backgrounding immediately silences the video.
4. Test one authorized representative of each high-risk integration the owner uses: e.g. a web-only player, title-resolved source, live channel or offline item. Record whether control, seeking, progress and viewing rights are available for each. The fixture demonstrates application behavior; provider results come from separate tests.
5. Measure memory and navigation before and after repeated playback. If focus fails, repair the input boundary. If memory exceeds the device limit, reduce image decoding and mounted content, then test releasing the inactive WebView. If those changes fail, stop and report measured constraints before proposing any screen rewrite or excluding a device.

## 14. Testing and release criteria

### Devices and conditions

| Test target | Primary purpose |
| --- | --- |
| TV emulator at the proposed minimum API and at the current target | Manifest, layout, input automation, API compatibility and migrations. Record the installed WebView version. |
| Owner's physical TV or closest available equivalent | Real lounge-distance readability, bundled remote, boot, playback, firmware, storage and setup. Keep the exact owner model unverified until tested. |
| A constrained physical Android TV device | Confirm 32-bit support where applicable, low-RAM behavior, audio/decoder limits, sustained playback and recovery. Include a 1 GB-class device if support is claimed. |
| A current physical Google TV device | Test 64-bit execution, modern lifecycle restrictions, launcher discovery, display scaling, high-resolution playback and store updates. |
| 16 KB page-size Android test environment | Validate all bundled native code, app startup and compatibility independently of the TV display tests. Use the official page-size procedure. |

Record model, Android build, ABI, WebView package/version, free bytes, low-RAM flag, display resolution, Wi-Fi/Ethernet conditions, remote type, media sample and app version. Cover cold and warm launches, throttled connections, no DNS, loss of connectivity, captive portals, invalid TLS, HTTP 401/403/429/5xx, time changes, unavailable USB storage, full disks and notification denial. Use controlled test responses where appropriate.

### Automation and evidence

- **JavaScript:** keep the existing Node test runner. Add focused cases for `rowCategory`, `seriesHero`, `watchEvents`, `continueWatching`, `nextUp`, source state, subtitle cues, custom playlists and backup conversion. Run a full baseline in CI and record failures separately from Android regressions.
- **Contract tests:** run the same fixture messages through JS and Kotlin validators. Exercise malformed data, unknown versions, wrong origins, untrusted subframes, stale progress, duplicate callbacks, replayed writes, cancellation, timeout and bridge reconnection. A rejected message must have no side effects.
- **Android tests:** use JVM unit tests, Room migration tests, mocked provider responses and instrumentation with AndroidX Test/UI Automator. Exercise actual key events, lifecycle, Activity recreation, renderer death, URI grant loss and job reconciliation. Require regression coverage for every corrected failure. Target at least 80% coverage of new testable decision logic, with explicit tests for every critical transition.
- **Visual tests:** compare the same catalog and selected state on desktop and TV at matched aspect ratios. Capture normal, focused, loading, offline, error and empty states. Check text, poster ratios, hero, title lines, rank 10, Network and production marks, position bars, subtitle safe areas and modal stacking. Review expected TV adaptations manually; store sanitized test evidence in the TV project only.
- **Privacy and distribution:** inspect the signed release archive and logs. Verify that secrets, private playlist details, backups, debug hooks and test hosts are absent. Test untrusted inputs only with controlled data. Check that a guest cannot invoke a native command, access local app resources or initiate arbitrary installation.

### Proposed pilot measurements

These are engineering acceptance targets. They describe how to judge the first build; the desktop inspection supplies no Android timings. Record sample counts, firmware and traces. Keep time spent fetching an external provider separate from app startup and player preparation.

| Metric | Initial target | Evidence |
| --- | --- | --- |
| Cold start to first focusable local control | p95 ≤ 4 seconds over 20 cold launches, including offline starts | Launch timestamp to visible focused control. Use Android startup traces and UI markers. |
| D-pad movement | p95 ≤ 100 ms from key receipt to visible focus over 200 moves; zero lost focus or duplicate activations | Exercise hero, grids, nested menus, long lists and a held key. |
| First frame of controlled direct media | p95 ≤ 5 seconds over 20 starts on a stable documented test connection | Measure from selecting Play to first rendered frame. Report provider-resolution time separately. |
| Resume | Save every 5 seconds during active playback and on explicit transitions. Unexpected death loses at most one interval of progress under healthy storage. | Compare the latest player sample with the stored checkpoint. Measure actual seek accuracy separately for keyframe alignment. |
| Memory and stability | Meet applicable Android TV limits. Complete 30 browse/play/return cycles and two hours of playback with no crash, ANR, repeated decoder failure or persistent upward memory trend after warm-up. | Use Perfetto, Android Studio and process memory reports. Include WebView and graphics observations, dropped frames and rebuffer events. |
| Storage safety | No deletion of user data during cache clear or low-space eviction. No partial migration or duplicate transfer after restart. | Compare seeded library records, grants, jobs, files and offline playback before and after each failure. |

### Release checklist

- [ ] Every required journey in section 7 passes on the supported fleet. The owner has accepted each adaptation and knows the exact limits of each provider.
- [ ] The actual remote completes setup, navigation, playback and all destructive confirmations. Back always has an exit path. No TV workflow requires developer tools after installation.
- [ ] The app works without a live development server. A network outage preserves the installed UI, local library and eligible offline playback. Reconnection refreshes safely.
- [ ] No unresolved crash, data loss, privacy leak, wrong-episode playback, age restriction failure, orphaned audio, focus trap or unauthorized operation remains in the release scope.
- [ ] Signed release APK install and in-place upgrade pass. Where Play is selected, test the Play-generated installation and update on hardware. A clean debug installation alone is insufficient evidence.
- [ ] The release record contains scope, test results, outstanding nonblocking issues, exact device coverage, dependency versions, binary checksums and recovery instructions.

## 15. Signing and distribution

### Decide identity before installing persistent user data

Use an owner-controlled, unique application ID for TV. Use a distinct development suffix so debug builds can coexist with production. Decide whether the private APK and eventual Google Play install must upgrade each other. Android normally requires the same package ID, a compatible signing certificate or supported signing lineage, and a higher version code for an update. A Play **upload key** and the **app signing key** can differ. If cross-channel updates matter, plan signing with Play App Signing before distributing the private build, then prove the upgrade on a test device. Otherwise use separate IDs with an explicit backup/import route.

Keep release keys and credentials outside Git and frontend assets. Store protected backups with a documented recovery owner. Sign only through a controlled release process, verify certificates, and retain a manifest of versions and SHA-256 checksums. Increment `versionCode` monotonically. Do not inherit the desktop updater, release targets or installer logic from `src/utils/updates.js`, `src/ipc/player.js` or `UpdateModal.jsx`.

### Build and installation runbook for the future copy

The following commands describe the intended workflow **after** the TV files and build tasks exist. They assume a Unix-like build host, the copied project root, a Gradle project at `android/`, and the Android SDK on the build agent. Document actual variants and output paths in the TV copy. Run full builds and test suites in CI.

```bash
# Build worker, in the isolated TV copy. Gradle must build the TV web assets.
npm ci
npm test
npm run lint
./android/gradlew -p android :app:lintDebug :app:testDebugUnitTest :app:assembleDebug
./android/gradlew -p android :app:assembleRelease :app:bundleRelease
```

An `assembleRelease` output requires a correctly configured signing process before it is installable. On an authorized test device, enable the supported developer debugging option temporarily, pair using the TV's own prompt and select the intended device. With `TV_SERIAL` and `SIGNED_APK` supplied by the tester:

```bash
adb devices -l
adb -s "$TV_SERIAL" shell getprop ro.build.version.sdk
adb -s "$TV_SERIAL" shell getprop ro.product.cpu.abilist
adb -s "$TV_SERIAL" shell dumpsys webviewupdate
apksigner verify --verbose --print-certs "$SIGNED_APK"
adb -s "$TV_SERIAL" install -r "$SIGNED_APK"
```

Open the app from the launcher. Confirm the banner, remote focus, offline launch, signed upgrade and preserved progress. Disable debugging and revoke unused authorizations afterwards. If installation fails, inspect the SDK, required features, storage, ABI, signature, version code and device policy. Never uninstall a user's existing build to work around a signature mismatch without first preserving their data and obtaining consent.

### Google Play readiness

1. Recheck the live TV quality checklist, Play target API rules, developer verification, account testing requirements and distribution territories. The current TV guidance requires Android App Bundles for Play and, from 1 August 2026, 32-bit and 64-bit support plus 16 KB page-size compatibility. Audit transitive native libraries and any optional media/codec components. Validate the AAB with `bundletool` and test generated APK sets as well as Play delivery.
2. Review launcher, landscape, overscan, media buttons, remote navigation, accessible setup, privacy and background behavior. Avoid browser-launch dependencies. Opt into the Android TV form factor. Provide actual TV screenshots, banner, localized listing, review access, content rating, privacy policy, Data safety disclosures, app access instructions and required service declarations.
3. Review Streambert's GPLv3 license and the licenses of fonts, logos, codecs and dependencies. Preserve notices and provide corresponding source as applicable. Obtain rights for content, artwork, metadata, API use, media playback, offline copies and distribution. An API key, public URL or desktop implementation alone cannot establish those permissions. Complete this review for the chosen channel and remove unapproved capabilities from its release scope with explicit owner acknowledgment.
4. Start with a test track. Verify search/discovery, updates, account availability and devices excluded by the merged manifest. Run staged rollout only after approval. Monitor anonymized crash and ANR reports, startup and playback failures with appropriate disclosure. If a serious regression appears, halt rollout and ship a corrected higher-version build. Keep database migrations recoverable. Never rely on an in-place downgrade to reverse a destructive migration.

## 16. First implementation brief

Give the following brief and this document to the engineer or coding agent working inside the owner's separate copy:

> Work exclusively in the isolated Streambert TV copy. Read sections 1–5, then compare the source and feature inventory with the baseline. Preserve the React/Vite frontend and the owner's current design. Target one Android TV OS application for Android TV and Google TV. Start with phases 0 and 1. Build a locally packaged React screen, implement remote focus and safe native messages, and demonstrate authorized Media3 playback, durable progress and focus restoration. Test memory and one essential provider on a real TV before expanding the port. Record anything you could not verify. Keep all desktop repositories and real profiles untouched. Do not publish, push to an inherited remote, invent credentials, silently remove features or claim device results without evidence.

### Decisions to settle during implementation

| Decision | Working assumption | When to stop for the owner |
| --- | --- | --- |
| Exact hardware | Use the representative test fleet while the model is unknown. | Before promising support or excluding a device the owner uses. |
| Installation route | Deliver a signed private pilot first. | Before selecting the long-lived signing identity or enrolling a public Play release. |
| Required sources | Inventory all 25 entries and both IPTV paths. Exercise representative authorized media early. | When an essential integration requires a new agreement, backend or feature change. |
| Current design | Keep the frontend and validate both inline and full-screen player needs. | Before accepting a permanent layout change or dropping inline playback. |
| Data and file access | Start with safe, local state and optional import. | Before importing personal data, deleting files, using an external service or changing backup semantics. |

**First handoff package:** a reproducible pilot build and install notes, source and device compatibility tables, a short recording or screenshots of the remote-only test, memory and timing results, a migration dry run, and a list of remaining blockers with evidence. Until a physical TV is available, label device-dependent observations as unverified and continue only with work that does not depend on those results.

## 17. Desktop bridge inventory

This crosswalk covers every top-level member exposed by the reviewed `preload.js`. Numbers are one-based positions in that object. They are audit references only; use stable method names in actual code. When the copy changes, enumerate its keys again and compare by name. Track each caller, its replacement, security requirements and an acceptance test. Avoid implementing a general-purpose Electron emulator.

| Positions | Desktop responsibilities | Proposed disposition |
| --- | --- | --- |
| 1–5 | User agent, stream and subtitle discovery callbacks | Provider capabilities and approved media/track descriptors. Retire privileged browser inspection. |
| 6–21 | Transfer progress, individual and season downloads, queue, scheduling, cancellation, list, delete | Native coordinator, Media3 service, persistent job model and replay-safe events. |
| 22–31 | Folder reveal, existence, scan, pick, external URLs, paths, external playback, subtitle cleanup | Scoped file handles and explicit intents. Replace install paths and folder reveal with TV file details. |
| 32–34 | Desktop close confirmation | Android Back and transfer-status handling. Explicit confirmation only for destructive actions. |
| 35–45 | HiAnime, Arabic and EmbedWave selection, player binding, progress, diagnostics, source health | Per-source adapters, entitlement checks, typed status and the active player session. |
| 46–56 | Public and custom IPTV catalog, languages, playlist refresh/import and playback | Native playlist storage and validation, current React directory, authorized live player. |
| 57–58 | Arabic resolution progress and expiry | Scoped events with current selection ID; discard outdated callbacks. |
| 59–63 | MDBList calls, quotas and cache; IMDb operations and cache | Typed provider clients, credentials, cache policy and failure classification. |
| 64–74 | Version, guest fullscreen and window state | Package metadata, foreground player and Android input/lifecycle. |
| 75–80 | Block statistics, notifications, quit and player stop | Truthful TV diagnostics, supported notification flows and resource release. |
| 81–89 | Cache and download sizes, clear cache, read and seek, caption commands | Storage accounting and capabilities of the active player. |
| 90–98 | User state, log controls, watch-data reset, download deletion, app reset | Room transactions, scoped logs and independent confirmed reset operations. |
| 99–107 | Subtitle search, content, sidecars, Wyzie access and secure settings | Native provider operations, safe subtitle handling, Keystore-backed secrets and status-only access. |
| 108–113 | Separate PiP window and guest identifiers | TV-compliant in-app controls; no system media PiP. |
| 114–123 | Window chrome, platform information, duration and zoom | Remove desktop chrome; provide TV capabilities, media metadata and display preferences. |
| 124–128 | Desktop package format, installation and update progress | TV distribution channel and package version. Omit desktop installer execution. |
| 129–134 | Scheduled backup preferences, execution, requests and release images | Valid destination grants, startup eligibility checks and TV-specific release information. |
| 135–136 | Discord presence | Explicitly unavailable unless an approved equivalent is implemented. |

Also audit code outside the bridge: `index.js` session setup, `src/ipc/webviewGuard.js`, guest event handlers, direct `fetch` calls, `window` listeners, `localStorage`, `document.fullscreenElement`, file dialogs, keyboard shortcuts, `executeJavaScript`, `<webview>` and `getWebContentsId`. The TV release must exercise real adapters even when an optional chain would otherwise suppress an error.

## 18. Official references

Use the linked Android and Google Play documentation to resolve implementation details. Check live policy and SDK requirements again when selecting versions and before submission. Product-specific values in this plan come from the source baseline; proposed thresholds and schedules require pilot validation.

| Topic | Primary references |
| --- | --- |
| TV manifest and quality | [Create and run a TV app](https://developer.android.com/training/tv/start/start) · [TV app quality, including TV-PS, TV-WB, TV-ME and TV-G6](https://developer.android.com/docs/quality-guidelines/tv-app-quality?hl=en) |
| Remote and playback UX | [TV navigation](https://developer.android.com/training/tv/get-started/navigation) · [Playback controls](https://developer.android.com/training/tv/playback/controls) · [TV accessibility](https://developer.android.com/training/tv/accessibility) · [TV multitasking](https://developer.android.com/training/tv/start/multitasking) |
| WebView integration | [Local content](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content) · [Native messaging](https://developer.android.com/develop/ui/views/layout/webapps/native-api-access-jsbridge) · [Bridge security](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges) · [Renderer recovery](https://developer.android.com/develop/ui/views/layout/webapps/managing-webview) |
| Playback | [Media3 setup](https://developer.android.com/media/media3/exoplayer/hello-world) · [Surfaces](https://developer.android.com/media/media3/ui/surface) · [Media sessions](https://developer.android.com/media/media3/session/control-playback) · [Audio focus](https://developer.android.com/media/optimize/audio-focus) · [Supported formats](https://developer.android.com/media/media3/exoplayer/supported-formats) · [DRM](https://developer.android.com/media/media3/exoplayer/drm) |
| Offline and background work | [Media3 downloads](https://developer.android.com/media/media3/exoplayer/downloading-media) · [Transfer options](https://developer.android.com/develop/background-work/background-tasks/data-transfer-options) · [Foreground service types](https://developer.android.com/develop/background-work/services/fgs/service-types) · [Foreground timeouts](https://developer.android.com/develop/background-work/services/fgs/timeout) · [WorkManager](https://developer.android.com/develop/background-work/background-tasks/persistent) |
| State and access | [Room](https://developer.android.com/training/data-storage/room) · [Keystore](https://developer.android.com/privacy-and-security/keystore) · [Document access](https://developer.android.com/training/data-storage/shared/documents-files) · [App-specific storage](https://developer.android.com/training/data-storage/app-specific) · [Auto Backup](https://developer.android.com/identity/data/autobackup) |
| Performance | [TV memory limits](https://developer.android.com/training/tv/playback/memory) · [WebView memory](https://developer.android.com/develop/ui/views/layout/webapps/manage-webview-memory) · [16 KB compatibility](https://developer.android.com/guide/practices/page-sizes) |
| Packages and updates | [ADB](https://developer.android.com/tools/adb) · [Android app signing](https://developer.android.com/studio/publish/app-signing) · [bundletool](https://developer.android.com/tools/bundletool) · [Android developer verification](https://developer.android.com/developer-verification) |
| Google Play | [TV distribution](https://developer.android.com/training/tv/publishing/distribute) · [Target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en) · [Intellectual property](https://support.google.com/googleplay/android-developer/answer/9888072?hl=en) · [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) |
