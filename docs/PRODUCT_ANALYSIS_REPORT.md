# Streambert (fork) — Product, Architecture & Competitive Analysis

**Original review:** 2026-12-07. **Latest follow-up:** 2026-12-13 (§11.16).
**Original scope:** branch `feat/player-sources`, working tree clean, 102 files / +22,755 lines versus `origin/main` (upstream `truelockmc/streambert`). Sections 1–10 and the appendices describe that baseline unless noted; §11 records subsequent changes.
**Method:** static read of the full renderer, main process, preload bridges, IPC modules, styles, tests and CI. No runtime profiling; performance statements are derived from request counts and code paths, not measurements.

---

## 1. Executive Summary

Streambert is an Electron desktop client that turns TMDB metadata plus third-party embed providers into a Netflix-shaped browsing and playback experience, with two differentiators that no mainstream product has: an anime pipeline (AniList + HiAnime resolver + AniSkip) and a title-resolved Arabic source tier (8 providers scraped in the main process). At the original review, the fork had added a real design system, MDBList ratings and curated lists, a filterable Discover surface, a grouped library, 21 playback sources, and a 20-file unit-test suite for the pure logic. Silent source failover was removed after the source audit; see §11.11.

The product is feature-rich but **its core promise — "continue where you left off" — is broken for the default source and 10 of 12 embed providers**: progress is recorded every 5 seconds but never applied as a seek, because the resume position is only passed to the async resolvers (HiAnime, Arabic). A second structural gap is that finishing an episode removes the series from Continue Watching instead of advancing it to the next episode (no "Next Up" logic anywhere in the codebase).

On the data side, all user state lives in `localStorage` behind a wrapper that **silently swallows write errors**, history is **hard-capped at 100 rows (one row per episode)**, and the caches that share the same 5 MB quota are large and unbounded in practice. Those three facts together are the biggest long-term risk: silent data loss, and a recommendation engine that degrades as history is truncated.

The recommendation system is not really a recommendation system. It is TMDB's `/recommendations` endpoint called for up to 8 recently engaged titles, round-robin interleaved, with watched titles filtered out. There is no scoring, no taste profile, no diversity control, no cross-row de-duplication and no explainability. It is a reasonable v1 and a clear v2 opportunity.

Security posture is decent for an Electron app that embeds pirated streaming sites (context isolation on, node integration off, sandboxed renderer by default, path validation for external players, host allowlist for updates, no telemetry), with four concrete holes: no `webview` attachment validation or permission handler, CSP/X-Frame-Options stripped from every player-session response, no checksum or signature verification for downloaded installers, and a predictable `/tmp` script path used to replace the AppImage.

**Three field-reported defects, confirmed in code** (added after the first review): Continue Watching cards on Home have no width constraint and are sized by their text, so a single card can span most of the row (B20); watched titles are never filtered out of the Hero or of any row except Recommended, and the Hero always shows the same first 8 trending movies (A8); and "Watched" and "History" are two independent models, so a title marked watched — manually or automatically — appears in the Watched tab with a checkmark while History has no row for it (A9).

**Verdict (original):** a strong, unusually broad v1 with an excellent theming and source layer. Fix the resume/next-up/storage trio and the security quartet, then invest in a real ranking layer and the discovery surfaces (Top 10, "Because you watched", hover preview, person pages) that competitors use to make browsing feel personal.

**Status:** the P0 set and most of P1 are implemented on `feat/player-sources`; §11 lists every finding with its state, the evidence that it changed, and what is deliberately left for P2.

---

## 2. Scope, Method & Assumptions

- **Competitor interpretation.** The brief named "Netflix, Jilefen, Liblix". I read these as **Netflix**, **Jellyfin** and **LibreFlix** (the Brazilian open-source independent-film platform), and added **Plex** and **Stremio** because they are the closest functional peers to this app (metadata-driven browsing, watchlist, continue watching, source/addon resolution). If "Liblix" meant a different product, section 8's LibreFlix column is the only part to re-check.
- **Evidence convention.** Every code claim cites `file:line`. Anything I could not confirm by reading code is marked *(unverified)*.
- **Not covered.** Legal/ToS risk of the scraping and embed providers (out of scope for a technical product review, but it is the single largest business risk), and real-device performance.

---

## 3. System Overview

### 3.1 Stack

| Layer | Choice | Notes |
|---|---|---|
| Shell | Electron 45 (`index.js`, 892 lines) | Single-instance lock, custom titlebar on Windows/Linux, `hiddenInset` on macOS |
| Renderer | React 18 + Vite 7, no router | Navigation is `page` + `selected` state with a `navStack` for Ctrl+Z back (`App.jsx:691-716`); pages lazy-loaded via `React.lazy` (`App.jsx:45-51`) |
| IPC | 17 CommonJS modules in `src/ipc/`, exposed through `contextBridge` in `preload.js` (239 lines) and `popout-preload.js` | ~60 channels |
| Playback | `<webview partition="persist:player">` for embed providers; app-owned HTML player with `hls.js` for resolved streams (`src/ipc/hianime.js:551-620`, `src/ipc/arabicPlayer.js:87-250`) | Pop-out window shares the player partition |
| Metadata | TMDB v3, MDBList, AniList GraphQL, Wikidata SPARQL (Kinopoisk IDs) | See Appendix A |
| Persistence | `localStorage` (all user state), `safeStorage`-backed JSON for API keys, JSON files in `userData` for downloads and backup settings | See Appendix B |
| i18n | i18next, 6 locales (en, de, es, fr, it, zh) | No Arabic locale despite 8 Arabic sources |
| Tests | `node --test`, 20 files, pure logic only | Runs only in the Linux CI job |

### 3.2 Data flow

```
TMDB ──► tmdbFetch (4-slot queue, 5 min cache) ──► rows / detail / discover / search
MDBList ─► main-process mdblist-call (disk cache, daily quota) ─► ratings + curated lists
AniList ─► anime metadata + season chain        Wikidata ─► Kinopoisk IDs (KinoHub)
                                  │
                     React state (App.jsx, 1618 lines)
                                  │
        localStorage  ◄───────────┴──────────►  safeStorage (keys)  /  userData JSON (downloads, backups)
                                  │
        <webview> player session ──► m3u8/vtt interception ──► built-in download engine (+ ffmpeg)
```

### 3.3 Process model and hardening

- Main window: `contextIsolation: true`, `nodeIntegration: false`, `webviewTag: true`, `backgroundThrottling: true`, spellcheck off; `sandbox` is not set, so it relies on Electron's default (sandboxed since v20) (`index.js:545-570`).
- Low-RAM mode is on by default: renderer heap capped at 256 MB with `--expose-gc`, network service in-process, 80 MB disk cache, `renderer-process-limit=3`, plus manual `gc()` calls after navigation and on player stop (`index.js:17-33`, `App.jsx:697-715`, `index.js:704-731`). This is aggressive; a 256 MB heap with several webviews and image-heavy shelves is a plausible OOM source *(unverified without runtime data)*.
- Player session strips `X-Frame-Options` and `Content-Security-Policy` from **every** response (`index.js:418-426`) so embeds can be framed; ~230 host patterns are blocked (`index.js:55-291`), YouTube ad patterns are blocked in a separate trailer partition, downloads are blocked via `will-download`, and m3u8/vtt requests are intercepted and forwarded to the renderer with their Referer/Origin/UA captured (max 50 entries) so the external player can replay them (`index.js:456-534`).
- Popups are denied, with a deliberate hidden "stub window" exception for two Vidrift hosts whose players refuse to start when `window.open()` returns null (`index.js:354-398`).

---

## 4. Feature Inventory

| Surface | What exists today |
|---|---|
| **Home** | Hero slider (8 trending movies, 6.5 s autoplay, pause on hover/focus, keyboard + swipe, segment indicators, right-hand poster); user-configurable rows: Recommended, Continue Watching, Trending Movies, Trending Series, Top Rated, 5 Korean shelves, 12 genre shelves (hidden by default), 13 curated MDBList lists (4 visible), plus custom MDBList rows; reorder/rename/show/hide/remove; two view modes (grid of 2 filled rows, or legacy carousel) |
| **Detail (movie/TV)** | Backdrop hero, poster, IMDb/MDBList headline rating + multi-source rating strip, year/runtime/language/certification, progress bar with time label, Play/Trailer/Save/Mark watched/Not started/Back, overview, genre tags, inline cast, "more like this" rail, collection rail (movies), season/episode picker with per-episode progress and watched marks, source picker grouped Arabic/Anime/Foreign, download modal, trailer modal, blocked-request stats |
| **Library** | 4 tabs (Watched, History, Continue, Watchlist); history grouped per title with series/movies/documentary filters and title+episode search; relative timestamps; context menus; watchlist manual order (drag in sidebar) or sort by title/rating/year |
| **Discover** | Filter builder (genres any/all, origin country, language, watch providers + region + monetization, networks, vote average/count ranges, release-date range, runtime range, released-only, adult), 7+ presets, server-side TMDB paging with backfill, list mode with client-side filtering and 20+ sort keys, "View all" from any home row |
| **Search** | Global modal (Ctrl+F), `/search/multi`, 380 ms debounce, 12 recent searches, people filtered out |
| **Player** | 21 sources at the original review, per-source capability flags (progress via postMessage / frame query / direct JS, sandbox, accent colour, subtitle language, download/subtitle support), quality guard against provider resets, autoplay-next with countdown, AniSkip intro/outro for anime, pop-out window, gamepad navigation, provider subtitle language mapping. Silent failover was removed after the audit (§11.11); see §11.12 for native EmbedWave and the separate IPTV route. |
| **Downloads** | Built-in engine (parallel HLS segments or byte ranges, AES-128, init maps, separate audio, resume, container sniffing, MP4 remux when ffmpeg exists), headers replayed from the player, subtitle sidecars, optional external `vid-dl-cli`, open in mpv/VLC at a saved position, prune missing files at startup |
| **Subtitles** | In-player `.vtt` capture, SubDL/Wyzie search and download, per-file management on the Downloads page |
| **Platform** | 6 themes + custom, 6 accent colours, font-size zoom, compact mode, reduce-animations, gamepad navigation, Discord Rich Presence, keyboard shortcuts modal, scheduled backups, in-app updater (GitHub/Codeberg), new-episode check for watchlist series, OS notifications, offline detection |

---

## 5. Backend & Data Layer

### 5.1 IPC surface

`preload.js` exposes ~60 functions. The important ones and their validation status:

| Channel | Purpose | Validation |
|---|---|---|
| `secure-store-get/set` | API keys via `safeStorage` | key/value unchecked; base64 fallback when OS encryption is unavailable (`src/ipc/storage.js:49-61`) |
| `start-download`, `cancel-download` | built-in download engine | URL restricted to http(s), folder must exist, file name sanitized, every response validated as media (`src/ipc/downloads.js`, `src/ipc/downloader.js`) — good |
| `run-download`, `check-downloader` | spawn `vid-dl-cli` (optional engine) | array args, no shell — good |
| `open-path-at-time` | launch mpv/VLC with `--start` and `--sub-file` | path validated against extension allowlist; header values stripped of control characters (`src/ipc/player.js:136-209`, `63-64`) — good |
| `open-external` | `shell.openExternal` | protocol restricted to http/https (`src/ipc/downloads.js:817-824`) — good |
| `open-path`, `file-exists`, `scan-directory` | filesystem helpers | **no path validation**; `open-path` reaches `shell.openPath`/`showItemInFolder` |
| `perform-scheduled-backup` | write JSON to a user-chosen directory, prune old backups | path not validated (`src/ipc/storage.js:202-258`) |
| `open-pip-window` | load an arbitrary URL in a BrowserWindow | URL unchecked beyond `about:blank` (`index.js:757-841`) |
| `download-and-install-update` | download + execute installer | origin/path allowlist, **no checksum or signature** (`src/ipc/player.js:21-53`, `662-766`) |
| `mdblist-call`, `mdblist-quota`, `mdblist-clear-cache` | MDBList proxy with disk cache and quota | op/args unchecked in the renderer-facing wrapper *(unverified in depth)* |
| `resolve-hianime`, `resolve-arabic-source`, `list-arabic-episodes`, `set-arabic-player-video`, `set-player-video` | scraping/resolution | title/episode inputs come from TMDB data |
| `query-video-progress` | read `<video>` state from a WebContents (incl. nested frames) | webContents id from renderer |
| `reset-app`, `clear-watch-data`, `delete-all-downloads`, `clear-app-cache` | destructive maintenance | confirmed in UI only |

