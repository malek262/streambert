# Streambert for Android TV — engineering notes

This tree is the desktop app plus an Android TV host. The React app is the
same app; what changes is the process around it.

## How it is put together

```text
TV launcher → MainActivity
                ├─ WebView (packaged React app, https://appassets.androidplatform.net)
                │    ├─ <video>/hls.js for the app's own player page
                │    └─ <iframe> guests for provider pages
                │         ↕ tv/guest-agent.js, injected into every frame
                ├─ Bridge: JSON messages, main frame + packaged origin only
                ├─ Native HTTP (OkHttp) for the ported src/ipc modules
                ├─ Loopback player server (127.0.0.1) for resolved streams
                ├─ Keystore-backed credentials, user-state file, log file
                └─ Remote cursor for guest pages that need a pointer
```

Three decisions carry the design:

1. **The main process runs inside the WebView.** `tv/main-process.js`
   registers the unchanged `src/ipc/*` modules against a fake `ipcMain`, with
   node/electron shims (`tv/node/*`) on top of the native bridge. The Arabic,
   HiAnime, EmbedWave, MDBList, IMDb, subtitle and IPTV logic is the desktop
   code, not a rewrite, so it behaves the same.
2. **Electron's `<webview>` becomes an `<iframe>` guest.** The providers are
   built to be framed; the native host injects `tv/guest-agent.js` into every
   frame (including nested cross-origin ones), which is how the shell reads
   the provider's `<video>`, seeks it and switches its captions. The React
   player chrome (subtitle overlay, skip controls, autoplay, source picker)
   stays exactly where it was.
3. **The app's own player page is served by a native loopback server**, the
   same contract as the desktop's local node server: `/player` renders the
   page, `/proxy` streams the media with the per-source headers, and HLS
   playlists are handed back to the shell for rewriting.

## What was deliberately dropped

| Area | Why |
| --- | --- |
| Downloads | The owner asked for it. The bridge members return typed "unsupported", the page, the sidebar entry, the modals and the settings section are gated on `capabilities.downloads`. |
| Picture-in-picture, window chrome, updates, Discord, desktop player launch, local file browsing | Desktop-only. They are stubbed, never reachable from the TV UI. |
| Media3/ExoPlayer | Playback stays in the WebView so the existing player UI, subtitles and autoplay work unchanged. Swapping in ExoPlayer later only means implementing the same bridge members against a native player. |

## Provider framing (measured, 21 Dec 2026)

`curl` against the embed URLs the app builds, with a desktop user agent:

| Provider | Status | Framing |
| --- | --- | --- |
| bingeapi, vidsrc, vidsrcpk, vidlink, vixsrc, vidfast, vidnest, devideosrc, nontongo, embedwave | 200 | No `X-Frame-Options`, so they can be framed |
| aether | 200 | `X-Frame-Options: DENY` — cannot be framed |
| vidrift | 403 | Bot check on the request itself |
| frembed, twoembed | 301/302 | Redirect not followed in this probe |
| autoembed | 404 | Path shape changed |

This is a header probe, not a playback test. Every provider still needs a real
device run before it can be called working.

## What has been verified

- `npm test` (the desktop baseline) passes in CI.
- The TV web bundle and the debug APK build from a clean checkout.
- On an Android TV emulator image (API 30, `android-tv`), the installed app
  loads the packaged shell, completes the bridge handshake and mounts the
  React app: `android/app/src/androidTest/.../SmokeTest.kt`, 2/2 passing.
- On a Google TV emulator (`sdk_google_atv64_x86_64`), driven over the WebView
  debugger:
  - the title-resolved sources answer exactly as the desktop resolver does for
    the same title: Akwam (mp4) and Shahid4u (m3u8) resolve and play through
    the app's own player, and the providers that have no match for a title
    report the same "No playable stream found" as the desktop does;
  - the desktop's ad/tracker blocklist blocks guest requests (a guest frame to
    a listed host and a real provider page both raise the blocked counter),
    while the app's own traffic stays untouched;
  - the TMDB token survives a restart through the Android Keystore.

## Known gaps

- **No physical TV has been used.** Everything device-dependent (readability
  from the sofa, WebView video decoding, memory, remote feel) is unverified.
- **Foreign providers have not been played end to end.** Their guest documents
  load and their ad requests are blocked, but playback inside a guest frame
  still needs a device run.
- **aether cannot be framed** and has no fallback viewer yet.
- **Guest pages that need a pointer** rely on the remote cursor; the cursor
  only exists while the guest frame has focus.
- **IPTV file import** returns "cancelled": the storage picker is not wired.
- **Scheduled backups** and **Wyzie key redemption** are unsupported.
- The in-renderer main process runs on the WebView's main thread, so a slow
  resolver can jank the UI. Moving it to a worker is a follow-up.

## Building

```bash
npm ci
npm test              # desktop baseline
npm run build:tv      # main-process bundle + React shell into build/tv-web
gradle -p android :app:assembleDebug
```

CI does the same on every push (`.github/workflows/tv-build.yml`) and runs the
instrumented smoke test on an Android TV emulator image
(`.github/workflows/tv-emulator.yml`).