### 5.2 Storage

Three stores, no migration framework:

1. **`localStorage`** — everything except secrets: `saved`, `savedOrder`, `progress`, `watched`, `watchedItems`, `history`, `continueDismissed`, home layout, settings, and caches (`ratingsCache`, `mdblistRatingsCache`, `similarCache`, `mediaMetaCache`, `anilistCache`, `episodeGroupCache`, `trendingCache`, `dlTime_*`, `dlDur_*`). Writes are `try { setItem } catch {}` (`src/utils/storage.js:20-24`).
2. **Secure store** — TMDB, SubDL and Wyzie keys in `userData/secure-store.json`, encrypted with `safeStorage`; a plaintext migration file (mode 0600) is written before an AppImage is replaced and re-encrypted on next start (`src/ipc/storage.js:63-126`).
3. **`userData` JSON** — downloads registry, scheduled-backup settings, block stats.

### 5.3 Caching

| Cache | Where | TTL | Bound |
|---|---|---|---|
| TMDB responses | memory | 5 min | 80 entries, stale-only eviction (`src/utils/api.js:53-155`) |
| Trending | localStorage | 30 min, language-keyed | 1 entry |
| Age ratings | localStorage | 7 days | none |
| MDBList ratings | localStorage | 7 days | 3000 entries (`src/utils/mdblist.js:36-39`) |
| Similar/recommendations | localStorage | 7 days | 300 entries, LRU by timestamp |
| AniList, episode groups | localStorage | 7 days | stale-evicted on load |
| Media metadata | localStorage | ~1 month | *(unverified)* |

Concurrency is handled in three independent places: a global 4-slot TMDB queue (`api.js:65-110`), per-hook worker pools (ratings 4, genre backfill 3, watched resolution 3, MDBList hydration 6), and batch endpoints for MDBList (200 ids per media batch, 10 per per-source fallback).

---

## 6. Algorithms & Techniques Actually Used

### 6.1 Home composition

1. **Layout resolution** (`src/utils/homeLayout.js:266-306`): built-in rows plus custom rows, minus removed ids; saved order is filtered to known ids and unknown new rows are appended; visibility falls back to `defaultVisible`.
2. **Capacity** (`src/utils/shelfLayout.mjs`): columns from measured content width with card width clamped to 150-210 px and 2-10 columns; each shelf renders exactly `columns × 2` cards so no orphan card appears. `needed = capacity.count + 2` (`HomePage.jsx:49`).
3. **Row loading** (`src/utils/useHomeRows.js`): `fetchReleased` pages up to 3 times, drops unreleased titles, de-duplicates by `media_type:id`, and stops when `needed` items are collected. Trending and Top Rated come from TMDB lists (Top Rated interleaves movies and TV). MDBList rows fetch the whole list in one request (`max(needed × 3, 60)` items), filter by media type, then enrich missing artwork/localized titles from TMDB (7-day cache).
4. **Continue Watching** (`App.jsx:1073-1095`): history rows that are not watched, have `2 < progress < 98`, and (for TV) carry season+episode; sorted by `watchedAt` desc; de-duplicated to one row per show; dismissed titles removed. Rendered as 16:9 cards, capped at 20.
5. **Hero** (`HeroCarousel.jsx`): first 8 trending movies with a backdrop; only `active ± 1` slides are mounted; the next backdrop is preloaded; autoplay pauses on hover and focus.
6. **Watched filtering**: applied only inside the `recommended` row and Discover's recommended category. The Hero and every other row ignore the watched map, which is why watched titles keep reappearing (A8).

### 6.2 Recommendation

```
seeds      = up to 8 distinct history titles from the last 30 days,
             preferring entries with progress ≥ 15% or a watched flag
             (fallback: most recent opened titles, so a new user still gets a row)
per seed   = TMDB /{type}/{id}/recommendations, else /similar
merge      = round-robin interleave by index across seed groups
post-filter= drop unreleased, drop titles already in history
```

There is **no scoring function, no weighting by engagement, no diversity or novelty control, no cross-row de-duplication, and no explanation string** in the home row. Discover's "recommended" category re-implements the home logic and cannot paginate (page 1 per seed, `DiscoverPage.jsx:418-455`).

The detail-page shelf ("More like this") now leads with IMDb's own list and
fills the tail with TMDB — see §11.8. The home row keeps the interleave above.

### 6.3 Other techniques

- **Discover model** (`discovery.mjs`, `discoveryModel.mjs`): filters are normalised (numeric clamping, genre separator semantics for AND/OR, provider pipe-joining, date normalisation) and mapped to TMDB query parameters; `releasedOnly` injects today's date as an upper bound; unreleased titles are dropped client-side with backfill paging.
- **Client-side sorting** (`mediaSort.mjs`): stable sort with nulls pushed to the end; sort keys are only offered when at least one item carries a value (`availableSorts`).
- **Grouping**: history folds into title groups with seasons sorted newest-first (`historyGroup.mjs`); watched flags are rebuilt from three sources — records, history rows, and bare keys resolved against TMDB (`watchedGroup.mjs`).
- **Title matching**: normalised token/similarity heuristics for Arabic providers (`src/ipc/arabicMatch.js`, `arabicTitle.js`, `titleMatch.mjs`), all unit-tested.
- **Progress tracking**: 5 s polling through three paths in priority order — provider `postMessage` events, main-process frame query, direct `executeJavaScript` — with a "provider reset" guard that seeks back once (8 s cooldown) and skips the save, plus auto-mark-watched when remaining time ≤ threshold (default 20 s) (`MoviePage.jsx:779-889`).
- **Legacy failover**: `getNextSourceId` walks the remaining sources of the current group, then later groups, and never wraps. The player pages no longer use it; they show the failure instead (§11.11).

---

## 7. Frontend, Design System & UX

**What is good.** A real token system exists (`:root` colours, type scale, spacing, radii, elevation, motion durations and easing — `global.css:50-103`), with 6 themes plus a custom editor, 6 accent presets, zoom-based font sizing, compact mode and a reduce-animations toggle, and `prefers-reduced-motion` is honoured in CSS (`global.css:798`). Cards follow a disciplined anatomy: 2:3 poster, title, one meta line, at most three persistent overlays in fixed corners (rating on a scrim, progress on the bottom edge, watched top-left) and a hover/focus-only menu (`MediaCard.jsx:8-16`). Shelves are grid-based with measured columns; rails have edge-gradient chevrons that only appear when scrollable; skeletons exist for shelves. Keyboard and gamepad navigation are first-class (`useGamepadNav`, `gamepadSpatialNav.js`).

**What is weak.**

- **Continue Watching cards are content-sized on Home.** `.cw-card` has no width in the rail, so a long title or `S1 · E2 — Episode Name` line stretches a single card across the row (B20). *Fix:* `.rail-track > .cw-card { flex: 0 0 300px; width: 300px; min-width: 0; }`, `overflow: hidden` on `.cw-card__info`, ellipsis on the meta line, and ideally a width derived from `measureColumns` so the row aligns with the shelf grid.
- **No hover preview or trailer anywhere.** Netflix-style hover expansion (trailer, match, quick actions) is the single biggest "feels modern" gap; the trailer key is already available on detail pages.
- **Hero is thin and duplicated.** Both CTAs call the same handler (`HeroCarousel.jsx:151-156`), the hero is movies-only, and it shows the same titles as the "Trending Movies" row directly below it.
- **No ranked row, no "because you watched", no episode thumbnails.** Continue Watching shows `S1 · E2 — name` as text; competitors show a next-episode thumbnail and a "next up" affordance.
- **Errors are invisible.** A failed row disappears (`HomeRow.jsx:125`); a failed trending fetch leaves a blank home (`App.jsx:567`).
- **Accessibility gaps.** Hero autoplay ignores reduced-motion (`HeroCarousel.jsx:51-55`); the card context menu is not clamped to the viewport, has no `role="menu"`, and is not keyboard navigable; light theme will show hard-coded black scrims in several places *(partially verified)*; there is no RTL support and no Arabic locale.
- **State architecture.** All global state lives in `App.jsx` (1618 lines) and flows down as props. Every 5-second progress tick re-renders the whole tree; there is no context, store, or selector layer.
- **No list virtualization** anywhere; library and discover grids render every item.

---

## 8. Competitive Benchmark

### 8.1 How the peers handle the same jobs

| Job | Netflix | Jellyfin | Plex | Stremio | LibreFlix |
|---|---|---|---|---|---|
| Hero | Full-bleed billboard, muted autoplay trailer, title logo art, Play + More Info | Library-first; no billboard by default | Spotlight hub with artwork and quick actions | Board (continue + new episodes) | Simple catalog header |
| Rows | ~40 rows × up to 75 titles, each from one algorithm; page generation picks and orders rows | My Media, Continue Watching, Next Up, Recently Added, Live TV; per-user toggles | On Deck, Up Next, Recently Added, Recommended, Discover hubs | Continue Watching, New Episode, catalog rows from addons | Curated genre/documentary sections |
| Personalisation | Personalised video ranker, Top-N ranker, video-video similarity, trending, continue-watching ranker, row ordering, artwork selection, context (device/time), A/B tested | Server-side suggestions; mostly library-driven | Ratings + watchlist + friends feed recommendations | Addon-provided recommendations; Trakt lists | Editorial curation, collaborative submissions |
| Continue watching | Progress bar, next episode, resume, "next episode" button | Continue Watching + Next Up as separate sections | On Deck / Up Next | Board with resume | n/a |
| Sync | Account, profiles, My List, ratings | Server-side user data, any client | Unified Watchlist across devices, watch stats | Optional account sync for library/history | No account required |
| Playback | Skip intro, speed, audio/subtitle pickers, PiP | Intro skip, chapters, trickplay, SyncPlay | Extras, related, chapter markers | Addon streams, subtitle addons | Simple play flow |
| Discovery extras | Top 10 with rank numerals, New & Popular, match % | Genres, studios, actors, collections | Discover across services, watchlist from any service | Calendar of upcoming episodes, search across addons | Community submissions |

### 8.2 Capability matrix

Legend: ✓ present · ◐ partial · — absent

| Capability | Streambert | Netflix | Jellyfin | Plex | Stremio |
|---|---|---|---|---|---|
| Hero with video preview / logo art | — | ✓ | — | ◐ | — |
| Top 10 ranked row | — | ✓ | — | ◐ | — |
| Continue Watching with resume | ◐ (records progress; no resume on embed sources) | ✓ | ✓ | ✓ | ✓ |
| Next Up / next episode | — | ✓ | ✓ | ✓ | ✓ |
| "Because you watched X" explainability | — | ✓ | — | ✓ | ◐ |
| Personalised ranking / match score | — | ✓ | ◐ | ✓ | ◐ |
| Cross-row de-duplication | — | ✓ | ✓ | ✓ | ✓ |
| Watchlist | ✓ (local) | ✓ (synced) | ✓ (server) | ✓ (synced) | ✓ |
| Cross-device sync | — | ✓ | ✓ | ✓ | ◐ |
| Profiles / parental controls | ◐ (age-limit badge blocks Play, no PIN, no profiles) | ✓ | ✓ | ✓ | ◐ |
| Upcoming / calendar | ◐ (new-episode notification for watchlist only) | ✓ | ◐ | ✓ | ✓ |
| Person / actor pages | — | ✓ | ✓ | ✓ | ◐ |
| User ratings / favourites | — | ✓ | ✓ | ✓ | ✓ |
| Aggregated critic ratings | ✓ (MDBList, strong) | ◐ | ◐ | ✓ | — |
| Search: people, filters, pagination | ◐ (no people, page 1 only) | ✓ | ✓ | ✓ | ✓ |
| Customisable home rows | ✓ (stronger than most) | — | ◐ | ◐ | ◐ |
| Downloads / offline | ✓ | ✓ | ✓ | ✓ | ◐ |
| Skip intro | ◐ (anime only, AniSkip) | ✓ | ✓ | ✓ | ◐ |
| Speed / chapters / track pickers | — (provider controls) | ✓ | ✓ | ✓ | ◐ |
| Anime pipeline | ✓ (differentiator) | ◐ | ◐ | ◐ | ◐ |
| Non-English source tier | ✓ (8 Arabic providers) | ◐ | — | ◐ | ◐ |
| Privacy: no account, no telemetry | ✓ | — | ◐ | — | ✓ |

**Positioning read.** Streambert wins on privacy, customisation, ratings aggregation, anime and Arabic content. It loses on everything that makes browsing feel personal (ranking, explainability, next-up), on continuity (sync, resume), and on in-player control. The gap is mostly *product logic*, not platform capability — the metadata and sources are already there.

---

## 9. Findings

### 9.1 Must-have (P0) — missing or broken

**A1. Continue Watching cannot resume on the default source or any embed provider.**
`startTime` is passed only to the HiAnime and Arabic resolvers (`MoviePage.jsx:480,509,552,610`; `TVPage.jsx:870,899,941,1001`). `getSourceUrl` has no position parameter (`playerSources.mjs:353-402`), and nothing seeks the embed player's `<video>`. Progress is written every 5 s (`MoviePage.jsx:866-869`) and shown on cards, so the UI promises a resume the player cannot deliver.
*Fix:* after `loadedmetadata`, seek through the same three progress paths (postMessage / frame query / `executeJavaScript`), with a "Resumed at mm:ss" toast and a silent fallback; treat `dlTime_<key>` as the single source of truth.

**A2. Finishing an episode deletes the series from Continue Watching; there is no Next Up.**
`inProgress` keeps only rows that are unwatched with `2 < pct < 98` (`App.jsx:1073-1095`), and auto-mark-watched fires near the end (`MoviePage.jsx:871-880`). No next-episode computation exists anywhere. Netflix, Jellyfin, Plex and Stremio all advance instead of removing.
*Fix:* compute the next episode from cached season data, keep the show in the row until the season is finished or the user dismisses it, and label the card "Next: S1E2".

**A3. Silent data loss on storage quota.**
Every write goes through `storage.set`, which swallows exceptions (`storage.js:20-24`). The same 5 MB quota holds history, watchlist, progress, watched flags, `dlTime_*` keys and five caches (MDBList ratings alone is capped at 3000 entries). A `QuotaExceededError` disappears without a trace.
*Fix:* a storage layer that measures usage, evicts caches LRU-first, writes user data to a main-process JSON file atomically, and surfaces a visible error when a write fails.

**A4. History is capped at 100 rows, one per episode.**
`App.jsx:923` (`slice(0, 100)`). A single long series can consume the whole budget; older titles vanish from the library and from the recommendation seeds.
*Fix:* store history as title → episodes (cap by titles and age), keep aggregates for the library, and migrate existing rows.

**A5. Update installers are executed without integrity verification.**
Assets are fetched from an allowlisted origin and path (`player.js:21-53`) but never checksummed or signature-checked, then run via `pkexec dpkg -i`, `apt install -y`, `pamac-installer`, direct `spawn`, or `hdiutil attach` (`player.js:662-766`). The AppImage replacement writes and executes a script at a predictable path in `os.tmpdir()` (`player.js:667-682`), which any local user can pre-create or symlink.
*Fix:* verify a SHA-256 manifest (or move to `electron-updater` with signature checks), write the helper script into `userData` with `O_EXCL` and 0700, and prefer OS-verified package installation.

**A6. Home failures are invisible.**
`useHomeRow` returns an `error` that `HomeRow` never reads, and an empty row renders nothing (`HomeRow.jsx:125`); `fetchTrending` swallows all errors (`App.jsx:567`). A TMDB outage yields a blank page with no explanation and no retry.
*Fix:* per-row error state with retry, a global connectivity banner, and last-known-good cache fallback.

**A7. Webview attachment and permissions are not hardened.**
`will-attach-webview` only triggers lazy session setup (`index.js:590-597`); it does not validate `src` or strip dangerous `webPreferences`, and no `setPermissionRequestHandler` exists, so player pages can request camera, microphone, geolocation and notifications. The player session removes CSP and X-Frame-Options from every response (`index.js:418-426`).
*Fix:* in `will-attach-webview`, delete `nodeintegration`, `allowRunningInsecureContent`, `webSecurity` and friends, allowlist host patterns, and deny all permission requests by default.

**A8. Watched titles are never filtered out of the Hero or of any row except Recommended.**
The Hero receives trending movies filtered only by `isUnreleased` (`HomePage.jsx:44-47`) and takes the first 8 with a backdrop (`HeroCarousel.jsx:21-27`); it has no access to the watched map at all. In the rows, the watched filter exists only in the `recommended` branch (`useHomeRows.js:180-218`); `trendingMovies`, `trendingTV`, `topRated`, `discover` and `mdblist` branches filter nothing (`useHomeRows.js:81-175`). Discover filters watched only in its "recommended" category (`DiscoverPage.jsx:446-452`), and Search does not (`SearchModal.jsx:44-46`). The card still renders the watched badge (`MediaCard.jsx:48-53,134-138`), so the user sees a green check on titles that keep coming back. Because trending is cached for 30 minutes (`App.jsx:535-549`) and TMDB's weekly trending barely moves, the same Hero titles reappear on every launch.
*Nuance:* the app writes per-episode keys (`tv_<id>_s<season>e<episode>`), while a series card computes `tv_<id>` unless season and episode are present (`MediaCard.jsx:48-52`) — so a fully watched series usually shows **no** badge in rows, while movies do. The badge and the filtering are both inconsistent.
*Fix:* exclude watched movies and completed series from the Hero and from every row by default, with a "Hide watched" setting and a dimmed state as the alternative; add a per-title "hide from Home" action; and stop letting the Hero be a fixed top-8 slice (rotate within the top 20, mix in TV, or prefer unwatched titles).

**A9. "Watched" and "History" are two independent models that disagree.**
History is written **only on play**: `handlePlay` for movies (`MoviePage.jsx:891-896`) and `playEpisode` for TV (`TVPage.jsx:1809-1829`). Watched flags, by contrast, are written from at least six places that never touch history: the card context menu (`MediaCard.jsx:210`), the detail-page button (`MoviePage.jsx:1090-1094`), the player button (`TVPage.jsx:2068`), the episode menu (`TVPage.jsx:2912`), the season menu (`TVPage.jsx:1357-1377`) and the Downloads page. Auto-mark at the end of playback is worse: it calls `onMarkWatched(key)` **without an item** (`MoviePage.jsx:879`, `TVPage.jsx:1677`), so `markWatched` writes the flag and then returns before storing the metadata record (`App.jsx:954-985`, early return at line 961) — the Watched tab has to resolve the title from TMDB and has no timestamp. Two more paths produce the same asymmetry silently: `historyEnabled === false` makes `addHistory` return early while flags keep being written (`App.jsx:883-886`), and the 100-row history cap (A4) can evict the history row of a title that is still flagged watched.
*Symptom:* start a series, watch or mark one episode, and the Watched tab shows it with a checkmark while History has nothing.
*Fix:* one event model — a single `watchEvent` store (title, season, episode, timestamp, source: `played` | `marked` | `auto`) from which both tabs are derived; every mark path writes an event with the item attached; auto-mark passes the episode object; "watched" becomes derived state rather than a parallel flag map; and when history is disabled the UI must say so instead of showing a Watched tab that history does not back.

### 9.2 Implemented but incomplete or incorrect

| # | Finding | Evidence | Impact |
|---|---|---|---|
| B1 | Hero "Watch Now" and "More Info" do the same thing; hero is movies-only and duplicates the Trending Movies row | `HeroCarousel.jsx:151-156`; `HomePage.jsx:44-47`; `App.jsx:552` vs `useHomeRows.js:132` | Wasted primary CTA, repeated content on the first screen |
| B2 | Top Rated row mixes movies and TV, but "View all" opens a movie-only category | `HomeRow.jsx:76-82` | Broken navigation contract |
| B3 | Recommendation logic has no scoring, diversity, cross-row de-duplication or explanation; equal weight for weak and strong seeds; cold start falls back to "recently opened" | `useHomeRows.js:38-77,177-219` | The row is generic; the same title can appear in three rows |
| B4 | Two sources of truth for progress (`progress` % and `dlTime_<key>` seconds) can drift; `dlTime_*` keys are never pruned (`clearAppCaches` only removes `dlDur_*`) | `MoviePage.jsx:866-869`; `storage.js:213-215` | Unbounded localStorage growth, inconsistent resume |
| B5 | Auto-mark-watched uses "remaining ≤ 20 s" instead of a percentage; `watched` never clears `progress` | `MoviePage.jsx:871-880`; `App.jsx:954-985` | Short titles mis-marked; stale percentages reappear when un-marked |
| B6 | `useRatings` falls back to `getApiKey()` from localStorage although the key lives in secure storage | `useRatings.js:78` | Dead path that silently yields no ratings |
| B7 | `needed` is part of the row effect signature, so every resize aborts and refetches all rows | `useHomeRows.js:245-280` | Request churn and visible flicker while resizing |
| B8 | Age ratings are fetched per item for every visible card on every row | `ageRating.js:121-164`; `HomeRow.jsx:46` | ~180 extra TMDB requests on a cold cache, serialised through a 4-slot queue |
| B9 | Card context menu is not clamped to the viewport, has no menu role, and is not keyboard navigable | `MediaCard.jsx:60-71,188-194` | Off-screen menus, a11y failure |
| B10 | Search drops people, uses page 1 only, caps at 12 results, and swallows errors | `SearchModal.jsx:44-50` | No actor/director discovery; indistinguishable empty vs failed |
| B11 | Discover model lacks keywords, people, companies, certification, release type, TV status/type; `DISCOVER_SORTS` export is movie-only while `getDiscoverSorts` handles TV | `discovery.mjs:27,130-151` | Weakest part of the discovery surface; footgun for callers |
| B12 | Watchlist "sort by rating" uses TMDB `vote_average` while cards display IMDb | `App.jsx:1103-1114` | Sort order contradicts the visible rating |
| B13 | Documentary filter depends on a genre backfill limited to 60 titles per session | `useHistoryGenres.js:5-6`; `historyGroup.mjs:53-59` | Filter counts wrong until backfill completes |
| B14 | Hero autoplay ignores `prefers-reduced-motion` | `HeroCarousel.jsx:51-55` | A11y regression for motion-sensitive users |
| B15 | Genre, network, provider, language and country lists are hard-coded | `discovery.mjs:33-128` | Drift when TMDB adds genres or providers; Discover is limited to 10 countries and 11 languages |
| B16 | Global state in one 1618-line component; every progress tick re-renders the tree | `App.jsx` | Jank during playback; hard to test |
| B17 | TV/anime season resolution (episode groups, AniList virtual seasons, failed-season fallback) lives in a 3122-line component | `TVPage.jsx:629-1146` | Correctness risk concentrated in one file; guarded by tests but hard to review |
| B18 | `open-path`, `file-exists`, `scan-directory`, `perform-scheduled-backup` and `open-pip-window` accept unvalidated paths/URLs | `downloads.js:799-854`; `storage.js:202-258`; `index.js:757` | Broadens the blast radius of any renderer compromise |
| B19 | No CSP on the app renderer; `approve` and `scripts` dependencies are unused; `hls.js` pinned to 1.5.17 | `index.html`; `package.json:26-33` | Supply-chain noise and no defence-in-depth for the renderer |
| B20 | **Continue Watching cards have no width in the home rail, so they are sized by their text.** `.cw-card` declares no width (`global.css:1845-1849`); rail children are `flex: 0 0 auto` (`global.css:4855-4858`) and only `.rail-track > .card` gets a width (`global.css:4860-4862`), while ContinueCard renders `.cw-card` (`ContinueCard.jsx:31`). The card therefore takes the max-content width of `.cw-card__title` and `.cw-card__meta`, both `white-space: nowrap` (`global.css:1953-1971`), and `.cw-card__art` is `aspect-ratio: 16/9` at 100% width (`global.css:1857-1863`) | One long title or `S1 · E2 — Episode Name` line makes a single card span most of the row; two cards look unbalanced; cards never match the 160 px poster cards below. The Library "Continue" tab is unaffected (`library-grid--wide` = `minmax(280px, 1fr)`, `global.css:1779-1781`) |

### 9.3 High-value improvements (P1)

1. **Recommendation v2.** Build a local taste profile from watch history (genre, keyword, cast, director, decade, language) with time decay and engagement weighting; score TMDB `recommendations` + `similar` + `discover` candidates; re-rank with MMR for diversity; exclude watched, dismissed and already-shown titles; label rows "Because you watched X" and "Top picks for you"; order rows by affinity. This is the highest-leverage change for perceived quality and needs no server.
2. **Row vocabulary.** Add a Top 10 row with rank numerals, "New & Popular", "Leaving soon"/"Coming soon" from `next_episode_to_air` (already fetched for watchlist series in `App.jsx:227-304`), and a "More like this" rail with a reason on detail pages.
3. **Hover preview and card quick actions.** Trailer preview on hover (keys already available), plus add-to-watchlist and mark-watched directly on the card.
4. **Person pages and keyword discovery.** Credits are already fetched (`useCredits`); add `/person/{id}` and `/person/{id}/movie_credits`, and keyword filters in Discover.
5. **Library depth.** Filters and sort on Watchlist and Watched, search across all tabs, bulk actions, export/import, and a "clear history" flow with confirmation.
6. **Performance.** Lazy-load rows with `IntersectionObserver`, virtualize library/discover grids, batch age ratings (or fetch them only for visible cards), and decouple `needed` from the refetch signature.
7. **Playback controls for app-owned players.** Speed, quality and audio-track selection for the hls.js players (HiAnime/Arabic), chapter markers, and a generic "skip 90 s" for embed providers where intro data does not exist.
8. **Engineering hygiene.** ESLint + Prettier + `tsc --checkJs` (or incremental TypeScript), CI gates for lint/typecheck/tests on all three platforms, a Windows build job, split `SettingsPage` (4674 lines), `global.css` (5517) and `TVPage` (3122), remove unused dependencies, and add component tests for `MediaCard`, `HomeRow`, `Shelf`, `HeroCarousel` plus IPC integration tests.
9. **Observability without telemetry.** A local rotating log file and a "export diagnostics" action; today `catch {}` is used in dozens of places, which makes support impossible.
10. **Docs and assets.** README project structure is stale (references `main.js` and `src/ipc/allmanga.js`), and `screenshots/` still shows the pre-redesign carousel UI.

### 9.4 Low priority / not recommended

- **Match percentage.** Without a real model, a fabricated percentage is worse than none. Ship explainable labels instead.
- **Collaborative filtering.** No user base; TMDB's recommendations already encode it. Local content-based scoring is enough.
- **A/B testing and telemetry.** Conflicts with the privacy positioning that is the app's main differentiator.
- **Social features** (friends, activity, comments) — Plex-style; out of scope for a privacy-first desktop app.
- **Generic IPTV playlist/API support and DVR** remain out of scope. The separate Live TV route is limited to NgoLiveTV's public guide and official player (§11.12).
- **Mobile and TV clients** — only viable after a sync server exists; a desktop-only scope is a legitimate choice.
- **Watch party / sync playback** — niche for a single-user desktop app.
- **Audio-track selection for embed providers** — not controllable; do not build UI that cannot work.
- **Light theme polish** — decide whether dark-only is the positioning; if light stays, it needs a full pass on scrims and gradients.

---

## 10. Prioritized Roadmap

| Phase | Items | Why now |
|---|---|---|
| **P0 — correctness & safety (1-2 weeks)** | A1 resume on embed sources · A2 Next Up · A3 quota-safe storage · A4 history model · A8 hide watched in Hero and rows · A9 unified watch-event model · B20 Continue card width · A6 visible error states · A7 webview/permission hardening · A5 update integrity | These are broken promises, silent-failure paths and visible defects on the first screen; each is a contained change |
| **P1 — product feel (3-5 weeks)** | Recommendation v2 with explainability · Top 10 / New & Popular / Because-you-watched rows · hover preview + card quick actions · hero rework (mixed movies+TV, trailer, distinct CTAs, no duplication) · person pages · library filters · lazy rows + virtualization | Closes the largest perceived gap versus Netflix/Plex/Jellyfin |
| **P2 — platform (6-10 weeks)** | Optional Trakt or TMDB account sync · profiles and parental PIN · in-player speed/quality/track controls · upcoming calendar · download queue (pause/resume/retry) · lint/typecheck/CI hardening and file decomposition | Expands retention and multi-device use; needs design decisions first |

---

## Appendix A — TMDB usage

**Used:** `/configuration` (key validation), `/trending/{movie,tv}/week`, `/movie/top_rated`, `/tv/top_rated`, `/discover/{movie,tv}`, `/movie/{id}?append_to_response=videos,images`, `/tv/{id}?append_to_response=videos,images`, `/movie/{id}/videos`, `/tv/{id}/videos`, `/tv/{id}/season/{n}`, `/tv/episode_group/{id}`, `/movie|tv/{id}/recommendations`, `/movie|tv/{id}/similar`, `/movie/{id}/credits`, `/tv/{id}/aggregate_credits`, `/movie/{id}/release_dates`, `/tv/{id}/content_ratings`, `/movie|tv/{id}/external_ids`, `/collection/{id}`, `/search/multi`, `/search/{movie,tv}`, `/find/{id}?external_source=imdb_id`, `/movie|tv/{id}`.

**Not used (available and relevant):** `account/*` (favourites, watchlist, rated, lists), `list/*`, `keyword/*` and `with_keywords`, `person/*` and `with_people`, `company/*`, `network/*`, `watch/providers` per title, `certification` lists, `genre/list` (hard-coded instead), `changes`, `reviews`, `translations`, `alternative_titles`, `trending/all`, `trending/person`.

## Appendix B — Storage keys and caches

User state: `saved`, `savedOrder`, `progress`, `watched`, `watchedItems`, `history`, `continueDismissed`, `homeRowOrder`, `homeRowVisible`, `homeRowLabels`, `homeCustomRows`, `homeRemovedRows`, `homeViewMode`, `librarySort`, `searchHistory`, `episodeReleaseCache`, `sourceFailoverCache`, plus settings.
Caches: `trendingCache`, `ratingsCache`, `mdblistRatingsCache`, `similarCache`, `mediaMetaCache`, `anilistCache`, `episodeGroupCache`, `aniskipCache`, `dlTime_*`, `dlDur_*`.
Secrets (safeStorage): `apikey`, `subdlApiKey`, `wyzieApiKey`. Files in `userData`: `secure-store.json`, `.secret-migration.json`, `scheduled-backup-settings.json`, downloads registry, block stats.

## Appendix C — Source catalogue

Embed (TMDB/IMDb/Kinopoisk id): BingeAPI, VidSrc, VidSrc.pk, VidLink, VixSrc (audio-track language), Vidfast, Aether, **Vidrift (default)**, Vidnest (anime route), DeVideoSrc (IMDb), Frembed, KinoHub (Kinopoisk via Wikidata, movies only).
Async resolvers: **HiAnime (anime default)**, 8 Arabic title-resolved providers (Cinemana, Akwam, AlooyTV, Wecima, Mycima, FaselHD, Lodynet, Shahid4u).

## Appendix D — Codebase metrics

≈50.8k lines of source (main process, renderer, IPC, styles, tests, locales). Largest files: `global.css` 5517, `SettingsPage.jsx` 4674, `TVPage.jsx` 3122, `MoviePage.jsx` 1654, `App.jsx` 1618, `arabicSources.js` 1426, `DownloadsPage.jsx` 1384, `DownloadModal.jsx` 1332, `DiscoverPage.jsx` 1067, `hianime.js` 1016, `player.js` 983, `downloads.js` 980, `index.js` 892.
Tests: 20 files, all pure logic (parsers, matchers, grouping, sorting, discovery model, dates, packaging assertions). No component, page, IPC-integration or end-to-end tests. CI: macOS and Linux builds, `npm test` only in the Linux job, CodeQL workflow, no lint/typecheck, no Windows job.

## Appendix E — Verification notes

Confirmed by reading code: all findings in sections 9.1 and 9.2 except where marked. A8, A9 and B20 were reported from the running app by the owner and then confirmed in code; the cited lines are the exact causes. Not verified (would need runtime checks): renderer memory behaviour under the 256 MB cap, actual request counts on a cold cache, light-theme scrim correctness, MDBList cache eviction order, and the exact behaviour of `localFilters.mjs` in list mode.

---

## 11. Implementation Status and Follow-ups

Verification for the 2026-12-07 implementation on `feat/player-sources` was
recorded as `npm test` (180 tests), `npm run lint` (0 errors) and the CI workflow
(`quality`, `linux`, `macos`, `windows`). That record does not cover later work.

### 11.1 Must-have (P0)

| # | Status | What changed |
|---|---|---|
| A1 | **Done** | `src/utils/usePlayerSeek.js` seeks the provider's own `<video>` through the new `seek-video-progress` IPC (`src/ipc/player.js`), which walks every frame like the progress query does. Resume fires once per key for non-async sources, shows a "Resumed at mm:ss" toast and stays silent when the provider already resumed. The same seek powers ±90 s skip buttons on every source. |
| A2 | **Done** | `src/utils/nextUp.mjs` computes the next episode from TMDB season counts (`src/utils/useSeasonCounts.js`, 7-day cache). `App.jsx` keeps a series in Continue Watching when its latest episode is finished and a next episode exists; `ContinueCard` shows "Next up · S1 · E2" and opens that episode. |
| A3 | **Done** | `storage.set` now returns a boolean, evicts the rebuildable caches on `QuotaExceededError` and retries, and reports anything that still fails through a `streambert:storage-error` event that App renders as a banner. User data is mirrored to an atomic `user-state.json` in `userData` (`src/ipc/userState.js`) and restored by `hydrateUserState()` when localStorage lost it. |
| A4 | **Done** | History is no longer a 100-row array: the watch-event store is pruned by age (2 years) and size (4000 events) while always keeping the newest event of every title (`pruneEvents`). |
| A5 | **Done** | Update downloads require HTTPS, land in a private `mkdtemp` directory instead of a predictable `/tmp` name, are verified against a `<asset>.sha256` manifest when the release publishes one, and the AppImage replacement script is written with `O_EXCL` + 0700 inside that directory. |
| A6 | **Done** | `HomeRow` renders an error state with a retry button; a failed trending fetch shows a banner and falls back to the stale cache; failures are written to the local diagnostics log. |
| A7 | **Done** | `src/ipc/webviewGuard.js` validates `src` (http/https only, no private hosts), strips `nodeIntegration`, `webSecurity`, `preload` and friends, restricts the partition, and denies every permission except `fullscreen`. `open-pip-window` validates its URL the same way. |
| A8 | **Done** | `src/utils/watchedFilter.mjs` filters watched/started titles from the Hero, every Home row, Discover and Search at render time (no refetch), with a Hide-watched setting (`watched` / `started` / `off`) and a per-title "Hide from Home" action. |
| A9 | **Done** | `src/utils/watchEvents.mjs` is the single store: `played`, `marked` and `auto` events, from which history, watched flags and watched records are derived. Every mark path now writes an event with its item, auto-mark passes the episode/movie object, and the History tab says so when history is disabled. |

### 11.2 Defects (B1–B20)

| # | Status | What changed |
|---|---|---|
| B1 | **Done** | Hero mixes movies and series, rotates through a 20-title pool once a day, and "Watch Now" opens the title with `autoplay` while "More Info" only opens it. |
| B2 | **Done** | Top Rated "View all" opens a mixed movies+series category. |
| B3 | **Done** | `src/utils/recommendation.mjs`: taste profile (genres, decades, languages with engagement weighting and time decay), scoring, MMR diversification, exclusion of seen titles and a "Because you watched X" reason on each card. |
| B4 | **Done** | `pruneResumeTimes()` drops `dlTime_*` keys that no longer belong to an event or a progress entry. |
| B5 | **Done** | Auto-mark uses a 95 % runtime threshold (seconds threshold kept as fallback) and marking watched clears the stale progress percentage. |
| B6 | **Done** | `useRatings` no longer falls back to a localStorage API key that does not exist. |
| B7 | **Done** | `needed` is debounced and only grows, so resizing no longer aborts and refetches every row. |
| B8 | **Partial** | Rows below the fold are not mounted until they approach the viewport, so their age-rating lookups no longer fire on a cold start. Ratings are still fetched per visible card (TMDB has no batch endpoint). |
| B9 | **Done** | The card menu is clamped to the viewport, has `role="menu"` / `role="menuitem"`, focuses its first entry, supports arrow keys and closes on Escape. |
| B10 | **Done** | Search returns people (with a person page), pages through results, shows an error state and filters watched titles. |
| B11 | **Done (model) / Partial (UI)** | The discover model and TMDB mapping gained keywords, people, companies, certification, release type and TV status/type, and sorts are validated per media type. The builder exposes keywords; the other new filters are model-level only. |
| B12 | **Done** | Watchlist "Top rated" sorts by the IMDb rating the cards show, with TMDB as fallback. |
| B13 | **Partial** | The documentary genre backfill cap went from 60 to 200 titles per session; it is still not persisted into the event store. |
| B14 | **Done** | Hero autoplay honours `prefers-reduced-motion` and the app's reduce-animations toggle. |
| B15 | **Partial** | Genres, languages and countries are fetched from TMDB and cached (built-ins as offline fallback). Networks and providers stay curated. |
| B16 | **Not done** | Global state still lives in `App.jsx`; this is the P2 store refactor. |
| B17 | **Not done** | `TVPage.jsx` is still one large file (P2 decomposition). |
| B18 | **Done** | `open-path`, `show-in-folder`, `file-exists` and `scan-directory` are confined to the folders the app manages; the scheduled-backup path must be absolute and outside system directories; the pop-out URL is validated. |
| B19 | **Done** | CSP meta tag on the app renderer; `approve` and `scripts` were removed from `dependencies`. `hls.js` stays pinned at 1.5.17 on purpose. |
| B20 | **Done** | `.rail-track > .cw-card` has a fixed 300 px width, and `.cw-card__info` clamps and ellipsizes its text. |

### 11.3 Improvements (P1)

| Item | Status |
|---|---|
| Recommendation v2 with explainability | **Done** (see B3) |
| Row vocabulary | **Partial**: Top 10 ranked row added; "New & Popular" and "Leaving soon" not built |
| Hover preview and card quick actions | **Partial**: watchlist toggle, hide-from-home and mark-watched are on the card; no hover video preview |
| Person pages and keyword discovery | **Done** (`src/pages/PersonPage.jsx`, keyword filter in the builder) |
| Library depth | **Partial**: search works on every tab, history can be cleared with confirmation, export/import already existed; no bulk actions or per-tab sorting |
| Performance | **Partial**: lazy rows, `content-visibility` on long grids, debounced capacity; no list virtualization |
| Playback controls | **Partial**: ±90 s skip on every source; no speed/quality/track pickers for the app-owned players |
| Engineering hygiene | **Partial**: ESLint + Prettier, lint and test gates in CI, Windows build job, unused deps removed; no file decomposition or typecheck |
| Observability without telemetry | **Done**: rotating local log in `userData/logs`, "Export diagnostics" in Settings |
| Docs and assets | **Partial**: README structure and commands refreshed; `screenshots/` still shows the pre-redesign UI |

### 11.4 Deliberately not implemented (P2)

Optional account sync, profiles and parental PIN, in-player speed/quality/track
controls, an upcoming-episode calendar, a download queue with pause/resume, and
the `App.jsx` / `TVPage.jsx` / `SettingsPage.jsx` decomposition. They need
product decisions (sync provider, profile model) or a refactor budget that
would put the P0 fixes at risk.

### 11.5 What the new CI job uncovered

Adding a Windows job (and running tests before every package build) exposed two
platform bugs that the Linux-only pipeline had hidden:

- `npm test` used `node --test test/*.test.mjs`, a shell glob that never expands
  on Windows: the suite had never run there. `test/run.mjs` now resolves the
  files itself.
- The packaging guard compared `path.relative()` (backslashes on Windows) with
  the POSIX entries of `build.files` and failed. It is now separator-agnostic.

### 11.6 New code that needs review attention

- `src/utils/watchEvents.mjs`, `watchStore.js` — the single store and its
  migration; the Library "Remove from history" action now also clears the
  watched flags of that title, because they are the same record.
- `src/utils/watchedFilter.mjs` — row filtering; `started` mode hides anything
  already played, which is what the recommendation row always did.
- `src/utils/nextUp.mjs`, `useSeasonCounts.js` — Next Up uses TMDB season
  counts, so anime with AniList virtual seasons can be off by a season.
- `src/ipc/webviewGuard.js` — unknown player hosts are still allowed when they
  are public https origins (providers change domains often); the block that
  matters is the scheme and private-address one.
- `src/ipc/userState.js` — a second copy of the user data in `userData`;
  localStorage always wins on restore.

### 11.7 Field-reported regressions after the first implementation

Reported from the running app and fixed; each entry names the cause so it does
not come back.

| Symptom | Cause | Fix |
|---|---|---|
| Home showed only the Hero and Continue Watching; scrolling made every row disappear | The lazy-mount flag was not part of the row effect signature, so a row that scrolled into view never fetched, rendered as empty and collapsed the page | `enabled` is part of the signature; rows below the fold load again |
| Rows and trending failed and stayed failed | A single failed request ended the row | Automatic retries with backoff, a per-row last-known-good cache, and the error state only after the retries are spent |
| Continue Watching lost a series that was being watched | Only the newest history entry of a title was inspected | The newest *resumable* entry is used (`buildContinueRows`) |
| "Next up" appeared for series the user had marked watched | Next Up was computed from the newest history entry instead of the furthest finished episode, and nothing checked whether the series was finished | Next Up follows the furthest finished episode, skips episodes already watched, and never appears for a completed series, a title-level mark, or a series without season data |
| Episodes in History but nowhere else | An episode that reached the end without the auto-mark firing looked unwatched | Progress ≥ 98 % counts as finished for classification and for Next Up |
| Watched tab full of "Untitled" cards without artwork | A record without a title suppressed the TMDB resolution that used to fill it in | Records without a title are ignored, so the Library resolves them again (cap raised to 120) |
| The resume toast and the ±90 s buttons sat on top of the provider's controls | They were always visible and positioned in the provider's control bar | Both follow the pointer (visible on mouse move, hidden after 2.6 s) and sit above the control bar |
| The chosen provider server was forgotten on the next episode | The choice lives inside the provider's player | BingeAPI's `serverchange` event is stored per title and replayed through the documented `servers=` URL option |
| The source list could not be scrolled | A capture-phase scroll listener closed the dropdown on any scroll, including its own | Scroll events inside the dropdown are ignored and the list keeps its own scroll (`overscroll-behavior: contain`) |

The Watched tab now separates series from movies and completed titles from the
ones still in progress.

### 11.8 IMDb GraphQL endpoint — integrated for "More like this"

The request below was supplied as a working example of IMDb's own web backend:

```
POST https://caching.graphql.imdb.com/        (header: x-imdb-client-name: imdb-web-next)
query Recommendations($id: ID!) {
  title(id: $id) { moreLikeThisTitles(first: 12) { edges { node { id … } } } }
}
```

Verified against the live endpoint:

| Question | Answer |
|---|---|
| Authentication | None — but the request is answered with **403 unless it carries `x-imdb-client-name: imdb-web-next`**, i.e. it has to identify as IMDb's own web client |
| Introspection | Disabled (Apollo Server in production), so the schema can only be probed field by field |
| CORS | `access-control-allow-origin` echoes any Origin, so a renderer `fetch` would work |
| Rate limiting | None observed (30 rapid requests, all 200) |
| Root fields | `title`, `titles`, `name`, `names`, `mainSearch`, `advancedTitleSearch`, `titleRecommendations`, `nameRecommendations`, `user`, `list` |
| Title fields | keywords, genres, credits, episodes, awardNominations, certificates, metacritic, technicalSpecifications, spokenLanguages, countriesOfOrigin, releaseDates, connections, faqs, reviews, soundtrack, trivia, goofs, taglines, plots, images, videos, series, runtime, ratingsSummary, productionBudget, companyCredits, principalCredits, parentsGuide, moreLikeThisTitles |
| `moreLikeThisTitles(first, after)` | Returns `id`, `titleText`, `titleType`, `releaseYear`, `ratingsSummary { aggregateRating voteCount }`, `genres`, `runtime`, `primaryImage` |
| Usage terms | Every response carries `extensions.disclaimer`: *"Public, commercial, and/or non-private use of the IMDb data provided by this API is not allowed"* — the owner's permission covers their personal use |

**Status: integrated for "More like this".** The endpoint is undocumented and
introspection is off, so the decision to use it is the owner's (personal use,
with permission). The engineering consequences are handled in the integration
below rather than argued here: every failure degrades to TMDB, and nothing on
the page depends on IMDb answering.

**What was built.** The owner holds a permission for personal use, so the
policy question is theirs; what follows is the integration and the engineering
facts that remain.

`src/ipc/imdb.js` (main process, CommonJS, same shape as `src/ipc/mdblist.js`)
owns every IMDb request:

```
TMDB id ──fetchImdbId──▶ tt…  ──imdb-call──▶ moreLikeThisTitles / title / chart / list / search
                                              │
                              findByImdbId ◀──┘   (one cached TMDB /find per id)
                                              │
                                     mergeImdbFirst(imdbItems, tmdbRecommendations)
```

- **Five fixed operations** (`moreLikeThis`, `title`, `chart`, `list`, `search`).
  The queries live in the module, so the renderer cannot send arbitrary GraphQL.
- **Headers**: the full browser set (`Origin`, `Referer`, `Accept-Language`,
  `x-imdb-user-country`, `x-imdb-user-language`) plus
  `x-imdb-client-name: imdb-web-next-localized`. Measured: the client-name
  header is the only one the edge enforces, and a 12-request burst is not
  throttled; the rest is insurance, not a fix.
- **Transport**: Electron's `net.fetch` (Chromium's network stack) when
  available, plain `fetch` otherwise, so the connection looks like the
  browser's.
- **Pacing**: one request at a time, at least 450 ms apart.
- **403 handling**: the endpoint is skipped for 10 minutes and the other one is
  tried; if both refuse, the stale cache entry is served. A 403 never surfaces
  on a page.
- **Domain errors** ("not a Titles list", "Permission denied") are reported
  without touching the second endpoint, because both share one dataset.
- **Cache**: `userData/imdb-cache.json`, versioned, 600 entries, with a TTL per
  operation (7 days for recommendations and facts, a day for charts and lists,
  an hour for search).
- **Fallback**: every failure path degrades to TMDB — no IMDb id, a 403, a
  timeout, or a title TMDB does not know.

What the user sees:

| Feature | Where | Notes |
|---|---|---|
| "More like this" leads with IMDb | `useSimilar.js` | IMDb first, TMDB recommendations after, `similar` when thin |
| IMDb charts as Home rows | `homeLayout.js`, `useHomeRows.js` | Top 250 movies/series and Most popular, **off by default** — the user enables them in Settings |
| IMDb list rows | `AddRowModal.jsx` (IMDb tab) | Paste a public list URL; the row resolves ids to TMDB |
| IMDb search rows | `AddRowModal.jsx` (IMDb tab) | Any words become a row of IMDb search results |
| Search reach | `SearchModal.jsx` | When TMDB returns fewer than 8 hits on page 1, IMDb search is asked too and its titles are appended |
| IMDb facts on detail pages | `ImdbFacts.jsx` | Metacritic score, award nominations, certificate, production status, IMDb keywords; renders nothing when IMDb has no data |

**Endpoint map** (verified against the live endpoint; introspection is blocked,
so it was probed field by field):

| Field | Arguments | Notes |
|---|---|---|
| `title(id: ID!)` | `id` only | The whole title graph hangs off this |
| `title.moreLikeThisTitles` | `first: Int!`, `after: String` | `first` is required; returns id, titleText, titleType, releaseYear, ratingsSummary, genres, runtime, primaryImage |
| `title.keywords` | `first`/`last`, `after`/`before`, `sort: TitleKeywordsSort` | |
| `title.credits` | `first`/`last`, `after`/`before`, `filter: TitleCreditsFilter`, `sort: TitleCreditSort` | |
| `title.reviews` | `first: Int!`, `after`, `filter: ReviewsFilter`, `sort: ReviewsSort` | |
| `title.images` / `awardNominations` / `certificates` / `releaseDates` / `connections` / `faqs` / `plots` / `trivia` / `goofs` / `companyCredits` | `first`/`last`, `after`/`before`, most with `filter` | |
| `title.episodes` | none | An `Episodes` object that holds its own connection |
| `chartTitles` | `chart: ChartTitleOptions!`, `first`, `after`, `sort`, `filter` | Returns `total` and `edges { currentRank node }` |
| `advancedTitleSearch` | `first: Int!`, `after`, `constraints: AdvancedTitleSearchConstraints`, `sort: AdvancedTitleSearchSort` | Returns `total`, `edges { node { title } }`, `pageInfo { hasNextPage endCursor }` |
| `mainSearch` | `first`, `options: { searchTerm: String!, type }` | `edges { node { entity } }` |
| `list(id)` | `id` | `name`, `titleListItemSearch`, `items`, `description`, `author` |
| `titleRecommendations` | — | Requires an `x-amzn-sessionid` header; not usable anonymously |

Verified enum values and constraint shapes:

- `AdvancedTitleSearchSortBy`: `POPULARITY`, `RELEASE_DATE`, `USER_RATING`,
  `RUNTIME`, `YEAR` (with `sortOrder: ASC | DESC`).
- `ChartTitleType`: `TOP_RATED_MOVIES`, `TOP_RATED_TV_SHOWS`,
  `MOST_POPULAR_MOVIES`, `MOST_POPULAR_TV_SHOWS`, `LOWEST_RATED_MOVIES`,
  `TOP_RATED_ENGLISH_MOVIES`, `TOP_RATED_INDIAN_MOVIES`,
  `TOP_RATED_TAMIL_MOVIES`, `TOP_RATED_TELUGU_MOVIES`,
  `TOP_RATED_MALAYALAM_MOVIES`.
- `AdvancedTitleSearchConstraints`: `titleTypeConstraint { anyTitleTypeIds,
  excludeTitleTypeIds }`, `genreConstraint { anyGenreIds, allGenreIds,
  excludeGenreIds }`, `keywordConstraint { anyKeywords, allKeywords,
  excludeKeywords }`, `releaseDateConstraint { releaseDateRange: DateRange }`,
  `awardConstraint { anyEventNominations, allEventNominations }`,
  `runtimeConstraint { runtimeRangeMinutes: IntRangeInput }`,
  `languageConstraint { anyLanguages }`, `titleTextConstraint { searchTerm }`,
  `certificateConstraint`, plus `listConstraint`, `titleCreditsConstraint`,
  `creditedNameConstraint`, `interestConstraint`, `myRatingConstraint`,
  `userRatingsConstraint`, `episodicConstraint`, `inTheatersConstraint`,
  `soundMixConstraint`, `characterConstraint`, `colorationConstraint`.

**Engineering facts that stay true regardless of permission:**

- The edge answers **403 without `x-imdb-client-name`** (6 of 6 requests), and
  one earlier request without it succeeded, so the rule is not fully
  deterministic. A 403 is treated as "IMDb unavailable", never as an error
  state on the page.
- Introspection is disabled on both endpoints, so schema drift cannot be
  detected automatically; a changed field turns into a 400 and the shelf falls
  back to TMDB.
- The cached endpoint can serve stale data; the live endpoint is the fallback.
- Mapping costs TMDB `/find` requests: one per IMDb id, cached by
  `findByImdbId`. A 250-title chart would mean 250 lookups, so anything that
  large has to resolve lazily or in pages.
- `moreLikeThisTitles` is not type-pure (a series can return films), so the
  merge keys on the TMDB media key.

### 11.10 MDBList: what the API exposes, and what the website search really is

**The website search is not callable.** `https://mdblist.com/movies/?q_…` is
server-rendered HTML, and a filtered URL is refused before the application
server is reached: nginx answers `403 text/html` with the comment *"Served by
nginx (proxy repo) for search URLs with filters but no token or session cookie,
so Django never renders anything for them"*. Six variants were checked (path
suffix `/json`, `format=json`, `json=1`, `output=json`, `Accept:
application/json`, `X-Requested-With`) and all returned that same 403. The gate
needs a token or a session cookie, which is an access control, not a formatting
problem. Even the HTML would not do: vote counts are abbreviated (`59.9K`), so a
"votes ≥ 5200" threshold cannot be reproduced from it, and the IMDb id only
appears inside an outbound `href`.

**What the official API does expose** (live schema, `api.mdblist.com/schema`,
116 paths — the GitHub copy is stale at 47):

| Endpoint | Filters | Sorts |
|---|---|---|
| `/catalog/{movie,show}` | genre, genre_mode, country, language, `score_min/max`, `released_from/to`, `year_min/max`, `runtime_min/max`, `append_to_response=poster,ratings_all`, `lang`, `custom_artwork` | `imdbrating`, `imdbvotes`, `imdbpopular`, `letterrating`, `metacritic`, `rtomatoes`, `rtaudience`, `score`, `score_average`, `released`, `releasedigital`, `title`, `tmdbpopular` |
| `/lists/{id}/items`, `/lists/{user}/{name}/items` | `filter_title`, `filter_genre`, `genre_operator`, `released_from/to`, `filter_score_min/max` (Supporter), `append_to_response=genres,poster,description,ratings_all`, `extended=ids_only`, `mediatype` | 25 values incl. `imdbrating`, `imdbvotes`, `lettervotes`, `rogerebert`, `myanimelist`, `budget`, `revenue`, `runtime`, `rank`, `usort`, `added`, `random` |
| `/search/{media_type}` | `query`, `quick_search`, `limit_by_score`, `year` | `sort_by_score` |

There is no per-source rating range and no minimum-vote filter anywhere in the
API, under any name.

**What the app does with that.** The catalog now asks for
`append_to_response=poster,ratings_all`, so every row arrives with every rating
source in one request, and `catalogEntries` keeps them. The rating and votes
filters are therefore real filters on the MDBList backend:

- `ratingMin` / `ratingMax` / `votesMin` are applied to the rows the catalog
  returns, reading **IMDb first** (`itemRating` / `itemVotes`), which is exactly
  the website form's `q_imdbrating_input` / `q_imdbvotes_input`.
- Nothing else is re-filtered locally: the server already applied genres, dates
  and score, and its genre slugs are not TMDB ids.
- Switching the backend no longer rewrites a 7.5 rating into "MDBList score 75";
  the intent is kept and applied to the same source it was meant for.
- Every rating sort carries a votes floor (`RATING_SORT_MIN_VOTES = 300`), so a
  9.9 from one vote cannot top a list.

**The remaining path to the website's full filter set** is MDBList's own flow:
build the filter once in their UI ("Create List based on current search"), then
consume the resulting list through `GET /lists/{listid}/items` with
`sort=imdbrating|imdbvotes|…` and `append_to_response=ratings_all` — which the
app already supports.

### 11.11 Streaming servers for Asian content, original audio, and the app's own subtitle layer

**What the owner reported.** For foreign series and films, and above all for
Korean dramas and films, a large share of the streams served by the current
providers are dubbed (English audio) instead of the original track, quality and
speed vary, and the subtitles that come with the stream are often visibly
machine-translated. The owner asked for better servers and for a subtitle
button that can switch the server's subtitles off and show a subtitle the app
found itself.

**What was researched, and what the evidence supports.**

| Question | Finding |
|---|---|
| Is there an "original audio" switch? | No provider documents one. The only documented audio control in this ecosystem is VixSrc's `lang=<iso639>` ("Sets preferred language for the audio track"), and its streams really are multi-audio HLS: two independent open-source extractors parse `#EXT-X-MEDIA:TYPE=AUDIO … LANGUAGE="…"` from its master playlist |
| Do the vidsrc-family servers carry the original track? | `ds_lang` on VidSrc is a **subtitle** language, not audio. Its streams come from English-first sources, so when a title has one audio track it is often the dub, and no parameter can conjure another one |
| Which providers expose several audio tracks? | VixSrc (documented `lang`), vidsrc.pk ("renditions, audio tracks and playback speed" listed and switchable, though its own source list labels the default "English" and the backup "dubbed"), Aether and Vidrift (claimed "multi lang", no documented parameter) |
| What do comparable apps use for Asian content? | Almost entirely title-resolved scrapers rather than TMDB-id embeds. Nuvio's provider list is 13 title scrapers against 3 TMDB-keyed extractors; that is where the original track lives |
| Can such a site be integrated here? | Not over plain HTTP. kisskh.co has a token-free JSON API for search, series and episodes, but its stream and subtitle endpoints require a `kkey` signature computed by obfuscated page JavaScript over browser-fingerprint fields. That is an anti-automation control, and it was not forged. dramacool.io answers over plain HTTP but its search form points at a dead domain and its player is a third-party iframe. MyAsianTV answers 403, myasiantv.ru has an untrusted certificate, and the rest of the field is parked or dead |

**What was implemented.**

- **Original audio where the provider allows it.** VixSrc now receives
  `lang=<TMDB original_language>`, so a Korean drama asks for Korean audio
  instead of opening on whatever the provider defaults to. Nothing is sent when
  TMDB has no original language, and no other provider is given a parameter it
  does not document.
- **VidSrc.pk added** (`https://embed.vidsrc.pk/movies/{id}`,
  `/tv/{id}/{season}/{episode}`, TMDB or IMDb id, no key). It documents up to
  1080p, a source menu and switchable audio tracks. Its docs state that the
  player "refuses to run inside a sandboxed frame", so the source is marked
  `noSandbox`, and it is added to the fullscreen-interception list. Verified
  live: the embed page and `/api/providers` answer 200.
- **Aether's domain was checked, not changed.** `aether.ist` and `aether.st`
  both answer 200, so the app keeps the domain it already uses.
- **Rejected after verification:** VidZee (404 even with the documented
  `Referer`), Vidking and Videasy (hosts do not resolve), the vidsrc clone
  domains (no evidence of a distinct backend).

**The app's own subtitle layer.**

- **A subtitle button on the player** (always visible, and still reachable in
  fullscreen) opens a panel that (a) switches the server's captions off or back
  on, (b) searches the app's subtitle providers for the episode that is
  playing, and (c) loads a result into an overlay drawn by the app itself.
- **Why the overlay is drawn in the host window.** A native text track cannot
  be laid out right-to-left, and Arabic is the main use case here. The host
  overlay is also the only layer a provider cannot destroy when it rebuilds its
  player. Timing comes from the provider's own `<video>` clock, read through
  the main process (which can reach nested cross-origin frames) four times a
  second and extrapolated in between.
- **Switching the server's captions off** is done inside every frame through
  the player's own API: hls.js (`subtitleTrack = -1` plus
  `subtitleDisplay = false`, because `subtitleDisplay` alone leaves the track
  in `hidden` mode), JW Player (`setCurrentCaptions(0)`), video.js and Shaka,
  then a generic pass that disables every text track and clears the `default`
  flag of `<track>` elements, and finally a stylesheet that hides the caption
  containers of players which draw cues into their own DOM. The state is
  re-asserted on `change`, `addtrack`, `loadedmetadata`, on DOM mutation and on
  a timer, because providers replace the `<video>` on a quality change or a
  server switch. Turning captions back on restores what was switched off.
- **Machine translations are filtered out by default.** Wyzie drops them
  server-side (`machine=exclude`, free) and is sorted by download count;
  SubDL rows flagged `ai_translated` are dropped. The remaining rows are ranked
  by human-made, provider match score, download count, timing flags and
  hearing-impaired preference. The panel shows badges for HI, AI, MT and
  provider-reported timing or quality problems.
- **Release matching is honest about its limits.** A stream's release name is
  not knowable from an embed provider, so results are ranked by popularity and
  the panel offers a ±0.5 s sync offset. A fixed offset cannot correct a
  23.976 vs 25 fps rate difference; that remains a documented limitation.
- **Subtitle search was fixed while it was being rebuilt.** The keyless Wyzie
  host was retired and now answers 401, so the app no longer falls back to it
  and asks for a key instead. SubDL rows now request `releases`, `comment` and
  `unpack`, and carry the fields the ranking needs. Both providers are queried
  and their rows merged instead of returning whichever answered first.
- **Archives and encodings.** A ZIP is read through its central directory,
  macOS resource forks and directory entries are skipped, and the entry for the
  requested episode is chosen; a file whose name names a different episode is
  never used. Text is decoded by BOM, then strict UTF-8, then the language's
  legacy code page (Windows-1256 for Arabic, EUC-KR for Korean, …), so an
  Arabic or Korean file no longer arrives as mojibake.
- **Not covered:** the pop-out window shows the provider's player, so app
  subtitles are not drawn there (the panel says so). Subtitles burned into the
  video cannot be switched off by anyone.

**Fullscreen is owned by the app (reported 2026-12-10).** The owner reported
that the Next Up prompt was invisible in fullscreen and reappeared only after
leaving it. The cause: a provider that fullscreens its own `<video>` through the
Fullscreen API puts that video in the window's top layer, and everything the
host page draws (the prompt, the skip buttons, the subtitle layer) disappears
behind it. The app used to react to `enter-html-full-screen` with a CSS overlay,
and only for a hard-coded list of sources.

- Every frame of a player guest now gets a **fullscreen bridge**
  (`src/ipc/fullscreenBridge.js`): `requestFullscreen` and `exitFullscreen`
  (plus the vendor variants) are wrapped, the request is reported to the main
  process as a console message, and the frame's own state is kept coherent
  (`document.fullscreenElement` and a synthetic `fullscreenchange`) so a player
  that reads them still behaves correctly. The native API is never called.
- The **player wrapper is the fullscreen element**, so the app's overlays are
  drawn above the provider's video in fullscreen exactly as they are outside
  it. Esc is handled by the browser, and the host tells the guest's frames what
  happened (`sync-guest-fullscreen`).
- A guest that still goes native (a frame the bridge did not reach) keeps the
  old CSS-overlay fallback, now for every source instead of a list.
- The subtitle button is therefore reachable in fullscreen as designed.

**Source layer audited and corrected (2026-12-10).** An independent audit of
every source (global and Arabic) found the endpoint and domain layer rotted in
five places and the search layer discarding the right answer. All of it is
implemented; `docs/SOURCES_AUDIT_REPORT.md` holds the evidence and
`docs/SOURCES_REPORT.md` the resulting mechanisms.

| Finding | Fix |
|---|---|
| Five providers had moved domain or search API (Wecima, Mycima, FaselHD, Shahid4u, AlooyTV's URL) | Seeds + redirect adoption replace the static domain lists; each provider now uses the endpoint that answers today |
| A host that rotates mid-run produced a 403 and a silent failover | The resolver keeps stable seeds, fetches one with redirects followed, adopts the final origin for the whole run, persists the last-known-good origin and health-checks it; only DNS/TLS/connection/5xx marks a host dead, never a 404 on one post or a 403 from a bare POST |
| Search stopped at the first query with hits, and Cinemana read page 1 only | Every query runs and the results are merged once; Cinemana pages (48/page), Shahid4u and Lodynet page `/search/<q>/page/<n>/`; the season/episode-qualified query is an addition, never a replacement |
| Cinemana's CDN is IP-bound (403 from the app) | The resolved HLS URL is played through the site's own `/cinema-stream?url=` proxy, which rewrites master, variants and segments |
| Akwam's `/search?q=` is newest-first, not relevance | Matching runs against the sitemap title index (5 722 series, exact titles, season in the slug), cached for a day; relevance search only stands in when the index cannot be fetched |
| AlooyTV served a real MP4 labelled `image/jpeg` | The Referer is kept, redirects are never followed, and the local player forces `video/mp4` |
| Wecima's documented endpoint was 404 | Homepage nonce + `wecima_live_search`; it is AND-style, so it only ever receives the bare titles |
| Mycima's live-search object was gone | `POST /filtering/` with `keywords` (GET on that path is Cloudflare-403) |
| FaselHD answered 403 cold and 429 in bursts | The seed probe warms the session with a homepage GET, calls are throttled to ~1/s and a 429 is retried; `/seasons/<slug>` now renders episodes directly, so the `/series/…` hop is skipped |
| Shahid4u's `/search?s=` was 404 | `/?s=` → `/search/<q>/`; the post page's `ul.episodes-list` is used to reach the requested episode |
| Lodynet's server list is filled in by the site's own JavaScript behind a login check, and its extractable server is gone | The source is switched off in the picker (visible, not selectable) instead of failing silently |
| Matcher defects | A title that is only a year (`1917`) is no longer normalised to nothing; a bare number is an episode number; proclitics on noise words (`لمسلسل`) are stripped; a 3xx is not proof of a dead stream; the picker keeps the provider kind and season; the retry queue is built once |
| Every resolver error silently opened another server | The error is shown. Nothing swaps the source behind the user's back |
| The default source (Vidrift) was loaded sandboxed, which its own docs say breaks it | `noSandbox` for Vidrift |
| BingeAPI has 13 servers | Regulus (95) added, note corrected |
| Anime routes existed but were unused | VidSrc, VidLink (MAL id) and Vidrift now expose their anime route; NontonGo and 2Embed added; `vsembed.ru` is a VidSrc mirror tried when the primary host fails a health check |
| KinoHub served a shell without a player | Dropped from the picker |

Live verification after the change (real network, the app's own resolver):
Cinemana series and films, Akwam series and films, AlooyTV and FaselHD resolve
end to end; the FaselHD seed resolved to a newer host than the audit recorded,
which is the rotation case working. Wecima, Mycima and Shahid4u now find the
title and report the dead stream step as a diagnosis.

**What remains open.** The structurally correct answer for original Korean
audio is a title-resolved Asian site, and kisskh.co is the only live candidate
with a real API. Its stream and subtitle endpoints are gated behind the `kkey`
signature, so an integration would have to load the site's own episode page in
the app's webview and read the resolved stream back, the way the Arabic tier
already reads a JW Player config. That is a separate build and needs live
in-app verification, so it was not started.

### 11.12 Native EmbedWave selection, the app-owned player, and a separate Live TV route

Four requests shaped this round: keep the chosen server and file visible,
order the servers by quality and then by response time, show a real startup
state instead of a black rectangle, and give the player the app's own look.

- **Selection.** The native EmbedWave picker marks the provider and the file
  that are *playing* (a pending pick is never marked), independently of the
  saved pin. A small always-visible row under the player repeats the server and
  file, because the hover controls disappear exactly when the viewer wants to
  check what is on. Servers with a playable file sort by its height and then by
  the catalog's response time (not by throughput); a provider the sweep skipped
  or timed out can be retried explicitly, and a rejected stream no longer
  triggers another sweep behind the viewer's back.
- **Player.** Arabic streams, native EmbedWave and HiAnime are all served by
  one app-owned page (`src/ipc/playerPage.js`) with the app's red accent (or the
  accent chosen in Settings), a startup screen until the first playable frame,
  a buffering spinner, a bounded retry and explicit error state, keyboard
  controls, and the provider's quality list. Each page carries its own stream
  token, so two resolves cannot borrow each other's headers; switching an MP4
  variant is reflected back to the picker through a console signal, and HLS
  recovery is capped so a dead stream stops instead of spinning.
- **Live TV.** A separate route (`/iptv`) reads only NgoLiveTV's public
  `/api/sources` and `/api/channels?source=` directory and opens the
  provider-supplied official `/embed/channel/:n` in an isolated, sandboxed,
  in-memory guest that is not `persist:player`. Filters cover category,
  country, name, playback status and audio language; playback is marked only
  after the visible video clock advances twice without a seek, and playback
  status expires. Missing language tags are filled only from unambiguous
  IPTV-org channel/feed name-and-country matches, otherwise they stay unknown.
  No protected-token extraction, no generic playlist URLs, no hidden probes.

- **Subtitles.** A searched subtitle is now ranked against the release that is
  playing (source family, resolution, cut), because a subtitle timed for another
  release is off by however much those two releases differ; the list says which
  rows match. The tracks a source ships for its own file are offered in the same
  panel and are in sync by construction. For native EmbedWave the provider's
  own list (`/api/subtitles`, one OpenSubtitles file per language) is passed to
  the player and appears in the player bar's own subtitle menu, with Off and a
  text size choice.
- **Live TV favourites.** A channel can be starred; the favourites list keeps
  its own copy of the row, spans every playlist and answers the same filters as
  the guide.

**Verification.** `npm test` 406/406, ESLint 0 errors, `vite build` green. An
isolated hidden-window Electron check loaded one public documentary embed
through the same guest policy used by the app: the official page stayed the
only guest document, its name plate matched the catalog row, and its video
reached `readyState 4` while unpaused. That check does not cover the assembled
app UI or every channel; catalog entries and geo-restrictions still decide what
actually plays.

### 11.13 Arabic servers that reported "not found", a fullscreen button that did nothing, and the viewer's own IPTV playlists

Three field reports from the running app, all reproduced against the live
services before anything was changed.

- **Arabic servers.** Two different bugs produced the same message. FaselHD
  moved its content to category-prefixed paths (`/asian-series/`,
  `/asian-episodes/`), which the parser did not accept, so *every* search on
  that provider returned nothing for titles the site has; its season list was
  also numbered one too high, which sent a request for season 2 to season 3.
  Akwam links most episodes as `/episode/<id>` without a slug, and the parser
  required one, so the requested episode was rarely in the list. Both are fixed
  and verified live (`The Manipulated` S1E8 and `Breaking Bad` S2E5 on FaselHD,
  `المال والبنون` S1E3 on Akwam).
- **The provider's own name for a title.** The deeper cause is that these sites
  index a show under the name its audience uses — 93% of Akwam's series index
  is Arabic-titled — while the app only searched the TMDB English/original
  name. The renderer now fetches TMDB's Arabic alternative titles (cached a
  week, never allowed to delay playback) and the resolver runs a **second
  pass** with them, and only when the first pass found nothing at all: a clean
  match on the title the viewer knows always wins, and a dead stream or an
  explicit pick is never retried.
- **Fullscreen.** BingeAPI stubs every console method, so the app's fullscreen
  report never arrived: the player showed its own fullscreen state while the
  window stayed windowed. The bridge now reports through every console method
  *and* the main process polls the frames' own state, so a provider that
  silences the console cannot break the button. Verified live on
  `bingeapi.st` for both entering and leaving.
- **Custom IPTV playlists.** A third list next to the guide and the favourites,
  for an M3U URL or a file chosen in the app's own dialog. It is parsed into the
  same rows, so the guide, every filter, the IPTV-org language lookup and the
  favourites list work on it unchanged, and it is played by the app's own player
  page. The stream URL never crosses the renderer boundary: a channel is played
  by `playlistId` + `key` and resolved in the main process from the stored
  playlist, `http(s)` only, with LAN and loopback addresses allowed because the
  playlist is the viewer's own.

**Verification.** `npm test` 423/423, ESLint 0 errors, `vite build` green. Live:
both Arabic fixes resolved real episodes on the real sites; the BingeAPI
fullscreen button reported enter and exit with the console stubbed; a playlist
served from `127.0.0.1` was imported and one of its channels played in the app's
own player page (`readyState 4`, clock advancing).

### 11.14 Live TV after the custom playlists, a fullscreen that could not be left, and the skip shortcuts

Reported from the running app the day after the custom playlists shipped.

- **What was the provider.** NgoLiveTV's host answered HTTP 522 for its
  directory and its embeds during the report, so the guide could not load and
  no broadcaster's player could start. That is the provider's outage, not the
  app's; the guide reloads on retry and a channel that failed stops being
  hidden after ten minutes.
- **What was ours.** A channel from the viewer's own playlist failed with the
  same message because the guest was pointed at the app's player page by
  changing its `src` before it was attached, which fails with `ERR_FAILED`.
  The guest is now attached blank and navigated once it exists. Verified in
  the assembled app with a playlist served from `127.0.0.1`, and against a real
  `premium-channels.m3u` whose streams answered 200 for the playlist and 206
  for their segments.
- **Fullscreen that could not be left.** The state poll counted "any frame says
  fullscreen", so the frames the host had told "you are fullscreen" outvoted
  the frame that asked to leave. The most recent transition now decides, Esc is
  handled inside the guest and in the host, and when the browser refuses to
  fullscreen the host element the window itself goes fullscreen — so the first
  press is never a player enlarged inside a windowed app.
- **Skip shortcuts on every player.** The guest-side script was series-only and
  async-only. It is now shared (`src/utils/skipControls.js`) and injected into
  every source, into the film page and into a broadcaster's Live TV player; the
  host forwards Space / ← / → while the guest is not the focused frame, and the
  app's own player page is never injected twice.

**Verification.** `npm test` 425/425, ESLint 0 errors, `vite build` green. In
the assembled app (isolated profile, driven over the DevTools protocol): a
custom channel played, its fullscreen button entered and left, Esc left it, and
the host keyboard shortcuts paused and seeked the guest.

### 11.15 Astra: Home, Discover and Library (2026-12-13)

- Hero interleaves TMDB weekly movie and TV trends. Up to eight slides rotate
  from a daily offset in a pool of twenty. Backdrops, release and hide rules
  gate admission. The 6.5-second clock pauses offscreen and has a manual toggle.
  The language-specific trend snapshot lasts 30 minutes. Visible Home checks
  again every 30 minutes, including active daily and weekly trend shelves.
- Top 10 Today is a filtered TMDB daily trend (6/10, 150 votes minimum), not
  viewer counts. Continue Watching uses local history, progress and watched
  episodes. The six-hour shelf cache is a fallback, not a refresh cadence.
- Recommended uses up to eight distinct seeds from the last 30 days, preferring
  watched titles or at least 15% progress. Home and View all now share ranking,
  reasons, exclusions and a mixed starting type. The preview survives a failed
  expansion. Local filters and sorting never replace a ranked shelf with Discover.
- Catalog browsing targets 48 visible TMDB items within four pages per batch.
  TMDB search advances the submitted query, not edits in the input. MDBList
  catalogs use opaque cursors and server IMDb order. TMDB IMDb ordering uses
  loaded ratings only. Explicit list views sort the fetched pool (up to 1,000)
  before showing batches of 60. The old implicit 300-vote demotion has been
  removed from Discover. Use the votes filter to impose an explicit minimum.
- Library counts respect the other active facet and search. Watched clears
  percentage and elapsed seconds. Watchlist removal is available on the card.
- Public IMDb remains an optional source for similarity and IMDb shelves;
  it is not a catalog-wide sortable index. No per-card GraphQL fan-out was added.

### 11.16 Shared visual controls and title artwork (2026-12-13)

- Focus follows the active accent. Numeric fields, downloads, player volume and
  discovery ranges use themed controls. The inline Gregorian calendar uses
  local dates and locale week starts. Apply validates ranges; Clear removes
  the filter. The old clipboard actions are gone.
- Top 10 uses plain rank numerals, aligned poster metadata and year/genre
  context. Shared cards resolve up to two genres from existing metadata.
- Detail pages use a common backdrop treatment and a compact vote breakdown.
  Company marks preserve their aspect ratios; missing artwork falls back to
  a name. Watched episodes use a green check and a low-contrast green tint.
- Settings menus accept keyboard navigation. The Linux quality job renders
  the actual discovery controls in an isolated Electron fixture and captures
  country, runtime and calendar states without account credentials.

**Poster and navigation follow-up.** Top 10 ranks are plain numbers: the first
rank is marked by a class, so it stays highlighted after the rail scrolls, and
the hard outline and underline are gone. Ratings sit above genres at the bottom
left, with watched marks at the top left. Available rail arrows occupy the
gutters. The shared page scroller resets on route changes. The sidebar close
button hides a shortcut; Watchlist → Add to sidebar restores it. Reordering
visible shortcuts preserves hidden watchlist entries.

Card actions render outside paint-contained grids, anchored to the trigger.
A whole-series mark suppresses resumes until undone and preserves episode
progress. It does not insert a placeholder episode into History.

**Discover keeps its search (2026-12-15).** The page stays mounted, hidden,
while a title is open, and returns with its query, applied filters, quick pick
and results; its scroll offset comes back with it. A different category mounts
a fresh page. A card menu portalled to the body is closed when the page hides.
Filter chips carry one outline icon set, drawn before the label, and the caret
is drawn rather than typed. The service picker keeps square icons beside the
full service name; the network picker keeps wide wordmarks.

**Production companies on detail pages (2026-12-15).** The row under the genres
shows the companies that produced the title, for films and series, from the
TMDB title endpoint. It no longer shows a series' broadcast network or a film's
watch providers.

### 11.9 Hero composition and autoplay clock

Reported from the running app: the hero read as too wide, the poster sat in the
wrong place, and the progress strip sometimes stopped advancing.

| Symptom | Cause | Fix |
|---|---|---|
| The strip stopped moving, especially after scrolling | Autoplay paused for as long as the pointer rested anywhere on the hero, or for as long as a clicked button kept focus | Autoplay pauses only on real interaction: pointer movement inside the hero (resumes 2.5 s after the last movement), hovering a control, or keyboard focus |
| The bar could finish without the slide changing | The bar was a CSS animation and the advance was a separate `setInterval`, so pausing, tab switches and re-renders desynchronised them | One `requestAnimationFrame` clock writes the bar and triggers the advance; frame deltas are clamped so a background tab cannot fast-forward |
| The hero felt too wide, with the copy in one corner and the poster on the window edge | Copy and poster were positioned independently against the window, not against the page gutter | Copy and poster share one `.hero-inner` row inside the page gutter, vertically centred; the poster clears the arrow zone, and the hero is shorter (`clamp(360px, 52vh, 560px)`) |

### 11.17 Built-in download engine (2026-12-18)

Reported from the running app: the download button needed an external binary,
a stream that played could not be downloaded, and the file the external binary
produced was not playable.

- A resolved stream (Arabic tier or EmbedWave) never reached the download
  modal; the URL and the headers the request needs now travel with it.
- The engine parses master and media playlists (AES-128 with explicit or
  sequence IV, byte ranges, init maps, a separate audio rendition), downloads
  segments or ranges in parallel, writes in order, resumes after an
  interruption and cancels with the entry.
- Every response is validated: a placeholder image, a challenge page or an
  empty body fails the download instead of being written into the file.
- The container is sniffed; a transport stream is remuxed to MP4 when ffmpeg
  exists and otherwise stays `.ts`. Subtitles are saved next to the video.
- The external `vid-dl-cli` binary stays available as an optional engine.
- Verified with 20 unit tests against a local server, an Electron smoke test
  that downloads a stream with its subtitle through the real IPC path, and a
  live run on a public fMP4 stream with a separate audio track.

### 11.18 Arabic sources after the site changes (2026-12-18)

Reported from the running app: several Arabic servers said "episode not found"
or answered HTTP 403 for titles that exist on the site.

- Mycima answered 403 to every page request without its own `Referer`; the
  stream now comes from its `data-watch` servers (official player, govid
  iframe, uqload, packed JW links).
- Wecima's search now uses its REST index beside the nonce live search, its
  seasons come from the theme's AJAX endpoint, and its servers from `data-watch`.
- AlooyTV's seed was a landing page; the seeds are the live hosts and a
  versioned host is discovered from the landing page.
- Akwam tries its own search first (seconds instead of twenty) and keeps the
  sitemap index as the fallback.
- Shahid4u searches `/search?s=`, lists a season from the episode page, resolves
  a server token with the CSRF token and session cookies, and reads the fastvid
  or uqload embed; the result carries the watch page as `Referer`.
- A title that covers the whole query beats one that is only a fragment of it,
  so an unrelated shorter show no longer forces the "choose a title" picker.

Known gaps, all content or provider side: AlooyTV and wecima.energy do not
carry Gyeongseong Creature, Akwam carries its first season only, Mycima has
published episode 2 of season 2 so far, and `wecima.tips` cannot be fetched by
anything but a browser.
